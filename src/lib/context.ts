import { db } from "@/db";
import { sql, eq, and, gte, lte, ne, desc, asc, inArray } from "drizzle-orm";
import { settings, tasks, events, alarms, timers, memories, projects, userSettings } from "@/db/schema";
import { partOfDay, greetingFor, to12Hour, meridiemOf, humanDuration, formatAlarmTime, formatTime12 } from "@/lib/time";

export { partOfDay } from "@/lib/time";

export const KEY_NAMES = [
  "GEMINI_API_KEY",
  "GROQ_API_KEY",
  "NVIDIA_API_KEY",
  "OPENROUTER_API_KEY",
  "HF_TOKEN",
  "CEREBRAS_API_KEY",
  "SERPAPI_API_KEY",
  "TAVILY_API_KEY",
  "OLLAMA_BASE_URL",
  "OLLAMA_MODEL",
  "SEARXNG_BASE_URL",
] as const;
export type KeyName = (typeof KEY_NAMES)[number];

const keyCache = new Map<number, { at: number; values: Record<string, string> }>();

/**
 * Resolved configuration for a user: per-user overrides (user_settings) →
 * system settings → environment variables. Per-user results are cached 5s.
 */
export async function getAllKeys(userId: number): Promise<Record<string, string>> {
  const cached = keyCache.get(userId);
  if (cached && Date.now() - cached.at < 5000) return cached.values;
  const [rows, mine] = await Promise.all([
    db.select().from(settings),
    db.select().from(userSettings).where(eq(userSettings.userId, userId)),
  ]);
  const values: Record<string, string> = {};
  for (const name of KEY_NAMES) {
    const fromDb = rows.find((r) => r.key === name)?.value?.trim();
    values[name] = fromDb || process.env[name] || "";
  }
  if (!values.OLLAMA_BASE_URL) values.OLLAMA_BASE_URL = "http://localhost:11434";
  if (!values.OLLAMA_MODEL) values.OLLAMA_MODEL = "llama3.1";
  for (const r of rows) if (!(r.key in values)) values[r.key] = r.value;
  // User overrides win over both system settings and env.
  for (const r of mine) if (r.value.trim()) values[r.key] = r.value.trim();
  keyCache.set(userId, { at: Date.now(), values });
  return values;
}

export function invalidateKeyCache(userId?: number) {
  if (userId === undefined) keyCache.clear();
  else keyCache.delete(userId);
}

export async function getKey(userId: number, name: string): Promise<string> {
  const all = await getAllKeys(userId);
  return all[name] ?? "";
}

export interface ClientClock {
  now?: string; // ISO from client
  tz?: string; // IANA zone
  offsetMin?: number; // minutes from UTC (JS getTimezoneOffset semantics)
}

export function localParts(clock: ClientClock) {
  const now = clock.now ? new Date(clock.now) : new Date();
  const tz = clock.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  let fmt: Intl.DateTimeFormat;
  try {
    fmt = new Intl.DateTimeFormat("en-GB", {
      timeZone: tz,
      weekday: "long",
      year: "numeric",
      month: "long",
      day: "numeric",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hour12: false,
    });
  } catch {
    fmt = new Intl.DateTimeFormat("en-GB", { weekday: "long", year: "numeric", month: "long", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  }
  const parts = Object.fromEntries(fmt.formatToParts(now).map((p) => [p.type, p.value]));
  const hour24 = Number(parts.hour === "24" ? 0 : parts.hour);
  const minute = Number(parts.minute);
  const second = Number(parts.second);
  const hh12 = to12Hour(hour24);
  const meridiem = meridiemOf(hour24);
  return {
    now,
    tz,
    weekday: parts.weekday,
    dateText: `${parts.weekday}, ${parts.day} ${parts.month} ${parts.year}`,
    /** Human-facing 12-hour clock, e.g. "4:32:07 PM". */
    timeText: `${hh12}:${String(minute).padStart(2, "0")}:${String(second).padStart(2, "0")} ${meridiem}`,
    /** Compact 12-hour clock, e.g. "4:32 PM". */
    timeText12: `${hh12}:${String(minute).padStart(2, "0")} ${meridiem}`,
    hour: hour24,
    hour12: hh12,
    minute,
    second,
    meridiem,
    hhmm: `${String(hour24).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    part: partOfDay(hour24),
    greeting: greetingFor(hour24),
  };
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sunday: 0, Monday: 1, Tuesday: 2, Wednesday: 3, Thursday: 4, Friday: 5, Saturday: 6,
};

function formatEventInZone(date: Date, tz: string): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true,
    }).formatToParts(date);
    const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
    return `${get("hour")}:${get("minute")} ${get("dayPeriod")}`.toUpperCase();
  } catch {
    return formatTime12(date);
  }
}

export async function buildTimeContext(userId: number, clock: ClientClock): Promise<string> {
  const lp = localParts(clock);
  const tz = clock.tz || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const nowMs = lp.now.getTime();
  const upcoming = await db
    .select()
    .from(events)
    .where(and(eq(events.userId, userId), gte(events.startAt, lp.now)))
    .orderBy(asc(events.startAt))
    .limit(1);
  const nextEvent = upcoming[0];
  const enabledAlarms = await db.select().from(alarms).where(and(eq(alarms.userId, userId), eq(alarms.enabled, true)));
  const running = await db.select().from(timers).where(and(eq(timers.userId, userId), eq(timers.status, "running")));
  let nextAlarmText = "none set";
  let best = Number.POSITIVE_INFINITY;
  for (const a of enabledAlarms) {
    const [h, m] = a.time.split(":").map(Number);
    const nowMin = lp.hour * 60 + lp.minute;
    const alarmMin = h * 60 + m;
    const dow = WEEKDAY_INDEX[lp.weekday] ?? 0;
    const days = Array.isArray(a.days) ? a.days : [];
    for (let add = 0; add < 8; add++) {
      const day = (dow + add) % 7;
      const matches = days.length === 0 || days.includes(day);
      if (!matches) continue;
      const delta = add * 1440 + alarmMin - nowMin;
      if (delta <= 0) continue;
      if (delta < best) {
        best = delta;
        nextAlarmText = `${a.label} at ${formatAlarmTime(a.time)} (in ${humanDuration(delta * 60000)})${a.briefing ? ", with wake-up briefing" : ""}`;
      }
      break;
    }
  }
  const timerText = running.length
    ? running
        .map((t) => `${t.label} (${humanDuration(Math.max(0, (t.endsAt ? new Date(t.endsAt).getTime() : nowMs) - nowMs))} left)`)
        .join("; ")
    : "none running";
  return [
    `Local time: ${lp.timeText12} on ${lp.dateText} (${lp.tz}). Milliseconds ${String(lp.now.getMilliseconds()).padStart(3, "0")}. Machine timestamp for tool arguments only: ${lp.now.toISOString()}.`,
    `Part of day: ${lp.part}. Weekday: ${lp.weekday}. Greeting: ${lp.greeting}.`,
    `Always speak and write times in 12-hour form (e.g. "4:32 PM", "9 AM"). Never use 24-hour notation in replies, and never say "16:00".`,
    `Next scheduled event: ${nextEvent ? `${nextEvent.title} at ${formatEventInZone(new Date(nextEvent.startAt), tz)} (in ${humanDuration(new Date(nextEvent.startAt).getTime() - nowMs)}); ISO ${new Date(nextEvent.startAt).toISOString()}` : "nothing scheduled"}.`,
    `Next alarm: ${nextAlarmText}.`,
    `Timers: ${timerText}.`,
  ].join("\n");
}

export async function buildSnapshot(userId: number): Promise<string> {
  const now = new Date();
  const ownerTasks = and(eq(tasks.userId, userId), ne(tasks.status, "done"), eq(tasks.archived, false));
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);
  const endOfDay = new Date(startOfDay.getTime() + 86400000);
  const open = await db.select().from(tasks).where(ownerTasks).orderBy(desc(tasks.priority), asc(tasks.dueAt));
  const [{ openCount }] = await db.select({ openCount: sql<number>`count(*)::int` }).from(tasks).where(ownerTasks);
  const overdue = open.filter((t) => t.dueAt && new Date(t.dueAt) < now);
  const todayEvents = await db.select().from(events).where(and(eq(events.userId, userId), gte(events.startAt, startOfDay), lte(events.startAt, endOfDay))).orderBy(asc(events.startAt));
  const [{ done }] = await db.select({ done: sql<number>`count(*)::int` }).from(tasks).where(and(eq(tasks.userId, userId), eq(tasks.status, "done")));
  const [{ inProgress }] = await db.select({ inProgress: sql<number>`count(*)::int` }).from(projects).where(and(eq(projects.userId, userId), eq(projects.status, "in_progress")));
  const weekAgo = new Date(now.getTime() - 7 * 86400000);
  const twoWeeksAgo = new Date(now.getTime() - 14 * 86400000);
  const [{ thisWeek }] = await db.select({ thisWeek: sql<number>`count(*)::int` }).from(tasks).where(and(eq(tasks.userId, userId), eq(tasks.status, "done"), gte(tasks.completedAt, weekAgo)));
  const [{ lastWeek }] = await db
    .select({ lastWeek: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(eq(tasks.userId, userId), eq(tasks.status, "done"), gte(tasks.completedAt, twoWeeksAgo), lte(tasks.completedAt, weekAgo)));
  const eff = lastWeek > 0 ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : thisWeek > 0 ? 100 : 0;
  return [
    `Workspace snapshot: ${done} tasks completed all-time; ${openCount} open tasks; ${inProgress} projects in progress; weekly efficiency ${eff >= 0 ? "+" : ""}${eff}% (${thisWeek} vs ${lastWeek} last week).`,
    `Open tasks (id · code · title · status · priority · due): ${open
      .map((t) => `#${t.id} ${t.code} "${t.title}" ${t.status} ${t.priority}${t.dueAt ? ` due ${formatTime12(new Date(t.dueAt))} on ${new Date(t.dueAt).toDateString()} (ISO ${new Date(t.dueAt).toISOString()})` : ""}`)
      .join(" | ") || "none"}.`,
    `Overdue: ${overdue.map((t) => `#${t.id} "${t.title}"`).join(", ") || "none"}.`,
    `Today's calendar: ${todayEvents.map((e) => `${e.title} ${formatTime12(new Date(e.startAt))} to ${formatTime12(new Date(e.endAt))}`).join(", ") || "clear"}.`,
  ].join("\n");
}

export interface MemoryHit {
  id: number;
  content: string;
  kind: string;
  /** Null for semantic-index hits without a creation timestamp. */
  createdAt: Date | null;
}

/** Best-effort layer from the semantic chunk index (documents/files) — never throws. */
async function ragLayer(userId: number, query: string, limit: number): Promise<MemoryHit[]> {
  try {
    const { searchChunks } = await import("@/lib/rag");
    const k = Math.max(2, Math.min(4, Math.floor(limit / 2)));
    const hits = await searchChunks(userId, query, { resourceTypes: ["document", "file"], k });
    return hits.map((h) => ({
      id: -(h.resourceId * 1000 + h.ordinal),
      content: `[${h.resourceType} #${h.resourceId}] ${h.content}`,
      kind: h.resourceType,
      createdAt: null,
    }));
  } catch {
    return [];
  }
}

export async function recallMemories(userId: number, query: string, limit = 8): Promise<MemoryHit[]> {
  const cleaned = query.replace(/[^\p{L}\p{N}\s]/gu, " ").trim();
  const owner = eq(memories.userId, userId);
  if (!cleaned) {
    return db.select({ id: memories.id, content: memories.content, kind: memories.kind, createdAt: memories.createdAt }).from(memories).where(owner).orderBy(desc(memories.id)).limit(limit);
  }
  try {
    const rows = await db
      .select({
        id: memories.id,
        content: memories.content,
        kind: memories.kind,
        createdAt: memories.createdAt,
        rank: sql<number>`ts_rank(to_tsvector('english', ${memories.content}), plainto_tsquery('english', ${cleaned}))`,
      })
      .from(memories)
      .where(and(owner, sql`to_tsvector('english', ${memories.content}) @@ plainto_tsquery('english', ${cleaned})`))
      .orderBy(sql`ts_rank(to_tsvector('english', ${memories.content}), plainto_tsquery('english', ${cleaned})) desc`)
      .limit(limit);
    if (rows.length >= 3) return rows;
    // Blend FTS hits with keyword hits + latest preferences + semantic chunks
    const words = cleaned.split(/\s+/).filter((w) => w.length > 3).slice(0, 6);
    const extra = words.length
      ? await db
          .select({ id: memories.id, content: memories.content, kind: memories.kind, createdAt: memories.createdAt })
          .from(memories)
          .where(and(owner, sql.join(words.map((w) => sql`${memories.content} ILIKE ${"%" + w + "%"}`), sql` OR `)))
          .orderBy(desc(memories.id))
          .limit(limit)
      : [];
    const prefs = await db
      .select({ id: memories.id, content: memories.content, kind: memories.kind, createdAt: memories.createdAt })
      .from(memories)
      .where(and(owner, eq(memories.kind, "preference")))
      .orderBy(desc(memories.id))
      .limit(4);
    const [chunks] = await Promise.all([ragLayer(userId, cleaned, limit)]);
    const seen = new Set<number>();
    const merged = [...rows, ...extra, ...prefs, ...chunks].filter((m) => (seen.has(m.id) ? false : (seen.add(m.id), true)));
    return merged.slice(0, limit);
  } catch {
    return db.select({ id: memories.id, content: memories.content, kind: memories.kind, createdAt: memories.createdAt }).from(memories).where(owner).orderBy(desc(memories.id)).limit(limit);
  }
}
