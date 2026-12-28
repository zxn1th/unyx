import { db } from "@/db";
import { eq } from "drizzle-orm";
import { notifications } from "@/db/schema";
import { clientKey, serverError, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

/** Mark every unread notification read in one atomic statement. */
export async function POST(req: Request) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "notifications-read-all"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);
  try {
    const rows = await db
      .update(notifications)
      .set({ read: true })
      .where(eq(notifications.userId, session.id))
      .returning({ id: notifications.id });
    return Response.json({ ok: true, updated: rows.length });
  } catch (error) {
    return serverError("notifications.read_all_failed", error, requestId);
  }
}
