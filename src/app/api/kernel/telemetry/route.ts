import { NextRequest } from "next/server";
import { getKernelTelemetry, ensureDefaultIoT } from "@/lib/kernel";
import { db } from "@/db";
import { and, eq, desc } from "drizzle-orm";
import { iotDevices, agentRuns, tasks } from "@/db/schema";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  await ensureDefaultIoT(uid);
  const telemetry = getKernelTelemetry();
  const devices = await db.select().from(iotDevices).where(eq(iotDevices.userId, uid));
  const activeAgentTasks = await db
    .select()
    .from(tasks)
    .where(and(eq(tasks.userId, uid), eq(tasks.agentStatus, "running")))
    .limit(5);
  const recentRuns = await db
    .select()
    .from(agentRuns)
    .where(eq(agentRuns.userId, uid))
    .orderBy(desc(agentRuns.id))
    .limit(5);

  return Response.json({
    telemetry,
    devices,
    activeAgentTasks,
    recentRuns,
    timestamp: new Date().toISOString(),
  });
}
