import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, eq, ne, lt, lte, gt, gte, asc, sql } from "drizzle-orm";
import { alarms, timers, tasks, events, notifications } from "@/db/schema";
import { getTelemetry } from "@/lib/tools";
import { quickGenerate } from "@/lib/brain";
import { webSearch } from "@/lib/search";
import { getAllKeys, partOfDay } from "@/lib/context";
import { formatAlarmTime, formatUtcTime12 } from "@/lib/time";
import { ensureSeeded } from "@/db/seed";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { badRequest, clientKey, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

interface MonitorItem {
  kind: "alarm" | "timer" | "overdue" | "upcoming" | "telemetry" | "briefing";
  title: string;
  body: string;
  speech: string;
  sound: "alarm" | "timer" | "notify" | "none";
  id: string;
}

async function pushNotification(userId: number, kind: string, title: string, body: string, dedupeKey: string): Promise<boolean> {
  // Atomic dedupe: the partial unique index on dedupe_key decides the winner.
  const inserted = await db
    .insert(notifications)
    .values({ userId, kind, title, body, dedupeKey })
    .onConflictDoNothing({ target: [notifications.userId, notifications.dedupeKey], where: sql`${notifications.dedupeKey} <> ''` })
    .returning({ id: notifications.id });
  return inserted.length > 0;
}

function timeWord(d: Date, offsetMin: number): string {
  // Convert to your wall-clock time, then render from UTC fields so the
  // server's own timezone is never applied a second time.
  return formatUtcTime12(new Date(d.getTime() - offsetMin * 60000));
}

async function composeBriefing(userId: number, now: Date, offsetMin: number, label: string): Promise<string> {
  const dayStart = new Date(now);
  dayStart.setTime(now.getTime() - ((now.getTime() - offsetMin * 60000) % 86400000));
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const [todayEvents, openTasks] = await Promise.all([
    db.select().from(events).where(and(eq(events.userId, userId), gte(events.startAt, dayStart), lt(events.startAt, dayEnd))).orderBy(asc(events.startAt)),
    db.select().from(tasks).where(and(eq(tasks.userId, userId), ne(tasks.status, "done"), eq(tasks.archived, false))).orderBy(asc(tasks.dueAt)).limit(40),
  ]);
  const overdue = openTasks.filter((t) => t.dueAt && t.dueAt < now);
  const dueToday = openTasks.filter((t) => t.dueAt && t.dueAt >= dayStart && t.dueAt < dayEnd);
  const top = [...overdue, ...dueToday, ...openTasks.filter((t) => t.priority === "urgent" || t.priority === "high")].filter((t, i, arr) => arr.findIndex((x) => x.id === t.id) === i).slice(0, 3);
  const keys = await getAllKeys(userId);
  let weather = "";
  if (keys.SERPAPI_API_KEY || keys.TAVILY_API_KEY) {
    try {
      const w = await webSearch(userId, "weather today", "search");
      weather = w.answer || w.results[0]?.snippet || "";
    } catch {
      weather = "";
    }
  }
  const local = new Date(now.getTime() - offsetMin * 60000);
  const localClock = formatUtcTime12(local);
  const facts = [
    `Alarm label: ${label}. Local time ${localClock}, ${partOfDay(local.getUTCHours())}. Speak all times in 12-hour form.`,
    `Weather: ${weather || "unavailable (no search key)"}.`,
    `Today's schedule: ${todayEvents.map((e) => `${e.title} at ${timeWord(e.startAt, offsetMin)}`).join(", ") || "clear"}.`,
    `Top tasks: ${top.map((t) => `${t.title}${t.dueAt && t.dueAt < now ? " (overdue)" : ""}`).join("; ") || "none"}.`,
    `Open tasks total: ${openTasks.length}; overdue: ${overdue.length}.`,
  ].join("\n");
  const generated = await quickGenerate(userId, `Deliver your wake-up briefing as spoken J.A.R.V.I.S.-style prose (3–4 sentences, warm, dry wit). Facts:\n${facts}`, { timeoutMs: 9000, voice: true });
  if (generated) return generated;
  const scheduleText = todayEvents.length ? `You have ${todayEvents.length} ${todayEvents.length === 1 ? "engagement" : "engagements"} today, beginning with ${todayEvents[0].title} at ${timeWord(todayEvents[0].startAt, offsetMin)}.` : "Your calendar is mercifully clear today.";
  const taskText = top.length ? `Top priorities: ${top.map((t) => t.title).join(", ")}.` : "No pressing tasks — suspicious, but I'll allow it.";
  return `Good morning. It is ${localClock}. ${weather ? `Weather: ${weather.slice(0, 120)}. ` : ""}${scheduleText} ${taskText}${overdue.length ? ` And ${overdue.length} ${overdue.length === 1 ? "item is" : "items are"} overdue.` : ""}`;
}

export async function GET(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const limit = rateLimit(clientKey(req, "monitor:poll"), 10, 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);
  await ensureSeeded();
  const sp = req.nextUrl.searchParams;
  const nowParam = sp.get("now");
  const now = nowParam ? new Date(nowParam) : new Date();
  if (!Number.isFinite(now.getTime())) return badRequest("Invalid now parameter");
  const offsetMin = Number(sp.get("offsetMin") ?? 0);
  if (!Number.isFinite(offsetMin) || Math.abs(offsetMin) > 1440) return badRequest("Invalid offsetMin parameter");
  const local = new Date(now.getTime() - offsetMin * 60000);
  const hh = local.getUTCHours();
  const mm = local.getUTCMinutes();
  const nowMinutes = hh * 60 + mm;
  const dateKey = local.toISOString().slice(0, 10);
  const dow = local.getUTCDay();
  const items: MonitorItem[] = [];

  // ---- Alarms
  const activeAlarms = await db.select().from(alarms).where(and(eq(alarms.userId, uid), eq(alarms.enabled, true)));
  for (const a of activeAlarms) {
    const [ah, am] = a.time.split(":").map(Number);
    if (!Number.isFinite(ah) || !Number.isFinite(am) || ah > 23 || am > 59) continue;
    const alarmMinutes = ah * 60 + am;
    const days = Array.isArray(a.days) ? a.days : [];
    const inWindow = nowMinutes >= alarmMinutes && nowMinutes - alarmMinutes <= 2;
    const dayOk = days.length === 0 || days.includes(dow);
    if (!inWindow || !dayOk || a.lastFiredOn === dateKey) continue;
    const [claimed] = await db
      .update(alarms)
      .set({ lastFiredOn: dateKey, enabled: days.length === 0 ? false : true })
      .where(and(eq(alarms.id, a.id), eq(alarms.userId, uid), ne(alarms.lastFiredOn, dateKey)))
      .returning({ id: alarms.id });
    if (!claimed) continue;
    let speech = `Your ${a.label} alarm for ${formatAlarmTime(a.time)} is sounding. Rise and shine — or at least rise.`;
    if (a.briefing) speech = await composeBriefing(uid, now, offsetMin, a.label);
    await pushNotification(uid, "alarm", `Alarm · ${a.label}`, `${formatAlarmTime(a.time)}${a.briefing ? " · wake-up briefing delivered" : ""}`, `alarm-${a.id}-${dateKey}`);
    items.push({ kind: a.briefing ? "briefing" : "alarm", title: `Alarm · ${a.label}`, body: a.time, speech, sound: "alarm", id: `alarm-${a.id}-${dateKey}` });
  }

  // ---- Timers
  const dueTimers = await db.select().from(timers).where(and(eq(timers.userId, uid), eq(timers.status, "running"), lte(timers.endsAt, now), eq(timers.announced, false)));
  for (const t of dueTimers) {
    const [claimed] = await db
      .update(timers)
      .set({ status: "done", announced: true, remainingSec: 0 })
      .where(and(eq(timers.id, t.id), eq(timers.userId, uid), eq(timers.announced, false)))
      .returning({ id: timers.id });
    if (!claimed) continue;
    const mins = Math.round(t.durationSec / 60);
    const speech =
      t.kind === "pomodoro"
        ? `Your ${mins}-minute focus sprint is complete. Step away from the keyboard; a short break is not optional.`
        : t.kind === "break"
          ? `Break's over. Back to brilliance.`
          : `Your ${t.label} timer of ${mins} minute${mins === 1 ? "" : "s"} has elapsed.`;
    await pushNotification(uid, "timer", `Timer finished · ${t.label}`, `${mins} min`, `timer-${t.id}`);
    items.push({ kind: "timer", title: `Timer · ${t.label}`, body: `${mins} min elapsed`, speech, sound: "timer", id: `timer-${t.id}` });
  }

  // ---- Overdue tasks (once per day per task)
  const overdue = await db.select().from(tasks).where(and(eq(tasks.userId, uid), ne(tasks.status, "done"), eq(tasks.archived, false), lt(tasks.dueAt, now))).orderBy(asc(tasks.dueAt)).limit(10);
  const freshOverdue: string[] = [];
  for (const t of overdue) {
    const created = await pushNotification(uid, "overdue", `Overdue · ${t.title}`, `Was due ${formatUtcTime12(new Date(t.dueAt!.getTime() - offsetMin * 60000))} on ${t.dueAt!.toLocaleDateString("en-GB", { day: "numeric", month: "short" })}`, `overdue-${t.id}-${dateKey}`);
    if (created) freshOverdue.push(t.title);
  }
  if (freshOverdue.length) {
    const speech =
      freshOverdue.length === 1
        ? `A gentle note: "${freshOverdue[0]}" is now overdue. I've left it on the bell for you.`
        : `${freshOverdue.length} tasks are overdue, starting with "${freshOverdue[0]}". Shall we reschedule them?`;
    items.push({ kind: "overdue", title: `${freshOverdue.length} overdue task${freshOverdue.length === 1 ? "" : "s"}`, body: freshOverdue.join(", "), speech, sound: "notify", id: `overdue-${dateKey}-${freshOverdue.length}` });
  }

  // ---- Upcoming events (10-minute warning)
  const soon = new Date(now.getTime() + 10 * 60000);
  const upcoming = await db.select().from(events).where(and(eq(events.userId, uid), eq(events.notified, false), gt(events.startAt, now), lte(events.startAt, soon)));
  for (const e of upcoming) {
    const [claimed] = await db
      .update(events)
      .set({ notified: true })
      .where(and(eq(events.id, e.id), eq(events.userId, uid), eq(events.notified, false)))
      .returning({ id: events.id });
    if (!claimed) continue;
    const mins = Math.max(1, Math.round((e.startAt.getTime() - now.getTime()) / 60000));
    const speech = `Your scheduled ${e.title} begins in ${mins} minute${mins === 1 ? "" : "s"}.`;
    await pushNotification(uid, "upcoming", `Starting soon · ${e.title}`, `${timeWord(e.startAt, offsetMin)} – ${timeWord(e.endAt, offsetMin)}`, `upcoming-${e.id}`);
    items.push({ kind: "upcoming", title: `Starting soon · ${e.title}`, body: `in ${mins} min`, speech, sound: "notify", id: `upcoming-${e.id}` });
  }

  // ---- Telemetry
  const telemetry = getTelemetry();
  if (telemetry.cpuPct >= 85 || telemetry.memPct >= 90) {
    const bucket = Math.floor(now.getTime() / (10 * 60000));
    const created = await pushNotification(uid, "telemetry", "System load spike", `CPU ${telemetry.cpuPct}% · RAM ${telemetry.memPct}%`, `telemetry-${bucket}`);
    if (created) {
      items.push({
        kind: "telemetry",
        title: "System load spike",
        body: `CPU ${telemetry.cpuPct}% · RAM ${telemetry.memPct}%`,
        speech: `The host is running at ${telemetry.cpuPct}% CPU and ${telemetry.memPct}% memory. Something is working harder than you are.`,
        sound: "notify",
        id: `telemetry-${bucket}`,
      });
    }
  }

  const [{ unread }] = await db.select({ unread: sql<number>`count(*)::int` }).from(notifications).where(and(eq(notifications.userId, uid), eq(notifications.read, false)));
  return Response.json({ items, telemetry, unread, serverTime: new Date().toISOString(), local: formatUtcTime12(local), partOfDay: partOfDay(hh) });
}
