import { NextRequest } from "next/server";
import { runAutonomousTaskAgent } from "@/lib/kernel";
import { db } from "@/db";
import { and, eq, desc, or } from "drizzle-orm";
import { tasks, agentRuns } from "@/db/schema";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, clientKey, readInt, readJson, serverError, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const runs = await db.select().from(agentRuns).where(eq(agentRuns.userId, uid)).orderBy(desc(agentRuns.id)).limit(10);
  const pendingAgentTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, uid), or(eq(tasks.assignedTo, "unyx"), eq(tasks.agentStatus, "running"))))
    .limit(10);

  return Response.json({ runs, pendingAgentTasks });
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();

  const limit = rateLimit(clientKey(req, "kernel:agent"), 5, 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const taskId = readInt(body, "taskId", 1, Number.MAX_SAFE_INTEGER, 0);
  if (!taskId) return badRequest("A valid taskId is required");

  const requestId = newRequestId();
  try {
    // Never trust a task id from the client without verifying ownership.
    const [owned] = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.id, taskId), eq(tasks.userId, session.id)))
      .limit(1);
    if (!owned) return Response.json({ error: "Task not found", ok: false }, { status: 404 });

    const result = await runAutonomousTaskAgent(taskId, session.id);
    return Response.json({ ...result, error: result.ok ? undefined : result.summary }, { status: result.ok ? 200 : 409 });
  } catch (error) {
    return serverError("kernel.agent_failed", error, requestId);
  }
}
