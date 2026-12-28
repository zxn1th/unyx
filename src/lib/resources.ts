import { db } from "@/db";
import { randomUUID } from "node:crypto";
import { sql, eq, and, inArray, desc, asc, type SQL } from "drizzle-orm";
import type { AnyPgColumn, AnyPgTable } from "drizzle-orm/pg-core";
import type { PgTable } from "drizzle-orm/pg-core";
import {
  projects,
  tasks,
  goals,
  alarms,
  timers,
  events,
  documents,
  memories,
  messages,
  notifications,
  files,
  focusSessions,
  agentRuns,
  documentChunks,
} from "@/db/schema";
import { ingestChunks } from "@/lib/rag";

type AnyRecord = Record<string, unknown>;

/** Invalid client input — mapped to HTTP 400 instead of a database 500. */
export class ValidationError extends Error {}

const BOOL_FIELDS = new Set([
  "reminder", "pinned", "archived", "done", "enabled", "briefing", "announced",
  "notified", "starred", "read", "online",
]);
const INT_FIELDS = new Set([
  "stepsTotal", "stepsDone", "estMinutes", "cognitiveLoad", "sortOrder",
  "durationSec", "remainingSec", "prepMinutes", "travelMinutes", "minutes",
  "distractions", "projectId", "taskId", "linkedDocId", "outputDocId", "size",
]);
const ARRAY_FIELDS = new Set(["days", "dependsOn", "subtasks", "tags", "linkedIds", "toolCalls", "citations"]);
const NON_NULL_INT_FIELDS = new Set([
  "stepsTotal", "stepsDone", "estMinutes", "cognitiveLoad", "sortOrder",
  "durationSec", "remainingSec", "prepMinutes", "travelMinutes", "minutes",
  "distractions", "size",
]);
const REQUIRED_TEXT: Record<string, string[]> = {
  projects: ["name"], tasks: ["title"], goals: ["title"], alarms: ["time"],
  timers: ["durationSec"], events: ["title"], documents: ["title"],
  memories: ["content"], messages: ["content", "role"], notifications: ["title"],
  focusSessions: ["minutes"], agentRuns: ["type"],
};

function validateField(resource: string, field: string, v: unknown): unknown {
  if (BOOL_FIELDS.has(field)) {
    if (typeof v !== "boolean") throw new ValidationError(`${field} must be a boolean`);
    return v;
  }
  if (INT_FIELDS.has(field)) {
    if (v === null && !NON_NULL_INT_FIELDS.has(field)) return v;
    if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
      throw new ValidationError(`${field} must be a non-negative integer`);
    }
    return v;
  }
  if (ARRAY_FIELDS.has(field)) {
    if (!Array.isArray(v) || v.length > 200) throw new ValidationError(`${field} must be an array`);
    if (field === "days" && !v.every((d) => Number.isInteger(d) && d >= 0 && d <= 6)) {
      throw new ValidationError("days must contain weekday numbers 0–6");
    }
    if (field === "dependsOn" && !v.every((id) => Number.isSafeInteger(id) && id > 0)) {
      throw new ValidationError("dependsOn must contain positive task ids");
    }
    if ((field === "tags" || field === "linkedIds") && !v.every((x) => typeof x === "string" || Number.isSafeInteger(x))) {
      throw new ValidationError(`${field} has an invalid entry`);
    }
    return v;
  }
  if (field === "dedupeKey" && typeof v === "string" && v.length > 200) {
    throw new ValidationError("dedupeKey is too long");
  }
  if (field === "time" && typeof v === "string" && !/^([01]\d|2[0-3]):[0-5]\d$/.test(v)) {
    throw new ValidationError("time must be HH:MM (24-hour)");
  }
  if (["title", "name", "content"].includes(field)) {
    if (typeof v !== "string" || v.length > 100_000) throw new ValidationError(`${field} must be text`);
    if (REQUIRED_TEXT[resource]?.includes(field) && !v.trim()) throw new ValidationError(`${field} is required`);
  }
  if (typeof v === "string" && v.length > 100_000) throw new ValidationError(`${field} is too long`);
  return v;
}

interface ResourceDef {
  table: PgTable;
  fields: string[];
  dateFields: string[];
  searchColumn?: string;
  orderBy: "asc" | "desc";
  beforeCreate?: (data: AnyRecord) => Promise<AnyRecord> | AnyRecord;
  beforeUpdate?: (data: AnyRecord, existing: AnyRecord) => Promise<AnyRecord> | AnyRecord;
  afterWrite?: (row: AnyRecord) => Promise<void>;
}

export const RESOURCES: Record<string, ResourceDef> = {
  projects: {
    table: projects,
    fields: ["name", "description", "status", "category", "color", "stepsTotal", "stepsDone", "doneSummary", "updatedAt"],
    dateFields: ["updatedAt"],
    searchColumn: "name",
    orderBy: "desc",
    beforeUpdate: (d) => ({ ...d, updatedAt: new Date() }),
    afterWrite: async (row) => {
      if (row.status === "completed") {
        await db.insert(memories).values({ userId: Number(row.userId), content: `Project '${row.name}' was completed.`, kind: "project", source: "projects" });
      }
    },
  },
  tasks: {
    table: tasks,
    fields: [
      "code", "title", "notes", "projectId", "status", "priority", "icon", "dueAt", "scheduledStart", "scheduledEnd",
      "reminder", "pinned", "archived", "sortOrder", "completedAt", "updatedAt",
      "energy", "recurrence", "dependsOn", "subtasks", "estMinutes",
      "assignedTo", "agentStatus", "cognitiveLoad",
    ],
    dateFields: ["dueAt", "scheduledStart", "scheduledEnd", "completedAt", "updatedAt"],
    searchColumn: "title",
    orderBy: "desc",
    beforeCreate: (d) => {
      const next: AnyRecord = {
        ...d,
        assignedTo: d.assignedTo === "unyx" ? "unyx" : "user",
        code: d.code || `UNX-${randomUUID().slice(0, 8).toUpperCase()}`,
      };
      if (next.status === "done" && !next.completedAt) next.completedAt = new Date();
      if (next.scheduledStart && next.status !== "done") next.status = "scheduled";
      return next;
    },
    beforeUpdate: (d, existing) => {
      const next: AnyRecord = { ...d, updatedAt: new Date() };
      const completing = d.status === "done" && existing.status !== "done";
      if (completing) next.completedAt = new Date();
      if (d.status && d.status !== "done") next.completedAt = null;
      if (d.scheduledStart && !d.status && existing.status !== "done") next.status = "scheduled";
      return next;
    },
  },
  goals: {
    table: goals,
    fields: ["title", "done", "month"],
    dateFields: [],
    searchColumn: "title",
    orderBy: "asc",
    beforeCreate: (d) => ({ ...d, month: d.month || new Date().toISOString().slice(0, 7) }),
  },
  alarms: {
    table: alarms,
    fields: ["label", "time", "days", "enabled", "briefing", "sound", "lastFiredOn"],
    dateFields: [],
    searchColumn: "label",
    orderBy: "asc",
  },
  timers: {
    table: timers,
    fields: ["label", "kind", "durationSec", "remainingSec", "endsAt", "status", "announced"],
    dateFields: ["endsAt"],
    orderBy: "desc",
    beforeCreate: (d) => {
      const duration = Number(d.durationSec ?? 0);
      const remaining = Number(d.remainingSec ?? duration);
      const status = (d.status as string) || "running";
      return {
        ...d,
        durationSec: duration,
        remainingSec: remaining,
        status,
        endsAt: status === "running" ? new Date(Date.now() + remaining * 1000) : null,
      };
    },
    beforeUpdate: (d, existing) => {
      const next: AnyRecord = { ...d };
      if (d.status === "paused" && existing.status === "running") {
        const endsAt = existing.endsAt ? new Date(existing.endsAt as string | Date).getTime() : Date.now();
        next.remainingSec = Math.max(0, Math.round((endsAt - Date.now()) / 1000));
        next.endsAt = null;
      }
      if (d.status === "running" && existing.status !== "running") {
        const remaining = Number(d.remainingSec ?? existing.remainingSec ?? existing.durationSec);
        next.endsAt = new Date(Date.now() + remaining * 1000);
        next.announced = false;
      }
      return next;
    },
  },
  events: {
    table: events,
    fields: ["title", "notes", "startAt", "endAt", "color", "taskId", "linkedDocId", "prepMinutes", "travelMinutes", "notified"],
    dateFields: ["startAt", "endAt"],
    searchColumn: "title",
    orderBy: "asc",
    beforeCreate: (d) => {
      const start = d.startAt ? new Date(d.startAt as string) : new Date();
      const end = d.endAt ? new Date(d.endAt as string) : new Date(start.getTime() + 60 * 60 * 1000);
      return { ...d, startAt: start, endAt: end, notified: false };
    },
    beforeUpdate: (d) => (d.startAt ? { ...d, notified: false } : d),
  },
  agentRuns: {
    table: agentRuns,
    fields: ["taskId", "type", "status", "prompt", "resultSummary", "outputDocId", "log", "completedAt"],
    dateFields: ["completedAt"],
    orderBy: "desc",
  },
  files: {
    table: files,
    fields: ["name", "mime", "size", "kind", "folder", "tags", "summary", "starred", "updatedAt"],
    dateFields: ["updatedAt"],
    searchColumn: "name",
    orderBy: "desc",
    beforeUpdate: (d) => ({ ...d, updatedAt: new Date() }),
  },
  focusSessions: {
    table: focusSessions,
    fields: ["label", "minutes", "ambient", "status", "distractions", "startedAt", "endedAt"],
    dateFields: ["startedAt", "endedAt"],
    orderBy: "desc",
  },
  documents: {
    table: documents,
    fields: ["title", "content", "tags", "kind", "linkedIds", "updatedAt"],
    dateFields: ["updatedAt"],
    searchColumn: "title",
    orderBy: "desc",
    beforeUpdate: (d) => ({ ...d, updatedAt: new Date() }),
    afterWrite: async (row) => {
      const uid = Number(row.userId);
      const docId = Number(row.id);
      const content = String(row.content ?? "").replace(/\s+/g, " ").trim();
      const title = String(row.title ?? "Untitled document");
      const source = `document:${docId}`;
      // Derived memory and semantic index are best-effort: a failure here must
      // never throw after the document row is already committed.
      try {
        await db.delete(memories).where(and(eq(memories.userId, uid), eq(memories.source, source)));
        if (content) {
          await db.insert(memories).values({ userId: uid, content: `Document '${title}': ${content.slice(0, 600)}`, kind: "document", source });
        }
        await ingestChunks(uid, "document", docId, content ? `# ${title}\n\n${content}` : "");
      } catch {
        /* lexical-only search remains available */
      }
    },
  },
  memories: {
    table: memories,
    fields: ["content", "kind", "source"],
    dateFields: [],
    searchColumn: "content",
    orderBy: "desc",
    afterWrite: async (row) => {
      const content = String(row.content ?? "").trim();
      if (!content) return;
      try {
        await ingestChunks(Number(row.userId), "memory", Number(row.id), content);
      } catch {
        /* best effort */
      }
    },
  },
  messages: {
    table: messages,
    fields: ["role", "content", "provider", "model", "toolCalls", "citations"],
    dateFields: [],
    orderBy: "asc",
  },
  notifications: {
    table: notifications,
    fields: ["kind", "title", "body", "dedupeKey", "read"],
    dateFields: [],
    searchColumn: "title",
    orderBy: "desc",
  },
};

export function coerce(def: ResourceDef, body: AnyRecord, resource = ""): AnyRecord {
  const out: AnyRecord = {};
  for (const f of def.fields) {
    if (!(f in body)) continue;
    const v = validateField(resource, f, body[f]);
    if (def.dateFields.includes(f)) {
      if (v === null || v === "" || v === undefined) {
        out[f] = null;
      } else {
        const date = v instanceof Date ? new Date(v) : new Date(v as string | number);
        if (!Number.isFinite(date.getTime())) throw new ValidationError(`${f} must be a valid date`);
        out[f] = date;
      }
    } else {
      out[f] = v;
    }
  }
  return out;
}

/** Verify that optional foreign keys point to rows owned by the same user. */
async function assertOwnedIds(
  userId: number,
  table: AnyPgTable,
  label: string,
  values: number[],
): Promise<void> {
  const distinct = [...new Set(values)];
  const cols = table as unknown as { id: AnyPgColumn; userId: AnyPgColumn };
  const found = await db.select({ id: cols.id }).from(table).where(
    and(inArray(cols.id, distinct), eq(cols.userId, userId)),
  );
  if (found.length !== distinct.length) throw new ValidationError(`${label} reference is not owned by this workspace`);
}

async function assertOwnedLinks(userId: number, resource: string, data: AnyRecord): Promise<void> {
  if (resource === "tasks") {
    if (data.projectId != null) await assertOwnedIds(userId, projects, "Project", [Number(data.projectId)]);
    if (Array.isArray(data.dependsOn) && data.dependsOn.length) await assertOwnedIds(userId, tasks, "Task", data.dependsOn as number[]);
  } else if (resource === "events") {
    if (data.taskId != null) await assertOwnedIds(userId, tasks, "Task", [Number(data.taskId)]);
    if (data.linkedDocId != null) await assertOwnedIds(userId, documents, "Document", [Number(data.linkedDocId)]);
  } else if (resource === "agentRuns") {
    if (data.taskId != null) await assertOwnedIds(userId, tasks, "Task", [Number(data.taskId)]);
    if (data.outputDocId != null) await assertOwnedIds(userId, documents, "Document", [Number(data.outputDocId)]);
  }
}

function idColumn(def: ResourceDef) {
  return (def.table as unknown as { id: Parameters<typeof eq>[0] }).id;
}

function ownerColumn(def: ResourceDef) {
  return (def.table as unknown as { userId: Parameters<typeof eq>[0] }).userId;
}

const OWNERED_NAMES = new Set(Object.keys(RESOURCES));

function ownerEq(name: string, userId: number) {
  const def = RESOURCES[name];
  if (!def || !OWNERED_NAMES.has(name)) return undefined;
  return eq(ownerColumn(def), userId);
}

export async function listResource(userId: number, name: string, q?: string | null, limit = 500): Promise<AnyRecord[]> {
  const def = RESOURCES[name];
  if (!def) throw new Error("Unknown resource");
  const id = idColumn(def);
  const order = def.orderBy === "asc" ? asc(id) : desc(id);
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(500, Math.floor(limit))) : 500;
  const query = q?.trim().slice(0, 160);
  const owner = ownerEq(name, userId);
  if (name === "files") {
    const columns = {
      id: files.id,
      userId: files.userId,
      name: files.name,
      mime: files.mime,
      size: files.size,
      kind: files.kind,
      folder: files.folder,
      tags: files.tags,
      summary: files.summary,
      starred: files.starred,
      createdAt: files.createdAt,
      updatedAt: files.updatedAt,
    };
    const nameFilter = query ? sql`${files.name} ILIKE ${"%" + query + "%"}` : undefined;
    const where = owner && nameFilter ? and(owner, nameFilter) : (owner ?? nameFilter);
    return db.select(columns).from(files).where(where).orderBy(desc(files.id)).limit(safeLimit) as unknown as Promise<AnyRecord[]>;
  }
  if (query && def.searchColumn) {
    const col = (def.table as unknown as Record<string, Parameters<typeof eq>[0]>)[def.searchColumn];
    return db
      .select()
      .from(def.table)
      .where(owner ? and(owner, sql`${col} ILIKE ${"%" + query + "%"}`) : sql`${col} ILIKE ${"%" + query + "%"}`)
      .orderBy(order)
      .limit(safeLimit) as unknown as Promise<AnyRecord[]>;
  }
  return db.select().from(def.table).where(owner).orderBy(order).limit(safeLimit) as unknown as Promise<AnyRecord[]>;
}

export async function getResource(userId: number, name: string, rowId: number): Promise<AnyRecord | null> {
  const def = RESOURCES[name];
  const owner = ownerEq(name, userId);
  if (!def || !Number.isSafeInteger(rowId) || rowId <= 0) return null;
  if (name === "files") {
    const rows = await db.select({
      id: files.id,
      userId: files.userId,
      name: files.name,
      mime: files.mime,
      size: files.size,
      kind: files.kind,
      folder: files.folder,
      tags: files.tags,
      summary: files.summary,
      starred: files.starred,
      createdAt: files.createdAt,
      updatedAt: files.updatedAt,
    }).from(files).where(owner ? and(owner, eq(files.id, rowId)) : eq(files.id, rowId)).limit(1);
    return (rows[0] as AnyRecord | undefined) ?? null;
  }
  const rows = (await db.select().from(def.table).where(owner ? and(owner, eq(idColumn(def), rowId)) : eq(idColumn(def), rowId)).limit(1)) as unknown as AnyRecord[];
  return rows[0] ?? null;
}

export async function createResource(userId: number, name: string, body: AnyRecord): Promise<AnyRecord> {
  const def = RESOURCES[name];
  if (!def) throw new Error("Unknown resource");
  if (name === "files") throw new Error("Upload files through the file upload endpoint");
  // Never trust a client-provided owner.
  const data: AnyRecord = { ...coerce(def, body, name), userId };
  for (const field of REQUIRED_TEXT[name] ?? []) {
    const v = data[field];
    if (v === undefined || v === null || (typeof v === "string" && !v.trim())) {
      throw new ValidationError(`${field} is required`);
    }
  }
  await assertOwnedLinks(userId, name, data);
  const withCreate = def.beforeCreate ? await def.beforeCreate(data) : data;
  const rows = (await db.insert(def.table).values(withCreate as never).returning()) as unknown as AnyRecord[];
  if (def.afterWrite) await def.afterWrite(rows[0]);
  return rows[0];
}

export async function updateResource(userId: number, name: string, rowId: number, body: AnyRecord): Promise<AnyRecord | null> {
  const def = RESOURCES[name];
  if (!def || !Number.isSafeInteger(rowId) || rowId <= 0) return null;
  const owner = ownerEq(name, userId);
  const scoped = (cond: SQL | undefined) => (owner ? and(owner, cond) : cond);
  if (name === "tasks") {
    return db.transaction(async (tx) => {
      const [existing] = await tx.select().from(tasks).where(scoped(eq(tasks.id, rowId))).limit(1).for("update");
      if (!existing) return null;
      let data = coerce(def, body, name);
      await assertOwnedLinks(userId, name, data);
      if (def.beforeUpdate) data = await def.beforeUpdate(data, existing as unknown as AnyRecord);
      if (Object.keys(data).length === 0) return existing as unknown as AnyRecord;

      const completing = data.status === "done" && existing.status !== "done";
      const recurrence = String(data.recurrence ?? existing.recurrence ?? "none");
      const updatedRows = await tx.update(tasks).set(data as never).where(scoped(eq(tasks.id, rowId))).returning();
      const updated = updatedRows[0];
      if (!updated) return null;

      if (completing && ["daily", "weekdays", "weekly", "monthly"].includes(recurrence)) {
        const sourceDueAt = data.dueAt instanceof Date ? data.dueAt : existing.dueAt;
        const nextDue = sourceDueAt ? new Date(sourceDueAt) : new Date();
        if (recurrence === "daily") nextDue.setDate(nextDue.getDate() + 1);
        else if (recurrence === "weekdays") {
          do nextDue.setDate(nextDue.getDate() + 1);
          while (nextDue.getDay() === 0 || nextDue.getDay() === 6);
        } else if (recurrence === "weekly") nextDue.setDate(nextDue.getDate() + 7);
        else {
          const day = nextDue.getDate();
          nextDue.setDate(1);
          nextDue.setMonth(nextDue.getMonth() + 1);
          nextDue.setDate(Math.min(day, new Date(nextDue.getFullYear(), nextDue.getMonth() + 1, 0).getDate()));
        }

        await tx.insert(tasks).values({
          userId,
          code: `UNX-${randomUUID().slice(0, 8).toUpperCase()}`,
          title: existing.title,
          notes: existing.notes,
          projectId: existing.projectId,
          status: "planned",
          assignedTo: "user",
          priority: existing.priority,
          icon: existing.icon,
          energy: existing.energy,
          recurrence,
          estMinutes: existing.estMinutes,
          dueAt: nextDue,
          reminder: existing.reminder,
        });
      }
      return updated as unknown as AnyRecord;
    });
  }
  const existing = await getResource(userId, name, rowId);
  if (!existing) return null;
  let data = coerce(def, body, name);
  await assertOwnedLinks(userId, name, data);
  if (def.beforeUpdate) data = await def.beforeUpdate(data, existing);
  if (Object.keys(data).length === 0) return existing;
  const rows = (await db
    .update(def.table)
    .set(data as never)
    .where(scoped(eq(idColumn(def), rowId)))
    .returning()) as unknown as AnyRecord[];
  if (def.afterWrite) await def.afterWrite(rows[0]);
  return rows[0] ?? null;
}

export async function deleteResource(userId: number, name: string, rowId: number): Promise<boolean> {
  const def = RESOURCES[name];
  const owner = ownerEq(name, userId);
  if (!def || !Number.isSafeInteger(rowId) || rowId <= 0) return false;
  // Index writers use singular resource types; remove both spellings so legacy
  // plural rows and current singular rows never survive their parent.
  const chunkTypes = name === "memories" ? ["memory", "memories"]
    : name === "documents" ? ["document", "documents"]
    : name === "files" ? ["file", "files"] : [];
  return db.transaction(async (tx) => {
    const rows = (await tx.delete(def.table).where(owner ? and(owner, eq(idColumn(def), rowId)) : eq(idColumn(def), rowId)).returning()) as unknown as AnyRecord[];
    if (rows.length && chunkTypes.length) {
      await tx.delete(documentChunks).where(
        and(eq(documentChunks.userId, userId), inArray(documentChunks.resourceType, chunkTypes), eq(documentChunks.resourceId, rowId)),
      );
    }
    return rows.length > 0;
  });
}
