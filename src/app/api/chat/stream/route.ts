import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, asc, desc, eq, gt, ne } from "drizzle-orm";
import { messages } from "@/db/schema";
import { runBrainStreaming, parseModel, type BrainEvent } from "@/lib/brain";
import { ensureSeeded } from "@/db/seed";
import { readChatRequest } from "@/lib/chat-request";
import { clientKey, serverError, tooManyRequests } from "@/lib/http";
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
  const limit = rateLimit(clientKey(req, "chat-stream"), 60, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);
  const body = await readChatRequest(req);
  if (body instanceof Response) return body;
  const { text, regenerateOf } = body;
  await ensureSeeded();

  let userRow;
  let history: { role: "user" | "assistant"; content: string }[];
  if (regenerateOf) {
    // Regeneration replaces only the assistant reply directly following this
    // user message; later conversation turns are preserved.
    const [row] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.userId, uid), eq(messages.id, regenerateOf)))
      .limit(1);
    if (!row || row.role !== "user") {
      return Response.json({ error: "The original message no longer exists" }, { status: 404 });
    }
    const [following] = await db
      .select()
      .from(messages)
      .where(and(eq(messages.userId, uid), gt(messages.id, regenerateOf)))
      .orderBy(asc(messages.id))
      .limit(1);
    if (following && following.role === "assistant") {
      await db.delete(messages).where(and(eq(messages.userId, uid), eq(messages.id, following.id)));
    }
    userRow = row;
    const surrounding = await db
      .select()
      .from(messages)
      .where(and(eq(messages.userId, uid), ne(messages.id, following?.id ?? -1)))
      .orderBy(desc(messages.id))
      .limit(12);
    history = surrounding
      .reverse()
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.provider !== "none")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
  } else {
    const recent = await db.select().from(messages).where(eq(messages.userId, uid)).orderBy(desc(messages.id)).limit(12);
    history = recent
      .reverse()
      .filter((m) => (m.role === "user" || m.role === "assistant") && m.provider !== "none")
      .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
    const [inserted] = await db
      .insert(messages)
      .values({ userId: uid, role: "user", content: text || "[image]", provider: "", model: "" })
      .returning();
    userRow = inserted;
  }

  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      let open = true;
      const send = (payload: unknown) => {
        if (!open) return;
        try {
          controller.enqueue(encoder.encode(`data: ${JSON.stringify(payload)}\n\n`));
        } catch {
          open = false;
        }
      };

      send({ type: "user", message: userRow });

      try {
        const result = await runBrainStreaming(
          {
            text,
            userId: uid,
            imageDataUrl: body.image,
            voice: body.voice,
            preferred: parseModel(body.model ?? (await getModelPref(uid))),
            history,
            clock: body.clock,
            signal: req.signal,
          },
          (event: BrainEvent) => send(event),
        );

        if (req.signal.aborted) return;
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

        send({ type: "final", ...result, assistantMessage: assistantRow ?? undefined, userMessage: userRow });
      } catch (err) {
        const errorResponse = serverError("chat.stream", err, requestId);
        const payload = await errorResponse.json() as { error: string; requestId: string };
        send({ type: "error", message: payload.error, requestId: payload.requestId });
      } finally {
        open = false;
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      }
    },
  });

  return new Response(stream, {
    headers: {
      "Content-Type": "text/event-stream; charset=utf-8",
      "Cache-Control": "no-cache, no-store, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    },
  });
}
