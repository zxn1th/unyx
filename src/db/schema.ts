import {
  pgTable,
  serial,
  text,
  integer,
  boolean,
  timestamp,
  jsonb,
  index,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("users", {
  id: serial("id").primaryKey(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  /** scrypt:<salt>:<hash> — see lib/auth.ts */
  passwordHash: text("password_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const workspaces = pgTable("workspaces", {
  id: serial("id").primaryKey(),
  name: text("name").notNull().default("Unyx"),
  ownerId: integer("owner_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [uniqueIndex("workspaces_owner_id_idx").on(t.ownerId)]);

export const sessions = pgTable("sessions", {
  /** Random 32-byte token, delivered in the HttpOnly `unyx_session` cookie. */
  token: text("token").primaryKey(),
  userId: integer("user_id").references(() => users.id, { onDelete: "cascade" }).notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const projects = pgTable("projects", {
  /** Owning user. Logical FK to users.id; 1 is adopted by the first registered account. */
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  description: text("description").notNull().default(""),
  // in_progress | completed | stopped | planned
  status: text("status").notNull().default("in_progress"),
  // Sport | Study | Project | Work | Personal
  category: text("category").notNull().default("Project"),
  color: text("color").notNull().default("#18181B"),
  stepsTotal: integer("steps_total").notNull().default(4),
  stepsDone: integer("steps_done").notNull().default(0),
  doneSummary: text("done_summary").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const tasks = pgTable("tasks", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  code: text("code").notNull().default(""),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  projectId: integer("project_id").references(() => projects.id, { onDelete: "set null" }),
  // unplanned | planned | scheduled | done
  status: text("status").notNull().default("unplanned"),
  // low | medium | high | urgent
  priority: text("priority").notNull().default("medium"),
  icon: text("icon").notNull().default("check"),
  dueAt: timestamp("due_at", { withTimezone: true }),
  scheduledStart: timestamp("scheduled_start", { withTimezone: true }),
  scheduledEnd: timestamp("scheduled_end", { withTimezone: true }),
  reminder: boolean("reminder").notNull().default(false),
  pinned: boolean("pinned").notNull().default(false),
  /** low | medium | high — cognitive energy required. */
  energy: text("energy").notNull().default("medium"),
  /** none | daily | weekdays | weekly | monthly */
  recurrence: text("recurrence").notNull().default("none"),
  /** Ids this task is blocked by. */
  dependsOn: jsonb("depends_on").$type<number[]>().notNull().default([]),
  /** Context-aware checklist items. */
  subtasks: jsonb("subtasks").$type<{ id: string; title: string; done: boolean }[]>().notNull().default([]),
  estMinutes: integer("est_minutes").notNull().default(30),
  /** Assigned agent or person. Existing installations may still contain legacy values. */
  assignedTo: text("assigned_to").notNull().default("user"),
  /** Autonomous execution lifecycle: "idle" | "queued" | "running" | "completed" | "failed" */
  agentStatus: text("agent_status").notNull().default("idle"),
  /** Cognitive load score (1-10) */
  cognitiveLoad: integer("cognitive_load").notNull().default(5),
  archived: boolean("archived").notNull().default(false),
  sortOrder: integer("sort_order").notNull().default(0),
  completedAt: timestamp("completed_at", { withTimezone: true }),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const goals = pgTable("goals", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  done: boolean("done").notNull().default(false),
  month: text("month").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const alarms = pgTable("alarms", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  label: text("label").notNull().default("Alarm"),
  // "HH:MM" 24h local time
  time: text("time").notNull(),
  // repeat days 0..6 (Sun..Sat). Empty = one-shot
  days: jsonb("days").$type<number[]>().notNull().default([]),
  enabled: boolean("enabled").notNull().default(true),
  briefing: boolean("briefing").notNull().default(false),
  sound: text("sound").notNull().default("chime"),
  lastFiredOn: text("last_fired_on").notNull().default(""),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const timers = pgTable("timers", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  label: text("label").notNull().default("Timer"),
  // timer | pomodoro | break
  kind: text("kind").notNull().default("timer"),
  durationSec: integer("duration_sec").notNull(),
  remainingSec: integer("remaining_sec").notNull(),
  endsAt: timestamp("ends_at", { withTimezone: true }),
  // running | paused | done | cancelled
  status: text("status").notNull().default("running"),
  announced: boolean("announced").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const events = pgTable("events", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  notes: text("notes").notNull().default(""),
  startAt: timestamp("start_at", { withTimezone: true }).notNull(),
  endAt: timestamp("end_at", { withTimezone: true }).notNull(),
  color: text("color").notNull().default("#18181B"),
  taskId: integer("task_id").references(() => tasks.id, { onDelete: "set null" }),
  linkedDocId: integer("linked_doc_id").references(() => documents.id, { onDelete: "set null" }),
  prepMinutes: integer("prep_minutes").notNull().default(0),
  travelMinutes: integer("travel_minutes").notNull().default(0),
  notified: boolean("notified").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const documents = pgTable("documents", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  title: text("title").notNull(),
  content: text("content").notNull().default(""),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  /** note | database */
  kind: text("kind").notNull().default("note"),
  /** Bidirectional [[wiki-link]] targets, resolved to document ids. */
  linkedIds: jsonb("linked_ids").$type<number[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const memories = pgTable("memories", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  content: text("content").notNull(),
  // fact | preference | summary | document | project | event
  kind: text("kind").notNull().default("fact"),
  source: text("source").notNull().default("conversation"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const messages = pgTable("messages", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  role: text("role").notNull(),
  content: text("content").notNull(),
  provider: text("provider").notNull().default(""),
  model: text("model").notNull().default(""),
  toolCalls: jsonb("tool_calls").$type<{ name: string; args: Record<string, unknown>; ok: boolean; summary: string }[]>().notNull().default([]),
  citations: jsonb("citations").$type<{ title: string; url: string }[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

export const notifications = pgTable("notifications", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  // alarm | timer | overdue | upcoming | telemetry | system | unyx
  kind: text("kind").notNull().default("system"),
  title: text("title").notNull(),
  body: text("body").notNull().default(""),
  dedupeKey: text("dedupe_key").notNull().default(""),
  read: boolean("read").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [
  uniqueIndex("notifications_dedupe_key_idx").on(t.userId, t.dedupeKey).where(sql`${t.dedupeKey} <> ''`),
  index("notifications_user_created_idx").on(t.userId, t.createdAt),
]);

export const files = pgTable("files", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  name: text("name").notNull(),
  mime: text("mime").notNull().default("application/octet-stream"),
  size: integer("size").notNull().default(0),
  /** image | pdf | text | code | audio | video | data | archive | other */
  kind: text("kind").notNull().default("other"),
  folder: text("folder").notNull().default("Inbox"),
  tags: jsonb("tags").$type<string[]>().notNull().default([]),
  summary: text("summary").notNull().default(""),
  /** Base64 payload (binary) or UTF-8 text for text formats. */
  data: text("data").notNull().default(""),
  starred: boolean("starred").notNull().default(false),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const focusSessions = pgTable("focus_sessions", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  label: text("label").notNull().default("Deep focus"),
  minutes: integer("minutes").notNull().default(25),
  ambient: text("ambient").notNull().default("rain"),
  status: text("status").notNull().default("active"),
  distractions: integer("distractions").notNull().default(0),
  startedAt: timestamp("started_at", { withTimezone: true }).notNull().defaultNow(),
  endedAt: timestamp("ended_at", { withTimezone: true }),
});

export const agentRuns = pgTable("agent_runs", {
  userId: integer("user_id").notNull().default(1),
  id: serial("id").primaryKey(),
  taskId: integer("task_id").references(() => tasks.id, { onDelete: "cascade" }),
  type: text("type").notNull().default("research"), // research | drafting | code | review
  status: text("status").notNull().default("running"), // running | completed | failed
  prompt: text("prompt").notNull().default(""),
  resultSummary: text("result_summary").notNull().default(""),
  outputDocId: integer("output_doc_id").references(() => documents.id, { onDelete: "set null" }),
  log: jsonb("log").$type<string[]>().notNull().default([]),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  completedAt: timestamp("completed_at", { withTimezone: true }),
});

export const iotDevices = pgTable("iot_devices", {
  userId: integer("user_id").notNull().default(1),
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  type: text("type").notNull(), // lighting | display | audio | climate
  location: text("location").notNull().default("Workspace"),
  state: jsonb("state").$type<Record<string, unknown>>().notNull().default({}),
  online: boolean("online").notNull().default(true),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const settings = pgTable("settings", {
  key: text("key").primaryKey(),
  value: text("value").notNull().default(""),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/**
 * Per-user key vault and preferences (key names shared with `settings`).
 * Resolution order everywhere: user row → system `settings` row → env var.
 */
export const userSettings = pgTable(
  "user_settings",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().default(1),
    key: text("key").notNull(),
    value: text("value").notNull().default(""),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("user_settings_user_key_idx").on(t.userId, t.key)],
);

/**
 * Semantic index over workspace content (documents, files, memories).
 * Embeddings are stored as jsonb float arrays; cosine similarity is computed
 * in-process (the corpus at this scale is tiny relative to a pgvector index).
 * Rows with `null` embeddings are still searchable lexically.
 */
export const documentChunks = pgTable(
  "document_chunks",
  {
    id: serial("id").primaryKey(),
    userId: integer("user_id").notNull().default(1),
    /** document | file | memory */
    resourceType: text("resource_type").notNull(),
    resourceId: integer("resource_id").notNull(),
    ordinal: integer("ordinal").notNull(),
    content: text("content").notNull(),
    embedding: jsonb("embedding").$type<number[] | null>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("document_chunks_source_idx").on(t.resourceType, t.resourceId)],
);

export type Project = typeof projects.$inferSelect;
export type Task = typeof tasks.$inferSelect;
export type Goal = typeof goals.$inferSelect;
export type Alarm = typeof alarms.$inferSelect;
export type Timer = typeof timers.$inferSelect;
export type CalendarEvent = typeof events.$inferSelect;
export type Document = typeof documents.$inferSelect;
export type Memory = typeof memories.$inferSelect;
export type Message = typeof messages.$inferSelect;
export type Notification = typeof notifications.$inferSelect;
export type FileRecord = typeof files.$inferSelect;
export type FocusSession = typeof focusSessions.$inferSelect;
export type AgentRun = typeof agentRuns.$inferSelect;
export type IotDevice = typeof iotDevices.$inferSelect;
export type User = typeof users.$inferSelect;
export type Workspace = typeof workspaces.$inferSelect;
export type Session = typeof sessions.$inferSelect;
export type DocumentChunk = typeof documentChunks.$inferSelect;
export type UserSetting = typeof userSettings.$inferSelect;
