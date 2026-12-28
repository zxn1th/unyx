import { OPENJARVIS_TOOLS, executeOpenJarvis } from "@/lib/openjarvis";
import os from "node:os";
import { randomUUID } from "node:crypto";
import { db } from "@/db";
import { and, eq, ne, gte, lte, asc, desc, sql } from "drizzle-orm";
import { tasks, projects, goals, alarms, timers, events, documents, memories, notifications } from "@/db/schema";
import { createResource, updateResource } from "@/lib/resources";
import { webSearch, deepResearch, type ResearchFocus, formatEvidence } from "@/lib/search";
import { searchChunks, ingestChunks } from "@/lib/rag";
import { buildTimeContext, recallMemories, type ClientClock } from "@/lib/context";
import { formatAlarmTime, joinTime12, splitTime24, type Meridiem } from "@/lib/time";
import { executeSafeCommand, runAutonomousTaskAgent, updateIoTDevice, getKernelTelemetry } from "@/lib/kernel";
import { logError } from "@/lib/log";

export interface ToolDef {
  type: "function";
  function: { name: string; description: string; parameters: Record<string, unknown> };
}

export interface ToolOutcome {
  result: string;
  summary: string;
  ok: boolean;
  citations?: { title: string; url: string }[];
}

const str = (d: string, extra: Record<string, unknown> = {}) => ({ type: "string", description: d, ...extra });
const num = (d: string) => ({ type: "number", description: d });
const bool = (d: string) => ({ type: "boolean", description: d });

export const TOOL_DEFS: ToolDef[] = [
  ...OPENJARVIS_TOOLS,
  { type: "function", function: { name: "get_current_time", description: "Get the exact current date, time, timezone, part of day, next alarm and next event.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "list_tasks", description: "List your tasks. Optionally filter by status.", parameters: { type: "object", properties: { status: str("unplanned | planned | scheduled | done | open (all not done)"), limit: num("max rows, default 20") } } } },
  { type: "function", function: { name: "create_task", description: "Create a new task/todo for you.", parameters: { type: "object", properties: { title: str("Task title"), due_at: str("ISO 8601 due datetime (optional)"), priority: str("low | medium | high | urgent"), project: str("Project name to attach (optional)"), notes: str("Extra notes"), reminder: bool("Enable bell reminder") }, required: ["title"] } } },
  { type: "function", function: { name: "complete_task", description: "Mark a task as complete by id or by fuzzy title.", parameters: { type: "object", properties: { task_id: num("Task id"), title_query: str("Part of the task title") } } } },
  { type: "function", function: { name: "update_task", description: "Update a task (reschedule, rename, change priority/status, pin).", parameters: { type: "object", properties: { task_id: num("Task id"), title_query: str("Part of the task title if id unknown"), title: str("New title"), due_at: str("New ISO due date"), scheduled_start: str("ISO start to time-block it"), scheduled_end: str("ISO end"), priority: str("low|medium|high|urgent"), status: str("unplanned|planned|scheduled|done"), pinned: bool("Pin note"), project: str("Project name") } } } },
  { type: "function", function: { name: "delete_task", description: "Delete a task by id or title.", parameters: { type: "object", properties: { task_id: num("Task id"), title_query: str("Part of the task title") } } } },
  { type: "function", function: { name: "create_project", description: "Create a project.", parameters: { type: "object", properties: { name: str("Project name"), category: str("Sport | Study | Project | Work | Personal"), description: str("Short description"), steps_total: num("Milestones count, default 4") }, required: ["name"] } } },
  { type: "function", function: { name: "update_project", description: "Update a project's status or progress (e.g. archive/stop, complete, advance steps).", parameters: { type: "object", properties: { name: str("Project name (fuzzy)"), status: str("in_progress | completed | stopped | planned"), steps_done: num("Milestones done"), done_summary: str("Summary of done work") }, required: ["name"] } } },
  { type: "function", function: { name: "set_alarm", description: "Set an alarm clock in your local time. Prefer 12-hour input such as '7:30 AM'; 24-hour 'HH:MM' is also accepted and normalised.", parameters: { type: "object", properties: { time: str("Time such as '7:30 AM' (12-hour preferred) or '19:30'"), label: str("Alarm label"), days: { type: "array", items: { type: "number" }, description: "Repeat weekdays 0=Sun..6=Sat. Empty = once" }, briefing: bool("Speak a wake-up briefing with schedule and top tasks") }, required: ["time"] } } },
  { type: "function", function: { name: "toggle_alarm", description: "Enable/disable or delete an alarm by label or time.", parameters: { type: "object", properties: { query: str("label or HH:MM"), enabled: bool("true to enable, false to disable"), delete: bool("delete the alarm") }, required: ["query"] } } },
  { type: "function", function: { name: "set_timer", description: "Start a countdown timer or pomodoro.", parameters: { type: "object", properties: { minutes: num("Duration in minutes"), label: str("Label"), kind: str("timer | pomodoro | break") }, required: ["minutes"] } } },
  { type: "function", function: { name: "cancel_timer", description: "Cancel running timers (all or by label).", parameters: { type: "object", properties: { label: str("Label to match; omit for all") } } } },
  { type: "function", function: { name: "create_event", description: "Create a calendar event / time block.", parameters: { type: "object", properties: { title: str("Event title"), start_at: str("ISO start"), end_at: str("ISO end (default +1h)"), notes: str("Notes") }, required: ["title", "start_at"] } } },
  { type: "function", function: { name: "list_events", description: "List calendar events within the next N days.", parameters: { type: "object", properties: { days: num("How many days ahead, default 7") } } } },
  { type: "function", function: { name: "add_goal", description: "Add a monthly goal.", parameters: { type: "object", properties: { title: str("Goal title") }, required: ["title"] } } },
  { type: "function", function: { name: "complete_goal", description: "Mark a monthly goal done by title.", parameters: { type: "object", properties: { title_query: str("Part of the goal title") }, required: ["title_query"] } } },
  { type: "function", function: { name: "create_document", description: "Create a markdown document / note in your indexed second brain.", parameters: { type: "object", properties: { title: str("Title"), content: str("Complete markdown content") }, required: ["title", "content"] } } },
  { type: "function", function: { name: "read_document", description: "Search for and read the complete markdown content of an indexed document. Use this before analysing, critiquing, quizzing, or extending study notes.", parameters: { type: "object", properties: { document_id: num("Exact document id when known"), title_query: str("Document title or content search when id is unknown") } } } },
  { type: "function", function: { name: "append_document", description: "Append a synthesis, critique, notes, or active-recall flashcards to an existing document and refresh its second-brain index.", parameters: { type: "object", properties: { document_id: num("Exact document id when known"), title_query: str("Document title search when id is unknown"), heading: str("Optional markdown section heading without # characters"), content: str("Markdown content to append") }, required: ["content"] } } },
  { type: "function", function: { name: "create_study_plan", description: "Create a complete study workspace atomically: one Study project, sequential module tasks, and an indexed master syllabus document.", parameters: { type: "object", properties: { topic: str("Subject to study"), objective: str("Concrete learning outcome or exam/project objective"), modules: { type: "array", items: { type: "string" }, description: "Ordered module names you generate for the topic (3-12 specific modules)" }, weeks: num("Timeline in weeks, default 6"), start_date: str("Optional ISO 8601 start date") }, required: ["topic"] } } },
  { type: "function", function: { name: "remember", description: "Persist a fact or preference about you to long-term memory.", parameters: { type: "object", properties: { fact: str("The fact to remember"), kind: str("fact | preference | summary") }, required: ["fact"] } } },
  { type: "function", function: { name: "recall", description: "Search long-term memory.", parameters: { type: "object", properties: { query: str("Search query") }, required: ["query"] } } },
  { type: "function", function: { name: "search_workspace", description: "Semantic hybrid search across your entire workspace — indexed documents, uploaded files (text/code/PDF content), and short/long-term memories. Use before creating anything to check for existing material.", parameters: { type: "object", properties: { query: str("What to search for"), kinds: { type: "array", items: { type: "string", enum: ["document", "file", "memory"] }, description: "Restrict to these resource kinds; omit for all" }, limit: num("Max hits, default 6") }, required: ["query"] } } },
  { type: "function", function: { name: "web_search", description: "Search the live web (news, weather, stocks, docs, sports) via SerpApi/Tavily.", parameters: { type: "object", properties: { query: str("Search query"), kind: str("search | news") }, required: ["query"] } } },
  { type: "function", function: { name: "deep_research", description: "Parallel multi-query research with full-page extraction and citations. Academic mode targets Google Scholar, arXiv, and biomedical literature; technical mode prioritizes primary documentation and implementation evidence.", parameters: { type: "object", properties: { topic: str("Research topic or question"), focus: str("academic | technical | general", { enum: ["academic", "technical", "general"] }) }, required: ["topic"] } } },
  { type: "function", function: { name: "system_telemetry", description: "Inspect live host telemetry: CPU load, RAM, uptime, platform.", parameters: { type: "object", properties: {} } } },
  { type: "function", function: { name: "kernel_execute_command", description: "Execute a safe terminal / OS command on the local system bridge and return stdout, stderr, and exit code.", parameters: { type: "object", properties: { command: str("Shell command to run e.g. ls -la, uname -a, git status, df -h, node -v") }, required: ["command"] } } },
  { type: "function", function: { name: "assign_task_to_agent", description: "Delegate a task to Unyx autonomous background agent. The agent will conduct research/drafting, synthesize documentation, and complete the task.", parameters: { type: "object", properties: { task_id: num("Task ID to delegate"), title_query: str("Task title search if id is unknown") } } } },
  { type: "function", function: { name: "kernel_control_iot", description: "Control smart environmental parameters (lighting, audio preset, focus lock, target climate).", parameters: { type: "object", properties: { device_id: str("Device ID e.g. iot-light-sanctuary, iot-audio-spatial, iot-display-hud, iot-climate-sanctuary"), state: { type: "object", description: "State patch e.g. { brightness: 80, focusLock: true, kelvin: 2700, volume: 50 }" } }, required: ["device_id", "state"] } } },
  { type: "function", function: { name: "notify", description: "Push a notification to your bell.", parameters: { type: "object", properties: { title: str("Title"), body: str("Body") }, required: ["title"] } } },
];

export function getTelemetry() {
  const cpus = os.cpus();
  const load = os.loadavg()[0];
  const cpuPct = cpus.length ? Math.min(100, Math.round((load / cpus.length) * 100)) : 0;
  const total = os.totalmem();
  const free = os.freemem();
  const memPct = Math.round(((total - free) / total) * 100);
  return {
    cpuPct,
    load1: Number(load.toFixed(2)),
    cores: cpus.length,
    cpuModel: cpus[0]?.model ?? "unknown",
    memPct,
    memUsedGb: Number(((total - free) / 1024 ** 3).toFixed(2)),
    memTotalGb: Number((total / 1024 ** 3).toFixed(2)),
    uptimeMin: Math.round(os.uptime() / 60),
    platform: `${os.platform()} ${os.release()}`,
    hostname: os.hostname(),
    processMemMb: Math.round(process.memoryUsage().rss / 1024 ** 2),
  };
}

/**
 * Accepts "7:30 AM", "7:30am", "19:30" or "7" and returns stored 24-hour "HH:MM".
 * Ambiguous hours without a meridiem are read literally as 24-hour values.
 */
export function normalizeTimeInput(raw: string): string | null {
  const value = raw.trim().toLowerCase().replace(/\./g, "");
  const match = value.match(/^(\d{1,2})(?::(\d{1,2}))?\s*(am|pm|a m|p m)?$/);
  if (!match) return null;
  const hourNum = Number(match[1]);
  const minute = Number(match[2] ?? 0);
  if (!Number.isFinite(hourNum) || hourNum > 23 || minute > 59) return null;
  const meridiemRaw = match[3]?.replace(/\s/g, "");
  if (meridiemRaw === "am" || meridiemRaw === "pm") {
    if (hourNum < 1 || hourNum > 12) return null;
    return joinTime12(hourNum, minute, meridiemRaw.toUpperCase() as Meridiem);
  }
  return `${String(hourNum).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

/** Exact id or exact case-insensitive title only — never guess which task to mutate. */
async function findTask(userId: number, id?: number, query?: string) {
  const owner = eq(tasks.userId, userId);
  if (id) {
    const [t] = await db.select().from(tasks).where(and(eq(tasks.id, id), owner)).limit(1);
    return t ?? null;
  }
  const needle = query?.trim();
  if (!needle) return null;
  const rows = await db
    .select()
    .from(tasks)
    .where(and(owner, sql`${tasks.title} ILIKE ${needle}`))
    .orderBy(desc(tasks.id))
    .limit(2);
  return rows.length === 1 ? rows[0] : null;
}

async function findProjectId(userId: number, name?: string): Promise<number | null> {
  if (!name) return null;
  const rows = await db.select().from(projects).where(and(eq(projects.userId, userId), sql`${projects.name} ILIKE ${"%" + name + "%"}`)).limit(1);
  return rows[0]?.id ?? null;
}

/** Never silently pick the "latest" document: require an exact id or unique title match. */
async function findDocument(userId: number, id?: number, query?: string) {
  const owner = eq(documents.userId, userId);
  if (id) {
    const [document] = await db.select().from(documents).where(and(eq(documents.id, id), owner)).limit(1);
    return document ?? null;
  }
  const needle = query?.trim();
  if (!needle) return null;
  const exact = await db
    .select()
    .from(documents)
    .where(and(owner, sql`${documents.title} ILIKE ${needle}`))
    .orderBy(desc(documents.updatedAt))
    .limit(2);
  if (exact.length === 1) return exact[0];
  if (exact.length > 1) return null;
  const partial = await db
    .select()
    .from(documents)
    .where(and(owner, sql`${documents.title} ILIKE ${"%" + needle + "%"}`))
    .orderBy(desc(documents.updatedAt))
    .limit(2);
  return partial.length === 1 ? partial[0] : null;
}

const j = (v: unknown) => JSON.stringify(v);

/**
 * Executes a model-requested tool. `userId` scopes every workspace write and
 * read to the caller — never bypass it for autonomous flows.
 */
export async function executeTool(
  name: string,
  args: Record<string, unknown>,
  clock: ClientClock,
  userId: number,
): Promise<ToolOutcome> {
  try {
    if (name.startsWith("jarvis_")) return await executeOpenJarvis(name, args);
    switch (name) {
      case "get_current_time": {
        const ctx = await buildTimeContext(userId, clock);
        return { ok: true, result: ctx, summary: "Checked the clock" };
      }
      case "list_tasks": {
        const status = String(args.status ?? "open");
        const limit = Math.max(1, Math.min(200, Math.floor(Number(args.limit) || 20)));
        const owner = eq(tasks.userId, userId);
        const where = status === "open" ? and(owner, ne(tasks.status, "done")) : status === "all" ? owner : and(owner, eq(tasks.status, status));
        const rows = await db.select().from(tasks).where(where).orderBy(asc(tasks.dueAt), desc(tasks.id)).limit(limit);
        return { ok: true, result: j(rows.map((t) => ({ id: t.id, code: t.code, title: t.title, status: t.status, priority: t.priority, dueAt: t.dueAt, projectId: t.projectId }))), summary: `Listed ${rows.length} tasks` };
      }
      case "create_task": {
        const title = String(args.title ?? "").trim();
        if (!title) return { ok: false, result: "A task title is required", summary: "Task needs a title" };
        const projectId = await findProjectId(userId, args.project as string | undefined);
        const row = await createResource(userId, "tasks", {
          title,
          notes: String(args.notes ?? ""),
          priority: String(args.priority ?? "medium"),
          dueAt: args.due_at ? String(args.due_at) : null,
          status: args.due_at ? "planned" : "unplanned",
          projectId,
          reminder: Boolean(args.reminder ?? false),
        });
        return { ok: true, result: j(row), summary: `Created task ${row.code} "${row.title}"` };
      }
      case "complete_task": {
        const t = await findTask(userId, args.task_id as number | undefined, args.title_query as string | undefined);
        if (!t) return { ok: false, result: "Task not found", summary: "Task not found" };
        const row = await updateResource(userId, "tasks", t.id, { status: "done" });
        return { ok: true, result: j(row), summary: `Completed "${t.title}"` };
      }
      case "update_task": {
        const t = await findTask(userId, args.task_id as number | undefined, args.title_query as string | undefined);
        if (!t) return { ok: false, result: "Task not found", summary: "Task not found" };
        const patch: Record<string, unknown> = {};
        if (args.title) patch.title = args.title;
        if (args.due_at) patch.dueAt = args.due_at;
        if (args.scheduled_start) patch.scheduledStart = args.scheduled_start;
        if (args.scheduled_end) patch.scheduledEnd = args.scheduled_end;
        if (args.priority) patch.priority = args.priority;
        if (args.status) patch.status = args.status;
        if (typeof args.pinned === "boolean") patch.pinned = args.pinned;
        if (args.project) {
          const projectId = await findProjectId(userId, args.project as string);
          if (!projectId) return { ok: false, result: `Project "${args.project}" not found`, summary: "Project not found" };
          patch.projectId = projectId;
        }
        if (patch.dueAt && !patch.status && t.status === "unplanned") patch.status = "planned";
        const row = await updateResource(userId, "tasks", t.id, patch);
        if (!row) return { ok: false, result: "Task not found", summary: "Task not found" };
        if (args.scheduled_start) {
          const start = new Date(String(args.scheduled_start));
          const end = args.scheduled_end ? new Date(String(args.scheduled_end)) : new Date(start.getTime() + 3600000);
          await createResource(userId, "events", { title: String(row.title), startAt: start.toISOString(), endAt: end.toISOString(), taskId: t.id });
        }
        return { ok: true, result: j(row), summary: `Updated "${row.title}"` };
      }
      case "delete_task": {
        const t = await findTask(userId, args.task_id as number | undefined, args.title_query as string | undefined);
        if (!t) return { ok: false, result: "Task not found", summary: "Task not found" };
        await db.delete(tasks).where(and(eq(tasks.id, t.id), eq(tasks.userId, userId)));
        return { ok: true, result: `Deleted task #${t.id}`, summary: `Deleted "${t.title}"` };
      }
      case "create_project": {
        const row = await createResource(userId, "projects", { name: String(args.name), category: String(args.category ?? "Project"), description: String(args.description ?? ""), stepsTotal: Number(args.steps_total ?? 4), status: "in_progress" });
        const [{ c }] = await db.select({ c: sql<number>`count(*)::int` }).from(projects).where(and(eq(projects.userId, userId), eq(projects.status, "in_progress")));
        return { ok: true, result: j({ ...row, inProgressCount: c }), summary: `Created project "${row.name}"` };
      }
      case "update_project": {
        const id = await findProjectId(userId, String(args.name));
        if (!id) return { ok: false, result: "Project not found", summary: "Project not found" };
        const patch: Record<string, unknown> = {};
        if (args.status) patch.status = args.status;
        if (args.steps_done !== undefined) patch.stepsDone = Number(args.steps_done);
        if (args.done_summary) patch.doneSummary = args.done_summary;
        const row = await updateResource(userId, "projects", id, patch);
        return { ok: true, result: j(row), summary: `Updated project "${row?.name}"` };
      }
      case "set_alarm": {
        const time = normalizeTimeInput(String(args.time ?? ""));
        if (!time) return { ok: false, result: "Could not understand the alarm time", summary: "Alarm time not understood" };
        const row = await createResource(userId, "alarms", { time, label: String(args.label ?? "Alarm"), days: Array.isArray(args.days) ? args.days : [], briefing: Boolean(args.briefing ?? false), enabled: true });
        const { hour, minute, meridiem } = splitTime24(time);
        return { ok: true, result: j({ ...row, displayTime: formatAlarmTime(time) }), summary: `Alarm set for ${hour}:${String(minute).padStart(2, "0")} ${meridiem}` };
      }
      case "toggle_alarm": {
        const q = String(args.query);
        const normalized = normalizeTimeInput(q);
        const rows = await db
          .select()
          .from(alarms)
          .where(and(eq(alarms.userId, userId), sql`${alarms.label} ILIKE ${"%" + q + "%"} OR ${alarms.time} = ${normalized ?? q}`))
          .orderBy(desc(alarms.id))
          .limit(1);
        if (!rows[0]) return { ok: false, result: "Alarm not found", summary: "Alarm not found" };
        if (args.delete) {
          await db.delete(alarms).where(and(eq(alarms.id, rows[0].id), eq(alarms.userId, userId)));
          return { ok: true, result: "deleted", summary: `Deleted alarm ${rows[0].label}` };
        }
        const row = await updateResource(userId, "alarms", rows[0].id, { enabled: args.enabled !== false });
        return { ok: true, result: j(row), summary: `${args.enabled !== false ? "Enabled" : "Disabled"} alarm ${rows[0].label}` };
      }
      case "set_timer": {
        const minutes = Number(args.minutes);
        const kind = String(args.kind ?? "timer");
        const row = await createResource(userId, "timers", { label: String(args.label ?? (kind === "pomodoro" ? "Focus sprint" : "Timer")), kind, durationSec: Math.round(minutes * 60), status: "running" });
        return { ok: true, result: j(row), summary: `Timer ${minutes} min started` };
      }
      case "cancel_timer": {
        const label = args.label ? String(args.label) : null;
        const rows = await db.select().from(timers).where(and(eq(timers.userId, userId), eq(timers.status, "running")));
        const targets = label ? rows.filter((t) => t.label.toLowerCase().includes(label.toLowerCase())) : rows;
        for (const t of targets) await updateResource(userId, "timers", t.id, { status: "cancelled" });
        return { ok: true, result: `Cancelled ${targets.length} timer(s)`, summary: `Cancelled ${targets.length} timer(s)` };
      }
      case "create_event": {
        const row = await createResource(userId, "events", { title: String(args.title), startAt: String(args.start_at), endAt: args.end_at ? String(args.end_at) : null, notes: String(args.notes ?? "") });
        return { ok: true, result: j(row), summary: `Scheduled "${row.title}"` };
      }
      case "list_events": {
        const days = Number(args.days ?? 7);
        const now = new Date();
        const rows = await db
          .select()
          .from(events)
          .where(and(eq(events.userId, userId), gte(events.endAt, now), lte(events.startAt, new Date(now.getTime() + days * 86400000))))
          .orderBy(asc(events.startAt));
        return { ok: true, result: j(rows), summary: `Listed ${rows.length} events` };
      }
      case "add_goal": {
        const row = await createResource(userId, "goals", { title: String(args.title) });
        return { ok: true, result: j(row), summary: `Added goal "${row.title}"` };
      }
      case "complete_goal": {
        const rows = await db.select().from(goals).where(and(eq(goals.userId, userId), sql`${goals.title} ILIKE ${"%" + String(args.title_query) + "%"}`)).orderBy(desc(goals.id)).limit(1);
        if (!rows[0]) return { ok: false, result: "Goal not found", summary: "Goal not found" };
        await db.update(goals).set({ done: true }).where(and(eq(goals.id, rows[0].id), eq(goals.userId, userId)));
        return { ok: true, result: "done", summary: `Goal "${rows[0].title}" complete` };
      }
      case "create_document": {
        const row = await createResource(userId, "documents", { title: String(args.title), content: String(args.content) });
        return { ok: true, result: j({ id: row.id, title: row.title }), summary: `Saved document "${row.title}"` };
      }
      case "read_document": {
        const document = await findDocument(userId, args.document_id as number | undefined, args.title_query as string | undefined);
        if (!document) return { ok: false, result: "No document matched the request", summary: "Document not found" };
        return {
          ok: true,
          result: j({ id: document.id, title: document.title, tags: document.tags, updatedAt: document.updatedAt, content: document.content }),
          summary: `Read complete document "${document.title}"`,
        };
      }
      case "append_document": {
        const document = await findDocument(userId, args.document_id as number | undefined, args.title_query as string | undefined);
        if (!document) return { ok: false, result: "No document matched the request", summary: "Document not found" };
        const addition = String(args.content ?? "").trim();
        if (!addition) return { ok: false, result: "Append content was empty", summary: "Nothing appended" };
        const heading = String(args.heading ?? "").replace(/^#+\s*/, "").trim();
        const block = `${heading ? `## ${heading}\n\n` : ""}${addition}`;
        const content = `${document.content.trimEnd()}\n\n${block}\n`;
        const row = await updateResource(userId, "documents", document.id, { content });
        return {
          ok: true,
          result: j({ id: document.id, title: document.title, appendedCharacters: block.length, updatedAt: row?.updatedAt }),
          summary: `Appended ${block.length} characters to "${document.title}"`,
        };
      }
      case "create_study_plan": {
        const topic = String(args.topic ?? "").trim();
        if (!topic) return { ok: false, result: "A study topic is required", summary: "Study plan needs a topic" };
        const objective = String(args.objective ?? `Build first-principles understanding and applied competence in ${topic}.`).trim();
        const suppliedModules = Array.isArray(args.modules) ? args.modules.map((module) => String(module).trim()).filter(Boolean) : [];
        const moduleNames = (suppliedModules.length
          ? suppliedModules
          : [`${topic} foundations and vocabulary`, `Core models and mechanisms in ${topic}`, `Applied methods and worked examples`, `Evidence, limitations, and common failure modes`, `Synthesis and capstone assessment`]
        ).slice(0, 12);
        const weeks = Math.max(1, Math.min(52, Math.round(Number(args.weeks ?? 6))));
        const parsedStart = args.start_date ? new Date(String(args.start_date)) : clock.now ? new Date(clock.now) : new Date();
        const start = Number.isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
        start.setHours(18, 0, 0, 0);
        const moduleSpanDays = Math.max(1, Math.floor((weeks * 7) / moduleNames.length));

        const created = await db.transaction(async (tx) => {
          await tx.execute(sql`select pg_advisory_xact_lock(hashtext('unyx_create_study_plan'))`);
          const [project] = await tx
            .insert(projects)
            .values({
              userId,
              name: topic,
              description: objective,
              status: "in_progress",
              category: "Study",
              stepsTotal: moduleNames.length,
              stepsDone: 0,
            })
            .returning();

          const taskRows = moduleNames.map((module, index) => {
            const dueAt = new Date(start);
            dueAt.setDate(dueAt.getDate() + (index + 1) * moduleSpanDays);
            return {
              userId,
              code: `UNX-${randomUUID().slice(0, 8).toUpperCase()}`,
              title: `Module ${index + 1}: ${module}`,
              notes: index === 0 ? `Begin the ${topic} syllabus. Objective: ${objective}` : `Complete after Module ${index}. Produce retrieval notes and one applied exercise.`,
              projectId: project.id,
              status: "planned",
              assignedTo: "user",
              priority: index === 0 ? "high" : "medium",
              icon: "book",
              dueAt,
              sortOrder: index,
            };
          });
          const createdTasks = await tx.insert(tasks).values(taskRows).returning();

          const schedule = createdTasks
            .map((task, index) => `### ${index + 1}. ${moduleNames[index]}\n\n- **Target date:** ${task.dueAt?.toISOString().slice(0, 10)}\n- **Task:** ${task.code}\n- **Output:** concise retrieval notes, key questions, one worked application, and unresolved gaps.`)
            .join("\n\n");
          const syllabus = `# ${topic} — Master Syllabus\n\n## Learning objective\n\n${objective}\n\n## Timeline\n\n${weeks} week${weeks === 1 ? "" : "s"}, beginning ${start.toISOString().slice(0, 10)}. Modules are sequential; revise the schedule when evidence of mastery warrants it.\n\n## Modules\n\n${schedule}\n\n## Study protocol\n\n1. Start each module by writing what you already believe and what would change your mind.\n2. Learn definitions and mechanisms from first principles before memorising terminology.\n3. Use retrieval practice: close the source and reconstruct the argument, process, or derivation.\n4. Complete at least one applied exercise or counterexample per module.\n5. Record uncertainty, conflicting evidence, and open questions rather than smoothing them away.\n6. End each module with a short synthesis and active-recall flashcards.\n\n## Assessment\n\nDemonstrate mastery by explaining the subject without notes, solving a novel application, critiquing a weak claim, and completing a capstone synthesis that links all modules.\n`;
          const [document] = await tx
            .insert(documents)
            .values({ userId, title: `${topic} — Master Syllabus`, content: syllabus, tags: ["study", "syllabus", topic.toLowerCase()] })
            .returning();
          await tx.insert(memories).values({
            userId,
            content: `Study syllabus '${document.title}': ${objective}. Modules: ${moduleNames.join("; ")}.`,
            kind: "document",
            source: `document:${document.id}`,
          });
          return { project, tasks: createdTasks, document };
        });

        return {
          ok: true,
          result: j({
            project: { id: created.project.id, name: created.project.name, category: created.project.category },
            tasks: created.tasks.map((task) => ({ id: task.id, code: task.code, title: task.title, dueAt: task.dueAt })),
            syllabus: { id: created.document.id, title: created.document.title },
            weeks,
          }),
          summary: `Created ${weeks}-week study plan for "${topic}" with ${created.tasks.length} modules`,
        };
      }
      case "remember": {
        const [row] = await db.insert(memories).values({ userId, content: String(args.fact), kind: String(args.kind ?? "fact"), source: "conversation" }).returning();
        // Index the new memory in the semantic store (best effort).
        try {
          void await ingestChunks(userId, "memory", row.id, String(args.fact));
        } catch {
          /* lexical recall still covers it */
        }
        return { ok: true, result: "stored", summary: "Committed to memory" };
      }
      case "recall": {
        const rows = await recallMemories(userId, String(args.query), 8);
        return { ok: true, result: j(rows.map((r) => ({ kind: r.kind, content: r.content, at: r.createdAt }))), summary: `Recalled ${rows.length} memories` };
      }
      case "search_workspace": {
        const kinds = Array.isArray(args.kinds)
          ? (args.kinds as string[]).filter((k): k is "document" | "file" | "memory" => k === "document" || k === "file" || k === "memory")
          : undefined;
        const limit = typeof args.limit === "number" && Number.isFinite(args.limit) ? args.limit : 6;
        const hits = await searchChunks(userId, String(args.query), { resourceTypes: kinds, k: limit });
        if (!hits.length) return { ok: true, result: j({ hits: [], note: "No indexed chunks matched. Nothing exists yet for this query." }), summary: "Workspace search found nothing" };
        const kindLabel = { document: "Document", file: "File", memory: "Memory" } as const;
        return {
          ok: true,
          result: j({
            engine: hits[0].embedding ? "hybrid lexical+vector" : "lexical",
            hits: hits.map((h) => ({
              kind: kindLabel[h.resourceType],
              resourceId: h.resourceId,
              excerpt: h.content.slice(0, 700),
              score: Number(h.score.toFixed(4)),
            })),
          }),
          summary: `Workspace search returned ${hits.length} relevant chunks`,
        };
      }
      case "web_search": {
        const r = await webSearch(userId, String(args.query), (args.kind as "search" | "news") ?? "search");
        if (r.engine === "none") return await executeOpenJarvis("jarvis_web_search", { query: String(args.query) });
        const evidence = r.evidence ?? [];
        return {
          ok: true,
          result: [
            `Engine: ${r.engine}. Answer box: ${r.answer || "none"}.`,
            `Cite sources exactly as [S1], [S2] using this evidence pack. Never invent a URL.`,
            formatEvidence(evidence),
          ].join("\n\n"),
          summary: `Searched the web via ${r.engine} · ${evidence.length} ranked sources`,
          citations: evidence.slice(0, 6).map((x) => ({ title: x.title, url: x.url })),
        };
      }
      case "deep_research": {
        const requestedFocus = String(args.focus ?? "general");
        const focus: ResearchFocus = requestedFocus === "academic" || requestedFocus === "technical" ? requestedFocus : "general";
        const r = await deepResearch(userId, String(args.topic), focus);
        if (r.engine === "none") return { ok: false, result: `Research unavailable: ${r.error}`, summary: "Research unavailable" };
        return {
          ok: true,
          result: j({ engine: r.engine, focus: r.focus, subQueries: r.subQueries, answer: r.answer, results: r.results.map((x) => ({ title: x.title, url: x.url, source: x.source, content: x.snippet.slice(0, 1800) })) }),
          summary: `Completed ${focus} research across ${r.subQueries.length} parallel queries`,
          citations: r.results.slice(0, 12).map((x) => ({ title: x.title, url: x.url })),
        };
      }
      case "system_telemetry": {
        return { ok: true, result: j({ basic: getTelemetry(), kernel: getKernelTelemetry() }), summary: "Read system telemetry" };
      }
      case "kernel_execute_command": {
        const cmd = String(args.command ?? "");
        const res = await executeSafeCommand(cmd);
        return {
          ok: res.ok,
          result: j(res),
          summary: `CLI: ${cmd.slice(0, 30)} (exit ${res.exitCode}, ${res.durationMs}ms)`,
        };
      }
      case "assign_task_to_agent": {
        const t = await findTask(userId, args.task_id as number | undefined, args.title_query as string | undefined);
        if (!t) return { ok: false, result: "Task not found", summary: "Task not found" };
        await updateResource(userId, "tasks", t.id, { assignedTo: "unyx", agentStatus: "queued" });
        // Trigger execution asynchronously so brain can reply immediately or wait
        void runAutonomousTaskAgent(t.id, userId).catch((error: unknown) => logError("agent.background_run_failed", error, { taskId: t.id }));
        return {
          ok: true,
          result: j({ taskId: t.id, title: t.title, assignedTo: "unyx", status: "queued" }),
          summary: `Delegated task #${t.id} "${t.title}" to Unyx autonomous agent`,
        };
      }
      case "kernel_control_iot": {
        const devId = String(args.device_id ?? "");
        const statePatch = (args.state as Record<string, unknown>) ?? {};
        const updated = await updateIoTDevice(userId, devId, statePatch);
        if (!updated) return { ok: false, result: "Device not found", summary: "IoT device not found" };
        return {
          ok: true,
          result: j(updated),
          summary: `Updated IoT device ${updated.name}`,
        };
      }
      case "notify": {
        await db.insert(notifications).values({ userId, kind: "unyx", title: String(args.title), body: String(args.body ?? ""), dedupeKey: `unyx-${Date.now()}` });
        return { ok: true, result: "sent", summary: "Notification sent" };
      }
      default:
        return { ok: false, result: `Unknown tool ${name}`, summary: `Unknown tool ${name}` };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    return { ok: false, result: `Tool error: ${msg}`, summary: `${name} failed` };
  }
}

export async function documentCount(userId?: number): Promise<number> {
  const owner = userId ? eq(documents.userId, userId) : undefined;
  const [{ c }] = await db.select({ c: sql<number>`count(*)::int` }).from(documents).where(owner);
  return c;
}
