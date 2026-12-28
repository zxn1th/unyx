import { NextRequest } from "next/server";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { users } from "@/db/schema";
import { createSession, ensureWorkspaceFor, verifyDummyPassword, verifyPassword } from "@/lib/auth";
import { asObject, badRequest, clientKey, readJson, readString, serverError, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";

const INVALID_CREDENTIALS = "Incorrect email or password";

export async function POST(req: NextRequest) {
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const email = readString(body, "email", { maxLength: 254, minLength: 3 }).toLowerCase();
  const password = typeof body.password === "string" ? body.password : "";
  if (!email || !password || password.length > 1024) {
    return badRequest("Email and password are required");
  }

  const ipLimit = rateLimit(clientKey(req, "login:ip"), 30, 15 * 60 * 1000);
  if (!ipLimit.ok) return tooManyRequests(ipLimit.retryAfterSeconds);
  const accountLimit = rateLimit(clientKey(req, `login:${email}`), 8, 15 * 60 * 1000);
  if (!accountLimit.ok) return tooManyRequests(accountLimit.retryAfterSeconds);

  const requestId = newRequestId();
  try {
    const [user] = await db.select().from(users).where(eq(users.email, email)).limit(1);
    if (!user) {
      verifyDummyPassword(password);
      return Response.json({ error: INVALID_CREDENTIALS }, { status: 401 });
    }
    if (!verifyPassword(password, user.passwordHash)) {
      return Response.json({ error: INVALID_CREDENTIALS }, { status: 401 });
    }

    await ensureWorkspaceFor(user.id, "Unyx");
    await createSession(user.id);
    return Response.json({ ok: true, user: { id: user.id, email: user.email, name: user.name } });
  } catch (error) {
    return serverError("auth.login_failed", error, requestId);
  }
}
