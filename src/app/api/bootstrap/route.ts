import { db } from "@/db";
import { asc, desc, eq } from "drizzle-orm";
import { projects, tasks, goals, alarms, timers, events, documents, notifications, messages, files, iotDevices } from "@/db/schema";
import { ensureSeeded } from "@/db/seed";
import { computeStats } from "@/lib/stats";
import { getAllKeys } from "@/lib/context";
import { MODEL_CATALOG } from "@/lib/brain";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { ensureDefaultIoT } from "@/lib/kernel";
import { getModelPref } from "@/lib/prefs";

export const dynamic = "force-dynamic";

export async function GET() {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  await ensureSeeded();
  await ensureDefaultIoT(uid);
  const [p, t, g, a, tm, e, d, n, m, stats, keys, f, devices, model] = await Promise.all([
    db.select().from(projects).where(eq(projects.userId, uid)).orderBy(desc(projects.id)),
    db.select().from(tasks).where(eq(tasks.userId, uid)).orderBy(desc(tasks.id)),
    db.select().from(goals).where(eq(goals.userId, uid)).orderBy(asc(goals.id)),
    db.select().from(alarms).where(eq(alarms.userId, uid)).orderBy(asc(alarms.time)),
    db.select().from(timers).where(eq(timers.userId, uid)).orderBy(desc(timers.id)).limit(30),
    db.select().from(events).where(eq(events.userId, uid)).orderBy(asc(events.startAt)),
    db.select().from(documents).where(eq(documents.userId, uid)).orderBy(desc(documents.updatedAt)),
    db.select().from(notifications).where(eq(notifications.userId, uid)).orderBy(desc(notifications.id)).limit(50),
    db.select().from(messages).where(eq(messages.userId, uid)).orderBy(desc(messages.id)).limit(60),
    computeStats(uid),
    getAllKeys(uid),
    db.select({ id: files.id, name: files.name, mime: files.mime, size: files.size, kind: files.kind, folder: files.folder, tags: files.tags, summary: files.summary, starred: files.starred, createdAt: files.createdAt, updatedAt: files.updatedAt }).from(files).where(eq(files.userId, uid)).orderBy(desc(files.updatedAt)),
    db.select().from(iotDevices).where(eq(iotDevices.userId, uid)),
    getModelPref(uid),
  ]);
  const keyStatus = Object.fromEntries(Object.entries(keys).map(([k, v]) => [k, Boolean(v)]));
  return Response.json({
    user: session,
    files: f,
    iotDevices: devices,
    biometricEnrolled: Boolean(keys.VOICE_BIOMETRIC_PROFILE),
    projects: p,
    tasks: t,
    goals: g,
    alarms: a,
    timers: tm,
    events: e,
    documents: d,
    notifications: n,
    messages: m.reverse(),
    stats,
    keyStatus,
    catalog: MODEL_CATALOG,
    voiceName: keys.UNYX_VOICE || keys.ZORVEX_VOICE || "en-GB-RyanNeural",
    model,
    serverTime: new Date().toISOString(),
  });
}
