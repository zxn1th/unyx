import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { db } from "@/db";
import { eq, desc, and } from "drizzle-orm";
import { tasks, documents, memories, agentRuns, iotDevices, notifications } from "@/db/schema";
import { planCommand } from "@/lib/command-policy";
import { deepResearch } from "@/lib/search";
import { quickGenerate } from "@/lib/brain";
import { ingestChunks, ingestDocumentChunks } from "@/lib/rag";

const execFileAsync = promisify(execFile);

// ============================================================================
// 1. HARDWARE TELEMETRY & OS KERNEL BRIDGE
// ============================================================================

export interface KernelTelemetry {
  cpu: {
    model: string;
    cores: number;
    usagePct: number;
    loadAvg: [number, number, number];
  };
  memory: {
    totalGb: number;
    usedGb: number;
    freeGb: number;
    usagePct: number;
    processMb: number;
  };
  os: {
    platform: string;
    distro: string;
    arch: string;
    hostname: string;
    uptimeHours: number;
    nodeVersion: string;
  };
  network: {
    interfaces: string[];
  };
  kernelStatus: "optimal" | "elevated" | "critical";
  timestamp: string;
}

export function getKernelTelemetry(): KernelTelemetry {
  const cpus = os.cpus();
  const load = os.loadavg();
  const total = os.totalmem();
  const free = os.freemem();
  const used = total - free;
  const cpuPct = cpus.length ? Math.min(100, Math.round((load[0] / cpus.length) * 100)) : 0;
  const memPct = Math.round((used / total) * 100);

  const status: KernelTelemetry["kernelStatus"] =
    cpuPct > 85 || memPct > 90 ? "critical" : cpuPct > 65 || memPct > 75 ? "elevated" : "optimal";

  return {
    cpu: {
      model: cpus[0]?.model ?? "Architecture Core",
      cores: cpus.length,
      usagePct: cpuPct,
      loadAvg: [Number(load[0].toFixed(2)), Number(load[1].toFixed(2)), Number(load[2].toFixed(2))],
    },
    memory: {
      totalGb: Number((total / 1024 ** 3).toFixed(2)),
      usedGb: Number((used / 1024 ** 3).toFixed(2)),
      freeGb: Number((free / 1024 ** 3).toFixed(2)),
      usagePct: memPct,
      processMb: Math.round(process.memoryUsage().rss / 1024 ** 2),
    },
    os: {
      platform: os.platform(),
      distro: `${os.type()} ${os.release()}`,
      arch: os.arch(),
      hostname: os.hostname(),
      uptimeHours: Number((os.uptime() / 3600).toFixed(1)),
      nodeVersion: process.version,
    },
    network: {
      interfaces: Object.keys(os.networkInterfaces()),
    },
    kernelStatus: status,
    timestamp: new Date().toISOString(),
  };
}

// ============================================================================
// 2. SAFE OS COMMAND EXECUTION ENGINE
// ============================================================================

export interface CommandExecutionResult {
  command: string;
  stdout: string;
  stderr: string;
  exitCode: number;
  durationMs: number;
  ok: boolean;
}

export async function executeSafeCommand(cmd: string, timeoutMs = 8000): Promise<CommandExecutionResult> {
  const trimmed = cmd.trim();
  const start = performance.now();
  const policy = planCommand(trimmed);
  if (!policy.ok) {
    return {
      command: trimmed,
      stdout: "",
      stderr: `Security Policy Exception: ${policy.reason}`,
      exitCode: 1,
      durationMs: 0,
      ok: false,
    };
  }

  const boundedTimeout = Math.min(Math.max(100, Math.floor(timeoutMs) || 8000), 15000);
  try {
    const { stdout, stderr } = await execFileAsync(policy.plan.file, policy.plan.args, {
      timeout: boundedTimeout,
      maxBuffer: 256 * 1024,
      shell: false,
      windowsHide: true,
      env: {
        PATH: process.env.PATH ?? "",
        HOME: os.homedir(),
        LANG: process.env.LANG ?? "C.UTF-8",
        NODE_ENV: process.env.NODE_ENV ?? "production",
      },
      cwd: process.cwd(),
    });
    return {
      command: trimmed,
      stdout: stdout.slice(0, 16000),
      stderr: stderr.slice(0, 4000),
      exitCode: 0,
      durationMs: Math.round(performance.now() - start),
      ok: true,
    };
  } catch (err: unknown) {
    const error = err as { stdout?: string; stderr?: string; code?: number; message?: string };
    return {
      command: trimmed,
      stdout: (error.stdout ?? "").slice(0, 4000),
      stderr: (error.stderr || error.message || String(err)).slice(0, 4000),
      exitCode: typeof error.code === "number" ? error.code : 1,
      durationMs: Math.round(performance.now() - start),
      ok: false,
    };
  }
}

// ============================================================================
// 3. ZERO-LATENCY EVENT BUS (IN-MEMORY PUB/SUB + SSE DISPATCH)
// ============================================================================

export type KernelEvent =
  | { type: "task:update"; id: number; patch: Record<string, unknown> }
  | { type: "task:created"; id: number; title: string }
  | { type: "document:update"; id: number; title: string }
  | { type: "spatial:sync"; node: string; transform: Record<string, unknown> }
  | { type: "iot:state"; deviceId: string; state: Record<string, unknown> }
  | { type: "agent:progress"; taskId: number; step: string; status: string }
  | { type: "telemetry:tick"; data: KernelTelemetry };

type EventListener = (event: KernelEvent) => void;
const busListeners = new Set<EventListener>();

export const KernelBus = {
  subscribe(listener: EventListener): () => void {
    busListeners.add(listener);
    return () => busListeners.delete(listener);
  },
  dispatch(event: KernelEvent) {
    for (const listener of busListeners) {
      try {
        listener(event);
      } catch {
        // Listener dropped
      }
    }
  },
};

// ============================================================================
// 4. IOT & SMART ENVIRONMENT ORCHESTRATION
// ============================================================================

const DEFAULT_IOT_DEVICES = [
  {
    id: "iot-light-sanctuary",
    name: "Architectural Halo Lighting",
    type: "lighting",
    location: "Workspace",
    state: { brightness: 75, kelvin: 3200, circadianSync: true, focusColor: "#1f6f5c" },
    online: true,
  },
  {
    id: "iot-audio-spatial",
    name: "Spatial Node (Acoustic Array)",
    type: "audio",
    location: "Main Chamber",
    state: { volume: 60, preset: "warm_acoustic", spatial3D: true, activeProfile: "binaural" },
    online: true,
  },
  {
    id: "iot-display-hud",
    name: "Floating Holographic Surface",
    type: "display",
    location: "Floor Main",
    state: { focusLock: false, brightness: 90, refreshRate: 120, mode: "ambient_dashboard" },
    online: true,
  },
  {
    id: "iot-climate-sanctuary",
    name: "Aero-Comfort Environmental System",
    type: "climate",
    location: "Workspace",
    state: { targetTempC: 21.5, currentTempC: 21.8, airQualityAqi: 12, fanMode: "silent_flow" },
    online: true,
  },
];

export async function ensureDefaultIoT(userId: number): Promise<void> {
  const existing = await db.select().from(iotDevices).where(eq(iotDevices.userId, userId));
  if (existing.length === 0) {
    for (const dev of DEFAULT_IOT_DEVICES) {
      await db.insert(iotDevices).values({ ...dev, userId }).onConflictDoNothing();
    }
  }
}

export async function updateIoTDevice(userId: number, id: string, patchState: Record<string, unknown>) {
  await ensureDefaultIoT(userId);
  const owner = and(eq(iotDevices.id, id), eq(iotDevices.userId, userId));
  const [current] = await db.select().from(iotDevices).where(owner).limit(1);
  if (!current) return null;

  const nextState = { ...(current.state as Record<string, unknown>), ...patchState };
  const [updated] = await db
    .update(iotDevices)
    .set({ state: nextState, updatedAt: new Date() })
    .where(owner)
    .returning();

  KernelBus.dispatch({ type: "iot:state", deviceId: id, state: nextState });
  return updated;
}

// ============================================================================
// 5. AUTONOMOUS BACKGROUND AGENT RUNNER
// ============================================================================

const activeAgentRuns = new Set<number>();
const MAX_ACTIVE_AGENTS = 3;

export async function runAutonomousTaskAgent(taskId: number, expectedUserId?: number): Promise<{ ok: boolean; summary: string }> {
  if (activeAgentRuns.has(taskId)) return { ok: false, summary: "An agent is already running for this task" };
  if (activeAgentRuns.size >= MAX_ACTIVE_AGENTS) return { ok: false, summary: "Agent capacity reached; try again shortly" };
  activeAgentRuns.add(taskId);

  try {
    return await runAgentInternal(taskId, expectedUserId);
  } finally {
    activeAgentRuns.delete(taskId);
  }
}

async function runAgentInternal(taskId: number, expectedUserId?: number): Promise<{ ok: boolean; summary: string }> {
  const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId)).limit(1);
  if (!task) return { ok: false, summary: "Task not found" };
  if (expectedUserId !== undefined && task.userId !== expectedUserId) return { ok: false, summary: "Task not found" };
  // All writes belong to the task's owner (autonomous runs have no session).
  const userId = task.userId;

  // Mark task queued/running
  await db.update(tasks).set({ agentStatus: "running" }).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));

  const [agentRun] = await db
    .insert(agentRuns)
    .values({
      userId,
      taskId,
      type: task.title.toLowerCase().includes("research") ? "research" : "drafting",
      status: "running",
      prompt: `Autonomous execution for task: "${task.title}". Notes: ${task.notes}`,
      log: [`[${new Date().toISOString()}] Agent initiated execution for "${task.title}".`],
    })
    .returning();

  KernelBus.dispatch({ type: "agent:progress", taskId, step: "init", status: "running" });

  try {
    const isResearch = task.title.toLowerCase().includes("research") || task.title.toLowerCase().includes("study");
    let researchContext = "";

    if (isResearch) {
      const research = await deepResearch(task.userId, task.title, "technical");
      researchContext = research.answer || (research.results[0]?.snippet ?? "");
      await db
        .update(agentRuns)
        .set({
          log: [...agentRun.log, `[${new Date().toISOString()}] Deep research synthesis completed with ${research.results.length} sources.`],
        })
        .where(eq(agentRuns.id, agentRun.id));
    }

    const synthesisPrompt = `You are Unyx autonomous execution engine.
Complete this task for the user: "${task.title}".
Context/Notes: ${task.notes || "None"}
${researchContext ? `Live Research Evidence:\n${researchContext.slice(0, 3000)}` : ""}

Produce a comprehensive, production-ready markdown document detailing the completed work, key findings, architectural decisions, and next actionable steps.`;

    const generatedDocument = await quickGenerate(userId, synthesisPrompt, { timeoutMs: 30000, voice: false, maxTokens: 4000 });
    const usedAi = Boolean(generatedDocument);
    const documentContent = generatedDocument || `# ${task.title}\n\n*Template draft — no language model provider was available for this run.*\n\n## Summary\n\nTask requirements and strategic objectives await review.`;

    // Save as document
    const [doc] = await db
      .insert(documents)
      .values({
        userId,
        title: `[Autonomous Deliverable] ${task.title}`,
        content: documentContent,
        tags: ["autonomous", "agent-deliverable", "unyx"],
      })
      .returning();

    // Persist memory and keep the semantic index in sync.
    const [memory] = await db.insert(memories).values({
      userId,
      content: `Unyx autonomously executed task "${task.title}" and generated deliverable document "${doc.title}".`,
      kind: "summary",
      source: `agent_run:${agentRun.id}`,
    }).returning();
    await ingestDocumentChunks(userId, doc.id, doc.title, documentContent).catch(() => {});
    await ingestChunks(userId, "memory", memory.id, memory.content).catch(() => {});

    const summary = usedAi
      ? `Delivered AI-authored report into document #${doc.id}: "${doc.title}"`
      : `Saved template draft (no LLM provider available) into document #${doc.id}: "${doc.title}"`;

    // Mark task completed & agent run succeeded
    await db.update(tasks).set({
      agentStatus: "completed",
      status: "done",
      completedAt: new Date(),
    }).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));

    await db.update(agentRuns).set({
      status: "completed",
      resultSummary: summary,
      outputDocId: doc.id,
      completedAt: new Date(),
      log: [
        ...agentRun.log,
        `[${new Date().toISOString()}] Generated deliverable document #${doc.id}.`,
        `[${new Date().toISOString()}] Task marked complete.`,
      ],
    }).where(eq(agentRuns.id, agentRun.id));

    // Notify you
    await db.insert(notifications).values({
      userId,
      kind: "unyx",
      title: `Agent Completed: ${task.title}`,
      body: summary,
      dedupeKey: `agent-run-${agentRun.id}`,
    });

    KernelBus.dispatch({ type: "agent:progress", taskId, step: "complete", status: "completed" });
    KernelBus.dispatch({ type: "task:update", id: taskId, patch: { status: "done", agentStatus: "completed" } });

    return { ok: true, summary };
  } catch (err: unknown) {
    const errorMsg = err instanceof Error ? err.message : String(err);
    await db.update(tasks).set({ agentStatus: "failed" }).where(and(eq(tasks.id, taskId), eq(tasks.userId, userId)));
    await db.update(agentRuns).set({
      status: "failed",
      resultSummary: `Execution failed: ${errorMsg}`,
      completedAt: new Date(),
      log: [...agentRun.log, `[${new Date().toISOString()}] ERROR: ${errorMsg}`],
    }).where(eq(agentRuns.id, agentRun.id));

    KernelBus.dispatch({ type: "agent:progress", taskId, step: "failed", status: "failed" });
    return { ok: false, summary: errorMsg };
  }
}
