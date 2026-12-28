import { NextRequest } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { openJarvisToken } from "@/lib/openjarvis";
import { runBrain, PROVIDERS } from "@/lib/brain";
import { db } from "@/db";
import { users, messages, notifications } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { asObject, badRequest, clientKey, readJson, readString, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";

/** The workspace owner (first account) sponsors scheduled OpenJarvis runs. */
async function ownerId(): Promise<number | null> {
  const [user] = await db.select({ id: users.id }).from(users).orderBy(users.id).limit(1);
  return user?.id ?? null;
}

export async function POST(req: NextRequest) {
  const expected = Buffer.from(`Bearer ${await openJarvisToken()}`);
  const received = Buffer.from(req.headers.get("authorization") || "");
  if (expected.length !== received.length || !timingSafeEqual(expected, received)) return Response.json({ error: "Unauthorized" }, { status: 401 });
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "openjarvis-run"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const prompt = readString(body, "prompt", { maxLength: 20_000, minLength: 1 });
  if (!prompt) return badRequest("Missing prompt", requestId);
  if (body.tool !== undefined && (typeof body.tool !== "string" || body.tool.length > 120)) {
    return badRequest("Invalid tool", requestId);
  }
  if (
    body.args !== undefined &&
    (typeof body.args !== "object" || body.args === null || Array.isArray(body.args) || Object.keys(body.args).length > 50)
  ) {
    return badRequest("Invalid args", requestId);
  }

  await ensureSeeded();
  const uid = await ownerId();
  if (!uid) return Response.json({ error: "No workspace owner registered yet" }, { status: 409 });
  const result = await runBrain({ text: prompt, userId: uid, preferred: { provider: "nvidia", model: PROVIDERS.nvidia.models.fast }, clock: { tz: "Asia/Kolkata", offsetMin: -330 } });
  const ok = result.provider !== "none" && result.toolBadges.every(t => t.ok);
  await db.insert(messages).values({ userId: uid, role: "assistant", content: `Scheduled task: ${prompt}\n\n${result.reply}`, provider: result.provider, model: result.model, toolCalls: result.toolBadges, citations: result.citations });
  await db.insert(notifications).values({ userId: uid, title: ok ? "Scheduled task completed" : "Scheduled task needs attention", body: result.reply.slice(0, 1000), kind: ok ? "success" : "warning" });
  return Response.json({ ok, reply: result.reply, error: ok ? undefined : result.reply });
}
