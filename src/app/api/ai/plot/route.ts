import { NextRequest } from "next/server";
import * as chrono from "chrono-node";
import { db } from "@/db";
import { and, eq, gt, lt } from "drizzle-orm";
import { events } from "@/db/schema";
import { createResource } from "@/lib/resources";
import { formatTime12 } from "@/lib/time";
import { asObject, badRequest, clientKey, readJson, readString, tooManyRequests } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { rateLimit } from "@/lib/rate-limit";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

const COLORS = ["#18181B", "#52525B", "#7C3AED", "#0F766E", "#B45309"];
const MAX_TEXT_LENGTH = 20_000;
const MAX_RANGE_MS = 366 * 24 * 60 * 60 * 1000;

/**
 * Natural-language plotting: "deep work on the thesis tomorrow 2-4pm"
 * → resolved start/end, conflict detection, and a created timeline event.
 */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const limit = rateLimit(clientKey(req, "ai-plot"), 30, 60_000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds, requestId);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  if (typeof body.text !== "string") return badRequest("text required", requestId);
  const text = readString(body, "text", { maxLength: MAX_TEXT_LENGTH, minLength: 1 });
  if (!text) return badRequest("text required", requestId);

  const nowRaw = readString(body, "now", { maxLength: 60 });
  if (body.now !== undefined && body.now !== null && (!nowRaw || !Number.isFinite(Date.parse(nowRaw)))) {
    return badRequest("Invalid now", requestId);
  }
  const now = nowRaw ? new Date(nowRaw) : new Date();
  const color = readString(body, "color", { maxLength: 7, pattern: /^#[0-9A-Fa-f]{6}$/ });
  if (body.color !== undefined && body.color !== null && !color) return badRequest("Invalid color", requestId);

  const parsedDate = chrono.parse(text, now, { forwardDate: true });
  if (!parsedDate.length) {
    return Response.json({ error: "I could not find a date or time in that sentence." }, { status: 422 });
  }
  const result = parsedDate[0];
  const start = result.start.date();
  if (!Number.isFinite(start.getTime()) || start.getFullYear() < 1970 || start.getFullYear() > 2200) {
    return badRequest("Invalid date", requestId);
  }
  if (!result.start.isCertain("hour")) start.setHours(9, 0, 0, 0);

  // Duration: chrono range first, else "for 90 minutes", else 1 hour.
  let end: Date | null = result.end ? result.end.date() : null;
  if (!end) {
    const duration = text.match(/\bfor\s+(\d{1,3})\s*(min|mins|minutes|hour|hours|hr|hrs)\b/i);
    if (duration) {
      const amount = Number(duration[1]);
      const isHour = /hour|hr/i.test(duration[2]);
      end = new Date(start.getTime() + amount * (isHour ? 3_600_000 : 60_000));
    }
  }
  if (!end || end <= start) end = new Date(start.getTime() + 3_600_000);
  if (!Number.isFinite(end.getTime()) || end.getTime() - start.getTime() > MAX_RANGE_MS) {
    return badRequest("Invalid date range", requestId);
  }

  const title = (text.slice(0, result.index) + text.slice(result.index + result.text.length))
    .replace(/\b(from|to|at|on|by|for)\s*$/i, "")
    .replace(/\bfor\s+\d{1,3}\s*(min|mins|minutes|hour|hours|hr|hrs)\b/gi, "")
    .replace(/\s+/g, " ")
    .replace(/^[-–—:,\s]+|[-–—:,\s]+$/g, "")
    .trim() || "Focus block";

  const overlapping = await db
    .select()
    .from(events)
    .where(and(eq(events.userId, uid), lt(events.startAt, end), gt(events.endAt, start)));

  const conflicts = overlapping.map((e) => ({
    id: e.id,
    title: e.title,
    startAt: e.startAt,
    endAt: e.endAt,
    label: `${e.title} · ${formatTime12(e.startAt)}–${formatTime12(e.endAt)}`,
  }));

  const created = await createResource(uid, "events", {
    title: title.charAt(0).toUpperCase() + title.slice(1),
    startAt: start.toISOString(),
    endAt: end.toISOString(),
    color: color || COLORS[Math.floor(Math.random() * COLORS.length)],
    notes: `Plotted from natural language: "${text}"`,
  });

  return Response.json({
    event: created,
    start: start.toISOString(),
    end: end.toISOString(),
    label: `${formatTime12(start)} – ${formatTime12(end)}`,
    conflicts,
    resolution: conflicts.length
      ? `This overlaps ${conflicts.length} existing block${conflicts.length === 1 ? "" : "s"}. I kept both; say "resolve the conflict" to shift it.`
      : "No conflicts. The slot is yours.",
  });
}
