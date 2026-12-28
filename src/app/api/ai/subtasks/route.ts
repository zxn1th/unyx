import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, eq } from "drizzle-orm";
import { tasks } from "@/db/schema";
import { quickGenerate } from "@/lib/brain";
import { asObject, badRequest, clientKey, readInt, readJson, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

/** Context-aware sub-task generation. Falls back to a structural breakdown. */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "ai-subtasks"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const taskId = readInt(body, "taskId", 1, 2_147_483_647, 0);
  if (!taskId) return badRequest("taskId required", requestId);
  const [task] = await db.select().from(tasks).where(and(eq(tasks.id, taskId), eq(tasks.userId, uid))).limit(1);
  if (!task) return Response.json({ error: "Not found" }, { status: 404 });

  const fallback = [
    `Clarify the definition of done for "${task.title}"`,
    "Gather the minimum inputs and sources needed",
    "Do the first pass, then review against the definition of done",
  ];
  const prompt = `Break this task into 3-5 concrete sequential subtasks. Respond with ONLY JSON: {"subtasks":["...","..."]}.
Task: ${task.title}
Notes: ${task.notes || "none"}
Priority: ${task.priority}; estimate: ${task.estMinutes} minutes.`;
  let titles = fallback;
  let engine = "heuristic";
  const raw = await quickGenerate(uid, prompt, { timeoutMs: 15000, voice: false });
  if (raw) {
    const match = raw.match(/\{[\s\S]*\}/);
    if (match) {
      try {
        const generated = JSON.parse(match[0]) as { subtasks?: unknown };
        if (Array.isArray(generated.subtasks)) {
          const clean = generated.subtasks.filter((s): s is string => typeof s === "string" && s.trim().length > 3).map((s) => s.trim().slice(0, 140)).slice(0, 5);
          if (clean.length) {
            titles = clean;
            engine = "ai";
          }
        }
      } catch {
        /* keep fallback */
      }
    }
  }

  const existing = Array.isArray(task.subtasks) ? task.subtasks : [];
  const subtasks = [
    ...existing,
    ...titles.map((title, i) => ({ id: `${Date.now()}-${i}`, title, done: false })),
  ].slice(0, 20);
  const [updated] = await db.update(tasks).set({ subtasks, updatedAt: new Date() }).where(and(eq(tasks.id, taskId), eq(tasks.userId, uid))).returning();
  return Response.json({ subtasks: updated.subtasks, engine });
}
