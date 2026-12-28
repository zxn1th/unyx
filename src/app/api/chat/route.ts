import { NextRequest } from "next/server";
import { db } from "@/db";
import { desc, eq } from "drizzle-orm";
import { messages } from "@/db/schema";
import { runBrain, parseModel } from "@/lib/brain";
import { ensureSeeded } from "@/db/seed";
import { readChatRequest } from "@/lib/chat-request";
import { clientKey, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { getModelPref } from "@/lib/prefs";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "chat"), 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);
  const body = await readChatRequest(req);
  if (body instanceof Response) return body;
  const { text } = body;
  await ensureSeeded();

  const recent = await db.select().from(messages).where(eq(messages.userId, uid)).orderBy(desc(messages.id)).limit(12);
  const history = recent
    .reverse()
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.provider !== "none")
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));

  const [userRow] = await db
    .insert(messages)
    .values({ userId: uid, role: "user", content: text || "[image]", provider: "", model: "" })
    .returning();

  const modelPref = body.model ?? (await getModelPref(uid));
  const result = await runBrain({
    text,
    userId: uid,
    imageDataUrl: body.image,
    voice: body.voice,
    preferred: parseModel(modelPref),
    history,
    clock: body.clock,
  });

  // Failed replies must never be persisted as normal assistant turns.
  const assistantRow = result.provider === "none" ? null : (await db
    .insert(messages)
    .values({
      userId: uid,
      role: "assistant",
      content: result.reply,
      provider: result.provider,
      model: result.model,
      toolCalls: result.toolBadges,
      citations: result.citations,
    })
    .returning())[0];

  return Response.json({ ...result, userMessage: userRow, assistantMessage: assistantRow ?? undefined });
}
