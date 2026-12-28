import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, desc, eq, gte } from "drizzle-orm";
import { focusSessions } from "@/db/schema";
import { asObject, badRequest, readInt, readJson, readString } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

const AMBIENT = new Set(["rain", "forest", "ocean", "off"]);

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const recent = await db.select().from(focusSessions).where(eq(focusSessions.userId, uid)).orderBy(desc(focusSessions.id)).limit(8);
  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);
  const today = await db.select().from(focusSessions).where(and(eq(focusSessions.userId, uid), gte(focusSessions.startedAt, todayStart), eq(focusSessions.status, "completed")));
  return Response.json({
    recent,
    todayCount: today.length,
    todayMinutes: today.reduce((sum, s) => sum + s.minutes, 0),
  });
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  if (body.action !== undefined && typeof body.action !== "string") return badRequest("Unknown action", requestId);
  const action = readString(body, "action", { maxLength: 20, fallback: "start" });
  if (action !== "start" && action !== "end" && action !== "distraction") {
    return badRequest("Unknown action", requestId);
  }

  if (action === "start") {
    if (body.label !== undefined && typeof body.label !== "string") return badRequest("Invalid label", requestId);
    const label = readString(body, "label", { maxLength: 120, fallback: "Deep focus" }) || "Deep focus";
    if (
      body.minutes !== undefined &&
      (typeof body.minutes !== "number" || !Number.isInteger(body.minutes) || body.minutes < 1 || body.minutes > 240)
    ) {
      return badRequest("Invalid minutes", requestId);
    }
    const minutes = readInt(body, "minutes", 1, 240, 25);
    const ambient = readString(body, "ambient", { maxLength: 20, fallback: "rain" });
    if (!AMBIENT.has(ambient)) return badRequest("Invalid ambient", requestId);

    const [row] = await db
      .insert(focusSessions)
      .values({
        userId: uid,
        label,
        minutes,
        ambient,
        status: "active",
      })
      .returning();
    return Response.json(row, { status: 201 });
  }

  const id = readInt(body, "id", 1, 2_147_483_647, 0);
  if (!id) return badRequest("id required", requestId);
  const [existing] = await db.select().from(focusSessions).where(and(eq(focusSessions.id, id), eq(focusSessions.userId, uid))).limit(1);
  if (!existing) return Response.json({ error: "Not found" }, { status: 404 });

  const [row] = await db
    .update(focusSessions)
    .set(
      action === "end"
        ? { status: "completed", endedAt: new Date() }
        : { distractions: existing.distractions + 1 },
    )
    .where(and(eq(focusSessions.id, id), eq(focusSessions.userId, uid)))
    .returning();
  return Response.json(row);
}
