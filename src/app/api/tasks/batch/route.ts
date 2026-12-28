import { NextRequest } from "next/server";
import { db } from "@/db";
import { inArray, and, eq } from "drizzle-orm";
import { tasks } from "@/db/schema";
import { updateResource } from "@/lib/resources";
import { asObject, badRequest, readJson, readString, serverError } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

type Action = "complete" | "reopen" | "archive" | "unarchive" | "delete" | "priority" | "energy" | "schedule-tomorrow" | "recurrence";

const ACTIONS = new Set<Action>([
  "complete", "reopen", "archive", "unarchive", "delete", "priority", "energy", "schedule-tomorrow", "recurrence",
]);

/** One-command batch operations from My Tasks. */
export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);

  if (!Array.isArray(body.ids) || body.ids.length === 0 || body.ids.length > 200 ||
      !body.ids.every((id): id is number => typeof id === "number" && Number.isSafeInteger(id) && id > 0)) {
    return badRequest("ids and action required", requestId);
  }
  const unique: number[] = [...new Set(body.ids)];
  const action = readString(body, "action", { maxLength: 30 });
  if (!ACTIONS.has(action as Action)) return badRequest("ids and action required", requestId);
  if (body.value !== undefined && typeof body.value !== "string") return badRequest("Invalid value", requestId);
  const value = readString(body, "value", { maxLength: 120 });

  try {
    if (action === "delete") {
      const deleted = await db.delete(tasks).where(and(eq(tasks.userId, uid), inArray(tasks.id, unique))).returning({ id: tasks.id });
      return Response.json({ ok: true, affected: deleted.length });
    }
    if (action === "schedule-tomorrow") {
      const at = new Date();
      at.setDate(at.getDate() + 1);
      at.setHours(10, 0, 0, 0);
      for (const id of unique) {
        await updateResource(uid, "tasks", id, {
          dueAt: at.toISOString(),
          scheduledStart: at.toISOString(),
          scheduledEnd: new Date(at.getTime() + 3_600_000).toISOString(),
          status: "scheduled",
        });
      }
      return Response.json({ ok: true, affected: unique.length });
    }
    const patch: Record<string, unknown> = {};
    if (action === "complete") patch.status = "done";
    if (action === "reopen") patch.status = "planned";
    if (action === "archive") patch.archived = true;
    if (action === "unarchive") patch.archived = false;
    if (action === "priority") patch.priority = value || "high";
    if (action === "energy") patch.energy = value || "high";
    if (action === "recurrence") patch.recurrence = value || "weekly";
    for (const id of unique) await updateResource(uid, "tasks", id, patch);
    return Response.json({ ok: true, affected: unique.length });
  } catch (err) {
    return serverError("tasks.batch", err, requestId);
  }
}
