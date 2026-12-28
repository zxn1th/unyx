import { NextRequest } from "next/server";
import { sql } from "drizzle-orm";
import { db } from "@/db";
import { users, workspaces } from "@/db/schema";
import { adoptLegacyRows, createSession, hashPassword } from "@/lib/auth";
import { ensureSeeded, indexManualDocument } from "@/db/seed";
import { asObject, badRequest, clientKey, HttpError, jsonError, readJson, readString, serverError, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { logError, newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const email = readString(body, "email", { maxLength: 254, minLength: 3 }).toLowerCase();
  const name = readString(body, "name", { maxLength: 80 });
  const password = typeof body.password === "string" ? body.password : "";

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return badRequest("A valid email is required");
  if (password.length < 6 || password.length > 1024) return badRequest("Password must be between 6 and 1024 characters");

  const limit = rateLimit(clientKey(req, "register"), 5, 60 * 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const requestId = newRequestId();
  try {
    // The advisory lock makes the first-owner check and insert atomic.
    const created = await db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(424242, 1)`);
      const [countRow] = await tx.select({ count: sql<number>`count(*)::int` }).from(users);
      if ((countRow?.count ?? 0) > 0) {
        throw new HttpError(403, "This workspace already has an owner. Sign in instead.", "ALREADY_CLAIMED");
      }
      const [user] = await tx
        .insert(users)
        .values({ email, name: name || email.split("@")[0], passwordHash: hashPassword(password) })
        .onConflictDoNothing()
        .returning({ id: users.id, email: users.email, name: users.name });
      if (!user) throw new HttpError(409, "That email is already registered", "EMAIL_TAKEN");
      const [ws] = await tx
        .insert(workspaces)
        .values({ name: "Unyx", ownerId: user.id })
        .returning({ id: workspaces.id });
      return { user, workspaceId: ws.id };
    });

    await ensureSeeded();
    await adoptLegacyRows(created.user.id);
    void indexManualDocument(created.user.id).catch((error: unknown) => logError("register.index_failed", error, { requestId }));
    await createSession(created.user.id);
    return Response.json({ ok: true, user: created.user, workspaceId: created.workspaceId });
  } catch (error) {
    if (error instanceof HttpError) return jsonError(error.status, error.message, requestId, { code: error.code });
    return serverError("auth.register_failed", error, requestId);
  }
}
