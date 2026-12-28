import { NextRequest } from "next/server";
import { db } from "@/db";
import { tasks, events } from "@/db/schema";
import { eq, sql } from "drizzle-orm";
import { allocateBlocks } from "@/lib/scheduling";
import { asObject, badRequest, readInt, readJson, readString } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const userId = session.id;
  const requestId = newRequestId();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);

  const nowRaw = readString(body, "now", { maxLength: 60 });
  if (body.now !== undefined && body.now !== null && (!nowRaw || !Number.isFinite(Date.parse(nowRaw)))) {
    return badRequest("Invalid clock", requestId);
  }
  const now = nowRaw ? new Date(nowRaw) : new Date();
  if (!Number.isFinite(now.getTime())) return badRequest("Invalid clock", requestId);
  if (body.offsetMin !== undefined && body.offsetMin !== null &&
      (typeof body.offsetMin !== "number" || !Number.isInteger(body.offsetMin) || Math.abs(body.offsetMin) > 840)) {
    return badRequest("Invalid clock", requestId);
  }
  const offset = readInt(body, "offsetMin", -840, 840, now.getTimezoneOffset());
  const local = new Date(now.getTime() - offset * 60000);
  const day = Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate()) + offset * 60000;
  const start = Math.max(now.getTime(), day + 9 * 3600000);
  const end = day + 21 * 3600000;
  // Serialize scheduling so rapid repeated commands cannot allocate the same slots.
  const count = await db.transaction(async tx => {
    await tx.execute(sql`select pg_advisory_xact_lock(782061)`);
    const all = await tx.select().from(tasks).where(eq(tasks.userId, userId));
    const calendar = await tx.select().from(events).where(eq(events.userId, userId));
    const priority: Record<string, number> = { urgent: 0, high: 1, medium: 2, low: 3 };
    const ready = all.filter(t => !t.archived && t.status !== "done" && !t.scheduledStart && (Array.isArray(t.dependsOn) ? t.dependsOn : []).every(id => all.some(d => d.id === id && d.status === "done")))
      .sort((a, b) => (priority[a.priority] ?? 2) - (priority[b.priority] ?? 2) || a.id - b.id);
    const occupied = [
      ...calendar.map(e => ({ start: e.startAt.getTime() - (e.prepMinutes + e.travelMinutes) * 60000, end: e.endAt.getTime() })),
      ...all.filter(t => !t.archived && t.status !== "done" && t.scheduledStart && t.scheduledEnd).map(t => ({ start: t.scheduledStart!.getTime(), end: t.scheduledEnd!.getTime() })),
    ];
    const slots = allocateBlocks(ready.map(t => t.estMinutes), occupied, start, end);
    let written = 0;
    for (let i = 0; i < ready.length; i++) {
      const slot = slots[i];
      if (!slot) continue;
      await tx.update(tasks).set({ scheduledStart: new Date(slot.start), scheduledEnd: new Date(slot.end), status: "scheduled", updatedAt: new Date() }).where(eq(tasks.id, ready[i].id));
      written++;
    }
    return written;
  });
  return Response.json({ count });
}
