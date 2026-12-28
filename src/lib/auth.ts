import "server-only";
import { cookies } from "next/headers";
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { db } from "@/db";
import { sessions, users, workspaces } from "@/db/schema";
import { logError } from "@/lib/log";

export const SESSION_COOKIE = "unyx_session";
const SESSION_DAYS = 30;
/** Used to keep the "unknown user" path approximately as slow as a real scrypt check. */
const DUMMY_PASSWORD_HASH = hashPassword("unyx-no-such-user");

export interface SessionUser {
  id: number;
  email: string;
  name: string;
  workspaceId: number;
  workspaceName: string;
}

// ---------------------------------------------------------------------------
// Passwords — scrypt with per-user salt, constant-time comparison
// ---------------------------------------------------------------------------

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  const hash = scryptSync(password, salt, 64).toString("hex");
  return `scrypt:${salt}:${hash}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [alg, salt, hash] = stored.split(":");
  if (alg !== "scrypt" || !salt || !hash) return false;
  const test = scryptSync(password, salt, 64);
  const known = Buffer.from(hash, "hex");
  if (known.length !== test.length) return false;
  return timingSafeEqual(known, test);
}

// ---------------------------------------------------------------------------
// Sessions — random token in an HttpOnly cookie, server-side expiry
// ---------------------------------------------------------------------------

export async function createSession(userId: number): Promise<void> {
  const token = randomBytes(32).toString("hex");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 86400000);
  // One active session per account: logging in rotates the token.
  await db.delete(sessions).where(eq(sessions.userId, userId));
  await db.insert(sessions).values({ token, userId, expiresAt });
  const store = await cookies();
  store.set(SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: "lax",
    // Opt-in for HTTPS reverse proxies; default false keeps loopback HTTP usable.
    secure: process.env.SESSION_COOKIE_SECURE === "true",
    path: "/",
    expires: expiresAt,
  });
}

export async function destroySession(): Promise<void> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (token) await db.delete(sessions).where(eq(sessions.token, token));
  store.delete(SESSION_COOKIE);
}

/** Resolve the current session user, or null. Validates expiry server-side on every call. */
export async function getSessionUser(): Promise<SessionUser | null> {
  const store = await cookies();
  const token = store.get(SESSION_COOKIE)?.value;
  if (!token) return null;
  try {
    const [row] = await db
      .select({
        id: users.id,
        email: users.email,
        name: users.name,
        workspaceId: workspaces.id,
        workspaceName: workspaces.name,
      })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .innerJoin(workspaces, eq(workspaces.ownerId, users.id))
      .where(and(eq(sessions.token, token), gt(sessions.expiresAt, new Date())))
      .limit(1);
    return row ?? null;
  } catch (error) {
    // A database outage must not be indistinguishable from "not logged in".
    logError("session.lookup_failed", error);
    throw error;
  }
}

export class UnauthorizedError extends Error {
  constructor() {
    super("Not authenticated");
  }
}

/** Session guard for route handlers; throws UnauthorizedError when absent. */
export async function requireUser(): Promise<SessionUser> {
  const user = await getSessionUser();
  if (!user) throw new UnauthorizedError();
  return user;
}

export function unauthorized(): Response {
  return Response.json({ error: "Not authenticated" }, { status: 401 });
}

// ---------------------------------------------------------------------------
// Registration — first account owns this workspace instance (single-owner model)
// ---------------------------------------------------------------------------

/** Number of registered accounts. 0 enables open first-run registration. */
export async function countUsers(): Promise<number> {
  const rows = await db.select({ id: users.id }).from(users);
  return rows.length;
}

/**
 * Adopt pre-auth rows: every table seeds user_id with 1, and the first-ever
 * account takes ownership of that data. Serial sequences can skip 1 on failed
 * inserts, so the actual new id is passed through.
 */
export async function adoptLegacyRows(userId: number): Promise<void> {
  if (userId === 1) return;
  const names = [
    "projects", "tasks", "goals", "alarms", "timers", "events", "documents",
    "memories", "messages", "notifications", "files", "focus_sessions",
    "agent_runs", "iot_devices", "document_chunks",
  ] as const;
  for (const name of names) {
    await db.execute(sql`update ${sql.identifier(name)} set user_id = ${userId} where user_id = 1`);
  }
  // The first account inherits the previously-configured voice preference.
  await db.execute(
    sql`insert into user_settings (user_id, key, value, updated_at) select ${userId}, key, value, now() from settings where key = 'UNYX_VOICE' on conflict (user_id, key) do nothing`,
  );
}

export function verifyDummyPassword(password: string): void {
  verifyPassword(password, DUMMY_PASSWORD_HASH);
}

/** Idempotent workspace creation. Login no longer inserts duplicate rows. */
export async function ensureWorkspaceFor(userId: number, name: string): Promise<number> {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(${424242}, ${userId})`);
    const [existing] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.ownerId, userId)).limit(1);
    if (existing) return existing.id;
    const [ws] = await tx
      .insert(workspaces)
      .values({ name, ownerId: userId })
      .onConflictDoNothing()
      .returning({ id: workspaces.id });
    if (ws) return ws.id;
    const [raced] = await tx.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.ownerId, userId)).limit(1);
    return raced?.id ?? 0;
  });
}

/** Kept for callers that intentionally create a new workspace; prefer ensureWorkspaceFor. */
export async function createWorkspaceFor(userId: number, name: string): Promise<number> {
  return ensureWorkspaceFor(userId, name);
}
