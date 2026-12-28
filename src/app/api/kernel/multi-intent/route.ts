import { NextRequest } from "next/server";
import { db } from "@/db";
import { and, gte, lte, eq, ne } from "drizzle-orm";
import { files, events, timers, focusSessions, tasks } from "@/db/schema";
import { createResource, updateResource } from "@/lib/resources";
import { executeSafeCommand, updateIoTDevice, KernelBus } from "@/lib/kernel";
import { getSessionUser, unauthorized } from "@/lib/auth";
import { asObject, badRequest, clientKey, readJson, readString, tooManyRequests } from "@/lib/http";
import { rateLimit } from "@/lib/rate-limit";
import { logError, newRequestId } from "@/lib/log";

export const dynamic = "force-dynamic";

export interface AtomicIntentExecution {
  clause: string;
  intentType:
    | "mount_schematics"
    | "project_3d"
    | "clear_afternoon_calendar"
    | "start_focus_timer"
    | "autoblock_day"
    | "complete_overdue"
    | "create_task"
    | "control_iot"
    | "exec_cli";
  summary: string;
  ok: boolean;
  durationMs: number;
}

export interface MultiIntentResponse {
  ok: boolean;
  rawCommand: string;
  parallelCount: number;
  totalDurationMs: number;
  executions: AtomicIntentExecution[];
  uiDirectives: {
    openSpatial?: boolean;
    spatialMode?: "orbit" | "mindmap" | "model";
    openFocus?: boolean;
    focusMinutes?: number;
    targetView?: "dashboard" | "planner" | "calendar" | "tasks" | "alarms" | "files" | "documents";
  };
  vocalConfirmation: string;
}

function splitCompoundCommand(raw: string): string[] {
  const cleaned = raw.replace(/^(?:hey\s+)?(?:unyx|zorvex)[,:\s]*/i, "").trim();
  const clauses = cleaned
    .split(/(?:,\s*and\s+|\s+and\s+then\s+|\s+then\s+|;\s*|,\s+(?=(?:pull|mount|load|project|open|launch|show|clear|wipe|cancel|start|begin|set|run|execute|create|add|complete|finish|dim|lock|unlock)\b)|\s+and\s+(?=(?:pull|mount|load|project|open|launch|show|clear|wipe|cancel|start|begin|set|run|execute|create|add|complete|finish|dim|lock|unlock)\b))/i)
    .map((c) => c.trim())
    .filter(Boolean);
  return clauses.length > 0 ? clauses : [cleaned];
}

export async function POST(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const startedAll = performance.now();
  const limit = rateLimit(clientKey(req, "kernel:multi-intent"), 20, 60 * 1000);
  if (!limit.ok) return tooManyRequests(limit.retryAfterSeconds);

  const parsed = await readJson(req);
  if (!parsed.ok) return parsed.response;
  const body = asObject(parsed.value);
  const rawCommand = readString(body, "command", { maxLength: 1200, minLength: 1 });
  if (!rawCommand) return badRequest("Command required (max 1200 characters)");

  const clauses = splitCompoundCommand(rawCommand);
  if (clauses.length > 8) return badRequest("Too many directives in one command (maximum 8)");
  if (clauses.some((clause) => clause.length > 400)) return badRequest("A directive is too long (maximum 400 characters)");
  const requestId = newRequestId();
  const uiDirectives: MultiIntentResponse["uiDirectives"] = {};

  const jobs = clauses.map(async (clause): Promise<AtomicIntentExecution> => {
    const t0 = performance.now();
    const lower = clause.toLowerCase();

    try {
      // 1. Pull / mount schematics or external drive files
      if (/\b(pull|mount|load|import)\b.*\b(schematic|drive|cad|mesh|file|external)\b/.test(lower)) {
        const mounted = await db.select({ id: files.id, name: files.name, kind: files.kind }).from(files).where(eq(files.userId, uid));
        const schematic = mounted.find((file) => file.kind === "3d" || /\.(stl|obj|gltf|glb|fbx|cad|step|iges)$/i.test(file.name));
        if (!schematic) throw new Error("No schematic is mounted. Upload the file through File Handler first.");

        return {
          clause,
          intentType: "mount_schematics",
          summary: `Prepared mounted schematic ${schematic.name}`,
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 2. Project into 3D Spatial Room
      if (/\b(project|3d|spatial|hologram|mind\s*map|model)\b/.test(lower)) {
        uiDirectives.openSpatial = true;
        uiDirectives.spatialMode = /\b(model|schematic|cad)\b/.test(lower) ? "model" : "mindmap";
        KernelBus.dispatch({
          type: "spatial:sync",
          node: "workspace",
          transform: { mode: uiDirectives.spatialMode, scale: 1.25 },
        });
        return {
          clause,
          intentType: "project_3d",
          summary: `Projected holographic lattice into 3D Spatial Room (${uiDirectives.spatialMode} mode)`,
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 3. Clear afternoon calendar
      if (/\b(clear|wipe|cancel|free)\b.*\b(afternoon|calendar|schedule|meetings)\b/.test(lower)) {
        const now = new Date();
        const noon = new Date(now);
        noon.setHours(12, 0, 0, 0);
        const endOfDay = new Date(now);
        endOfDay.setHours(23, 59, 59, 999);

        const afternoonEvents = await db
          .select()
          .from(events)
          .where(and(eq(events.userId, uid), gte(events.startAt, noon), lte(events.startAt, endOfDay)));

        for (const ev of afternoonEvents) {
          await db.delete(events).where(and(eq(events.id, ev.id), eq(events.userId, uid)));
        }

        return {
          clause,
          intentType: "clear_afternoon_calendar",
          summary: `Cleared ${afternoonEvents.length} afternoon block${afternoonEvents.length === 1 ? "" : "s"} (12:00 PM – 11:59 PM)`,
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 4. Start N-minute focus timer / focus protocol
      const timerMatch = lower.match(/(\d{1,3})\s*(?:-|\s)?(?:min|mins|minute|minutes)/);
      if (/\b(focus|timer|pomodoro|sprint|deep work)\b/.test(lower) || timerMatch) {
        const minutes = timerMatch ? Math.max(1, Math.min(240, Number(timerMatch[1]))) : 90;
        await createResource(uid, "timers", {
          label: `${minutes}m Executive Deep Focus`,
          kind: "pomodoro",
          durationSec: minutes * 60,
          status: "running",
        });
        await db.insert(focusSessions).values({
          userId: uid,
          label: `${minutes}m Executive Deep Focus`,
          minutes,
          ambient: "rain",
          status: "active",
        });
        await updateIoTDevice(uid, "iot-display-hud", { focusLock: true });
        uiDirectives.focusMinutes = minutes;

        return {
          clause,
          intentType: "start_focus_timer",
          summary: `Armed ${minutes}-minute focus timer & engaged HUD Focus Lock`,
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 5. Complete overdue tasks
      if (/\b(complete|close|finish)\b.*\boverdue\b/.test(lower)) {
        const now = new Date();
        const open = await db.select().from(tasks).where(and(eq(tasks.userId, uid), ne(tasks.status, "done")));
        const overdue = open.filter((t) => t.dueAt && new Date(t.dueAt) < now);
        for (const t of overdue) {
          await updateResource(uid, "tasks", t.id, { status: "done" });
        }
        return {
          clause,
          intentType: "complete_overdue",
          summary: `Closed ${overdue.length} overdue task${overdue.length === 1 ? "" : "s"}`,
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 6. Control IoT / lighting / environment
      if (/\b(dim|light|kelvin|audio|climate|lock)\b/.test(lower)) {
        await updateIoTDevice(uid, "iot-light-sanctuary", { brightness: 35, kelvin: 2700, circadianSync: true });
        return {
          clause,
          intentType: "control_iot",
          summary: "Calibrated Sanctuary lighting to 35% (2700K warm focus)",
          ok: true,
          durationMs: Math.max(1, Math.round(performance.now() - t0)),
        };
      }

      // 7. Safe CLI execution
      if (/^(?:run|exec|cli)\s+/i.test(clause)) {
        const cmd = clause.replace(/^(?:run|exec|cli)\s+/i, "");
        const res = await executeSafeCommand(cmd);
        return {
          clause,
          intentType: "exec_cli",
          summary: `CLI "${cmd}": ${res.stdout.trim().slice(0, 60) || `exit ${res.exitCode}`}`,
          ok: res.ok,
          durationMs: res.durationMs,
        };
      }

      // 8. Default: create rapid task from clause
      const title = clause.replace(/^(?:add|create|queue)\s+(?:a\s+)?(?:task\s+)?/i, "").trim();
      const created = await createResource(uid, "tasks", {
        title: title.charAt(0).toUpperCase() + title.slice(1),
        priority: "high",
        energy: "high",
        status: "planned",
      });

      return {
        clause,
        intentType: "create_task",
        summary: `Queued task ${created.code} "${created.title}"`,
        ok: true,
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
      };
    } catch (err: unknown) {
      logError("kernel.multi_intent_clause_failed", err, { requestId, clause: clause.slice(0, 120) });
      return {
        clause,
        intentType: "create_task",
        summary: "Could not complete directive; check server logs",
        ok: false,
        durationMs: Math.max(1, Math.round(performance.now() - t0)),
      };
    }
  });

  // Execute all intents concurrently in a single parallelized pipeline
  const executions = await Promise.all(jobs);
  const totalDurationMs = Math.max(1, Math.round(performance.now() - startedAll));

  // Compose crisp 1-sentence J.A.R.V.I.S. vocal confirmation (Anti-Verbosity Protocol)
  const completed = executions.filter((execution) => execution.ok).length;
  const vocalConfirmation = completed === executions.length
    ? `${completed} directive${completed === 1 ? "" : "s"} complete. Nicely efficient.`
    : `${completed} of ${executions.length} directives complete. ${executions.length - completed} need attention.`;

  const response: MultiIntentResponse = {
    ok: executions.every((e) => e.ok),
    rawCommand,
    parallelCount: executions.length,
    totalDurationMs,
    executions,
    uiDirectives,
    vocalConfirmation,
  };

  return Response.json(response);
}
