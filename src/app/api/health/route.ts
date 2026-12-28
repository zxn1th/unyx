import { db } from "@/db";
import { sql } from "drizzle-orm";
import { logError } from "@/lib/log";

export const dynamic = "force-dynamic";

const startedAt = Date.now();

/** Unauthenticated liveness + database readiness probe for local launchers and monitoring. */
export async function GET() {
  try {
    await db.execute(sql`select 1`);
    return Response.json({
      ok: true,
      status: "ready",
      database: "connected",
      uptimeSeconds: Math.round((Date.now() - startedAt) / 1000),
      timestamp: new Date().toISOString(),
    });
  } catch (error) {
    logError("health.database_unavailable", error);
    return Response.json({ ok: false, status: "degraded", database: "unavailable" }, { status: 503 });
  }
}
