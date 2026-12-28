"use client";
import { create } from "zustand";
import type { Stats } from "@/lib/stats";
import { getVoice, type SpeechHandle } from "@/lib/voice";

export type View = "dashboard" | "planner" | "calendar" | "tasks" | "alarms" | "files" | "documents";

export interface Project { id: number; name: string; description: string; status: string; category: string; color: string; stepsTotal: number; stepsDone: number; doneSummary: string; createdAt: string; updatedAt: string }
export interface Subtask { id: string; title: string; done: boolean }
export interface Task {
  id: number; code: string; title: string; notes: string; projectId: number | null;
  status: "unplanned" | "planned" | "scheduled" | "done"; priority: string; icon: string;
  dueAt: string | null; scheduledStart: string | null; scheduledEnd: string | null;
  reminder: boolean; pinned: boolean; archived: boolean; sortOrder: number;
  completedAt: string | null; createdAt: string; updatedAt: string;
  energy: "low" | "medium" | "high"; recurrence: string; dependsOn: number[]; subtasks: Subtask[]; estMinutes: number;
  assignedTo?: "user" | "unyx"; agentStatus?: "idle" | "running" | "completed" | "failed"; cognitiveLoad?: number;
}
export interface Goal { id: number; title: string; done: boolean; month: string; createdAt: string }
export interface Alarm { id: number; label: string; time: string; days: number[]; enabled: boolean; briefing: boolean; sound: string; lastFiredOn: string; createdAt: string }
export interface Timer { id: number; label: string; kind: string; durationSec: number; remainingSec: number; endsAt: string | null; status: string; announced: boolean; createdAt: string }
export interface CalEvent {
  id: number; title: string; notes: string; startAt: string; endAt: string; color: string;
  taskId: number | null; linkedDocId?: number | null; prepMinutes?: number; travelMinutes?: number; notified: boolean; createdAt: string;
}
export interface IotDevice { id: string; name: string; type: string; location: string; state: Record<string, unknown>; online: boolean; updatedAt: string }
export interface Doc { id: number; title: string; content: string; tags: string[]; kind: "note" | "database"; linkedIds: number[]; createdAt: string; updatedAt: string }
export interface FileMeta { id: number; name: string; mime: string; size: number; kind: string; folder: string; tags: string[]; summary: string; starred: boolean; createdAt: string; updatedAt: string }
export interface FocusSession { id: number; label: string; minutes: number; ambient: string; status: string; distractions: number; startedAt: string; endedAt: string | null }
export interface Notif { id: number; kind: string; title: string; body: string; dedupeKey: string; read: boolean; createdAt: string }
export interface ToolBadge { name: string; args: Record<string, unknown>; ok: boolean; summary: string }
export interface PlanStep { label: string; state: "pending" | "ok" | "failed"; summary: string }
export interface Msg { id: number; role: string; content: string; provider: string; model: string; toolCalls: ToolBadge[]; citations: { title: string; url: string }[]; createdAt: string; pending?: boolean; phase?: string; plan?: { title: string; steps: PlanStep[] } | null }
interface MemoryRow { id: number; content: string; kind: string; source: string; createdAt: string }
export interface CatalogEntry { id: string; provider: string; model: string; label: string; hint: string }
export interface Telemetry { cpuPct: number; memPct: number; memUsedGb: number; memTotalGb: number; cores: number; uptimeMin: number; platform: string; load1: number }
export interface Toast { id: number; title: string; body?: string; kind: "info" | "success" | "alarm" | "error" }

type ResourceName = "projects" | "tasks" | "goals" | "alarms" | "timers" | "events" | "documents" | "notifications" | "files" | "focusSessions";

export function clockPayload() {
  return { now: new Date().toISOString(), tz: Intl.DateTimeFormat().resolvedOptions().timeZone, offsetMin: new Date().getTimezoneOffset() };
}

export async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  if (init?.body !== undefined && !(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    let msg = `${res.status}`;
    try {
      const j = (await res.json()) as { error?: string; detail?: string };
      msg = j.error ?? j.detail ?? msg;
    } catch {
      /* ignore */
    }
    throw Object.assign(new Error(msg), { status: res.status });
  }
  return (await res.json()) as T;
}

export interface WorkspaceUser {
  id: number;
  email: string;
  name: string;
  workspaceId?: number;
  workspaceName?: string;
}

export interface ChatResult {
  reply: string;
  provider: string;
  model: string;
  intent: string;
  toolBadges: ToolBadge[];
  citations: { title: string; url: string }[];
  attempts: string[];
  latencyMs: number;
  assistantMessage: Msg;
  userMessage: Msg;
}

interface ZState {
  loaded: boolean;
  authChecked: boolean;
  user: WorkspaceUser | null;
  error: string | null;
  projects: Project[];
  tasks: Task[];
  goals: Goal[];
  alarms: Alarm[];
  timers: Timer[];
  events: CalEvent[];
  documents: Doc[];
  files: FileMeta[];
  focusSessions: FocusSession[];
  notifications: Notif[];
  messages: Msg[];
  stats: Stats | null;
  keyStatus: Record<string, boolean>;
  catalog: CatalogEntry[];
  voiceName: string;
  telemetry: Telemetry | null;
  iotDevices: IotDevice[];

  view: View;
  drawerOpen: boolean;
  settingsOpen: boolean;
  paletteOpen: boolean;
  /** Local UI lock: when false, privileged voice/spatial commands require the unlock dialog. */
  securityUnlocked: boolean;
  securityOpen: boolean;
  createOpen: boolean;
  createTab: string;
  notifOpen: boolean;
  watchOpen: boolean;
  focusOpen: boolean;
  spatialOpen: boolean;
  spatialMode: "orbit" | "mindmap" | "model";
  spatialFileId: number | null;
  focusAmbient: "rain" | "forest" | "ocean" | "off";
  focusMinutes: number;
  focusSessionId: number | null;
  suppressNotifications: boolean;
  theme: number;
  toasts: Toast[];
  plannerFilter: "unplanned" | "planned" | "all";
  selectedDate: string;
  /** Memories shown/managed in the Settings → Memory tab. */
  memories: MemoryRow[];

  model: string;
  thinking: boolean;
  streaming: boolean;
  speaking: boolean;
  listening: boolean;
  wakeWord: boolean;
  conversation: boolean;
  camera: boolean;
  transcript: string;
  lastProvider: string;
  lastLatency: number;
  autoSpeak: boolean;

  load: () => Promise<void>;
  refreshStats: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, name: string, password: string) => Promise<void>;
  logout: () => Promise<void>;
  setModel: (id: string) => void;
  refreshMemories: () => Promise<void>;
  create: <T>(resource: ResourceName, data: Record<string, unknown>) => Promise<T>;
  update: <T>(resource: ResourceName, id: number, data: Record<string, unknown>) => Promise<T>;
  remove: (resource: ResourceName, id: number) => Promise<void>;
  setView: (v: View) => void;
  set: (patch: Partial<ZState>) => void;
  toast: (title: string, body?: string, kind?: Toast["kind"]) => void;
  dismissToast: (id: number) => void;
  openCreate: (tab?: string) => void;
  markAllRead: () => Promise<void>;
  pushNotification: (n: Notif) => void;
  sendMessage: (text: string, opts?: { voice?: boolean; image?: string | null; regenerateOf?: number }) => Promise<ChatResult | null>;
  regenerateLast: () => Promise<ChatResult | null>;
  stopTurn: () => void;
  refreshFocus: () => Promise<void>;
  speakHook: ((text: string) => void) | null;
}

type StreamEvent =
  | { type: "user"; message: Msg }
  | { type: "meta"; provider: string; model: string; intent: string }
  | { type: "tool"; name: string; ok: boolean; summary: string; args: Record<string, unknown> }
  | { type: "status"; phase: "thinking" | "planning" | "executing" | "responding" | "done"; detail?: string }
  | { type: "plan"; title: string; steps: PlanStep[] }
  | { type: "delta"; text: string }
  | { type: "error"; message: string }
  | ({ type: "final" } & ChatResult);

let activeTurn: { ctrl: AbortController; speech: SpeechHandle | null } | null = null;

/** Aborts the in-flight generation and silences playback immediately. */
export function stopTurn() {
  const turn = activeTurn;
  activeTurn = null;
  if (turn) {
    try {
      turn.ctrl.abort();
    } catch {
      /* already aborted */
    }
    turn.speech?.cancel();
  }
  getVoice().stop();
  useZ.setState({ thinking: false, streaming: false });
}

let toastSeq = 1;
let temporaryMessageId = -Date.now();

export const useZ = create<ZState>((set, get) => ({
  loaded: false,
  authChecked: false,
  user: null,
  error: null,
  projects: [],
  tasks: [],
  goals: [],
  alarms: [],
  timers: [],
  events: [],
  documents: [],
  files: [],
  focusSessions: [],
  notifications: [],
  messages: [],
  stats: null,
  keyStatus: {},
  catalog: [],
  voiceName: "en-GB-RyanNeural",
  telemetry: null,
  iotDevices: [],

  view: "dashboard",
  drawerOpen: false,
  settingsOpen: false,
  paletteOpen: false,
  securityUnlocked: true,
  securityOpen: false,
  createOpen: false,
  createTab: "task",
  notifOpen: false,
  watchOpen: false,
  focusOpen: false,
  spatialOpen: false,
  spatialMode: "orbit",
  spatialFileId: null,
  focusAmbient: "rain",
  focusMinutes: 25,
  focusSessionId: null,
  suppressNotifications: false,
  theme: 0,
  toasts: [],
  plannerFilter: "unplanned",
  selectedDate: new Date().toISOString().slice(0, 10),
  memories: [],

  model: "auto",
  thinking: false,
  streaming: false,
  speaking: false,
  listening: false,
  wakeWord: false,
  conversation: false,
  camera: false,
  transcript: "",
  lastProvider: "",
  lastLatency: 0,
  autoSpeak: true,
  speakHook: null,

  set: (patch) => set(patch),
  setView: (view) => set({ view, notifOpen: false }),
  openCreate: (tab = "task") => set({ createOpen: true, createTab: tab }),

  toast: (title, body, kind = "info") => {
    const id = toastSeq++;
    set({ toasts: [...get().toasts, { id, title, body, kind }] });
    setTimeout(() => get().dismissToast(id), kind === "alarm" ? 12000 : 5000);
  },
  dismissToast: (id) => set({ toasts: get().toasts.filter((t) => t.id !== id) }),

  load: async () => {
    try {
      const data = await api<Partial<ZState> & { serverTime: string; user?: WorkspaceUser | null; model?: string; biometricEnrolled?: boolean }>("/api/bootstrap");
      const model = typeof data.model === "string" && data.model ? data.model : "auto";
      set({
        user: data.user ?? null,
        authChecked: true,
        model,
        projects: data.projects,
        tasks: data.tasks,
        goals: data.goals,
        alarms: data.alarms,
        timers: data.timers,
        events: data.events,
        documents: data.documents,
        files: data.files ?? [],
        iotDevices: data.iotDevices ?? [],
        notifications: data.notifications,
        messages: data.messages,
        stats: data.stats,
        keyStatus: data.keyStatus,
        catalog: data.catalog,
        loaded: true,
        error: null,
      });
      // Voice prefs: the signed-in user's per-account copy wins over the
      // localStorage cache. Adopt locally-cached prefs as a server default
      // only when the user has never saved any.
      try {
        const s = await api<{ prefs: { voiceName?: string; voicePrefs?: string } }>("/api/settings");
        const raw = s.prefs.voicePrefs ?? "";
        if (raw) {
          const parsed = JSON.parse(raw) as Partial<import("@/lib/voice").VoicePrefs>;
          getVoice().adoptServerPrefs(parsed);
          set({ voiceName: s.prefs.voiceName || get().voiceName });
        } else {
          void api("/api/settings", { method: "POST", body: JSON.stringify({ key: "UNYX_VOICE_PREFS", value: JSON.stringify(getVoice().prefs) }) }).catch(() => undefined);
        }
      } catch {
        /* keep the locally cached voice prefs */
      }
    } catch (e) {
      const status = (e as { status?: number }).status;
      if (status === 401 || status === 403) {
        set({ user: null, authChecked: true, loaded: true, error: null });
        return;
      }
      set({ error: e instanceof Error ? e.message : "Failed to load", loaded: true, authChecked: true });
    }
  },

  login: async (email, password) => {
    const r = await api<{ user: WorkspaceUser }>("/api/auth/login", { method: "POST", body: JSON.stringify({ email, password }) });
    set({ user: r.user, error: null });
    await get().load();
  },

  register: async (email, name, password) => {
    const r = await api<{ user: WorkspaceUser }>("/api/auth/register", { method: "POST", body: JSON.stringify({ email, name, password }) });
    set({ user: r.user, error: null });
    await get().load();
  },

  logout: async () => {
    stopTurn();
    try {
      await api("/api/auth/logout", { method: "POST" });
    } catch {
      /* session already gone */
    }
    stopTurn();
    set({
      user: null,
      loaded: false,
      error: null,
      projects: [],
      tasks: [],
      goals: [],
      alarms: [],
      timers: [],
      events: [],
      documents: [],
      files: [],
      focusSessions: [],
      notifications: [],
      messages: [],
      stats: null,
      iotDevices: [],
      memories: [],
      view: "dashboard",
      drawerOpen: false,
      settingsOpen: false,
      paletteOpen: false,
      createOpen: false,
      notifOpen: false,
    });
  },

  setModel: (id) => {
    if (id === get().model) return;
    set({ model: id });
    // Persist the selection per account; "auto" clears the override.
    void api("/api/settings", { method: "POST", body: JSON.stringify({ key: "UNYX_MODEL", value: id === "auto" ? "" : id }) }).catch(() => undefined);
  },

  refreshMemories: async () => {
    try {
      const rows = await api<MemoryRow[]>("/api/data/memories?limit=100");
      set({ memories: rows });
    } catch {
      /* keep the last known list */
    }
  },

  refreshStats: async () => {
    try {
      set({ stats: await api<Stats>("/api/stats") });
    } catch {
      /* ignore */
    }
  },

  create: async (resource, data) => {
    const row = await api<Record<string, unknown> & { id: number }>(`/api/data/${resource}`, { method: "POST", body: JSON.stringify(data) });
    const list = get()[resource] as unknown as { id: number }[];
    const asc = resource === "goals" || resource === "alarms" || resource === "events";
    set({ [resource]: asc ? [...list, row] : [row, ...list] } as Partial<ZState>);
    if (resource === "tasks" || resource === "projects" || resource === "goals") void get().refreshStats();
    return row as never;
  },
  update: async (resource, id, data) => {
    const list = get()[resource] as unknown as Record<string, unknown>[];
    const prev = list;
    set({ [resource]: list.map((r) => (r.id === id ? { ...r, ...data } : r)) } as Partial<ZState>);
    try {
      const row = await api<Record<string, unknown>>(`/api/data/${resource}/${id}`, { method: "PATCH", body: JSON.stringify(data) });
      const current = get()[resource] as unknown as Record<string, unknown>[];
      set({ [resource]: current.map((r) => (r.id === id ? row : r)) } as Partial<ZState>);
      if (resource === "tasks" || resource === "projects" || resource === "goals") void get().refreshStats();
      return row as never;
    } catch (e) {
      set({ [resource]: prev } as Partial<ZState>);
      throw e;
    }
  },
  remove: async (resource, id) => {
    await api(`/api/data/${resource}/${id}`, { method: "DELETE" });
    const list = get()[resource] as unknown as { id: number }[];
    set({ [resource]: list.filter((row) => row.id !== id) } as Partial<ZState>);
    if (resource === "tasks" || resource === "projects" || resource === "goals") void get().refreshStats();
  },

  markAllRead: async () => {
    const prev = get().notifications;
    set({ notifications: prev.map((n) => ({ ...n, read: true })) });
    try {
      await api("/api/notifications/read-all", { method: "POST" });
    } catch (e) {
      set({ notifications: prev });
      throw e;
    }
  },
  pushNotification: (n) => set({ notifications: [n, ...get().notifications].slice(0, 80) }),

  stopTurn: () => stopTurn(),

  refreshFocus: async () => {
    const rows = await api<FocusSession[]>("/api/data/focusSessions?limit=20").catch(() => []);
    set({ focusSessions: rows });
  },

  sendMessage: async (text, opts = {}) => {
    const trimmed = text.trim();
    if (!trimmed && !opts.image) return null;
    stopTurn();

    const regenerateOf = typeof opts.regenerateOf === "number" ? opts.regenerateOf : undefined;
    const speakReply = Boolean(opts.voice || get().autoSpeak);
    const userId = regenerateOf ?? --temporaryMessageId;
    const draftId = --temporaryMessageId;
    const now = new Date().toISOString();
    if (regenerateOf) {
      const idx = get().messages.findIndex((m) => m.id === regenerateOf);
      const msgs = [...get().messages];
      msgs.splice(idx + 1, 0, { id: draftId, role: "assistant", content: "", provider: "", model: "", toolCalls: [], citations: [], createdAt: now, pending: true, phase: "thinking" });
      set({ messages: msgs, thinking: true, streaming: true, drawerOpen: true });
    } else {
      const draft: Msg = { id: draftId, role: "assistant", content: "", provider: "", model: "", toolCalls: [], citations: [], createdAt: now, pending: true, phase: "thinking" };
      set({ messages: [...get().messages, { id: userId, role: "user", content: trimmed || "[camera frame]", provider: "", model: "", toolCalls: [], citations: [], createdAt: now }, draft], thinking: true, streaming: true, drawerOpen: true });
    }

    const patchDraft = (fn: (m: Msg) => Msg) => set({ messages: get().messages.map((m) => (m.id === draftId ? fn(m) : m)) });

    // Spoken turns reveal the transcript chunk-by-chunk exactly as each piece of
    // audio starts playing, so text and speech stay in lockstep. Typed turns
    // stream text immediately and speak alongside it.
    const voiceTurn = Boolean(opts.voice);
    let revealed = "";
    const speech = speakReply
      ? getVoice().beginSpeech({
          onChunk: voiceTurn
            ? (chunk) => {
                revealed = revealed ? `${revealed} ${chunk}` : chunk;
                patchDraft((m) => ({ ...m, content: revealed }));
              }
            : undefined,
        })
      : null;

    const ctrl = new AbortController();
    const turn = { ctrl, speech };
    activeTurn = turn;

    let full = "";
    let final: ChatResult | null = null;

    try {
      const res = await fetch("/api/chat/stream", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: trimmed, voice: Boolean(opts.voice), image: opts.image ?? null, model: get().model, clock: clockPayload(), ...(regenerateOf ? { regenerateOf } : {}) }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error(`Stream unavailable (${res.status})`);

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";

      for (;;) {
        const { done, value } = await reader.read();
        if (ctrl.signal.aborted) throw new Error("Interrupted");
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        let split: number;
        while ((split = buffer.indexOf("\n\n")) >= 0) {
          const frame = buffer.slice(0, split);
          buffer = buffer.slice(split + 2);
          const line = frame.split("\n").find((l) => l.startsWith("data: "));
          if (!line) continue;
          let evt: StreamEvent;
          try {
            evt = JSON.parse(line.slice(6)) as StreamEvent;
          } catch {
            continue;
          }
          if (evt.type === "delta") {
            if (get().thinking) set({ thinking: false });
            full += evt.text;
            speech?.push(evt.text);
            if (!voiceTurn) patchDraft((m) => ({ ...m, content: full, phase: undefined }));
          } else if (evt.type === "status") {
            if (evt.phase !== "done") patchDraft((m) => ({ ...m, phase: evt.phase }));
          } else if (evt.type === "plan") {
            patchDraft((m) => ({ ...m, plan: { title: evt.title, steps: evt.steps } }));
          } else if (evt.type === "tool") {
            patchDraft((m) => ({ ...m, toolCalls: [...m.toolCalls, { name: evt.name, args: evt.args, ok: evt.ok, summary: evt.summary }] }));
          } else if (evt.type === "meta") {
            set({ lastProvider: `${evt.provider} · ${evt.model}` });
          } else if (evt.type === "user") {
            set({ messages: get().messages.map((m) => (m.id === userId ? evt.message : m)) });
          } else if (evt.type === "final") {
            final = evt;
          } else if (evt.type === "error") {
            throw new Error(evt.message);
          }
        }
      }
    } catch (err) {
      const aborted = ctrl.signal.aborted;
      if (aborted) {
        speech?.cancel();
        patchDraft((m) => ({ ...m, content: full || revealed || m.content, pending: false }));
        if (activeTurn === turn) { set({ thinking: false, streaming: false }); activeTurn = null; }
        return null;
      }
      // Never replay a request: tools may already have run before transport failed.
      speech?.cancel();
      patchDraft((m) => ({
        ...m,
        content: full || `That request failed: ${err instanceof Error ? err.message : "unknown error"}.`,
        pending: false,
      }));
      set({ thinking: false, streaming: false });
      activeTurn = null;
      return null;
    }

    set({ thinking: false, streaming: false });
    if (speech) await speech.end();
    if (ctrl.signal.aborted || activeTurn !== turn) {
      patchDraft((m) => ({ ...m, pending: false }));
      return null;
    }
    activeTurn = null;

    const assistant = final?.assistantMessage;
    const content = full.trim() || assistant?.content || "";
    set({
      messages: get().messages.map((m) =>
        m.id === draftId
          ? {
              ...(assistant ?? m),
              content,
              pending: false,
              phase: undefined,
              plan: null,
              toolCalls: final?.toolBadges ?? m.toolCalls,
              citations: final?.citations ?? m.citations,
            }
          : m,
      ),
      lastProvider: final && final.provider !== "none" ? `${final.provider} · ${final.model}` : get().lastProvider,
      lastLatency: final?.latencyMs ?? get().lastLatency,
    });
    if (final?.toolBadges.length) void get().load();
    return final;
  },

  /** Replace the latest assistant reply with a fresh generation (server deletes only that reply). */
  regenerateLast: async () => {
    const msgs = get().messages;
    let i = msgs.length - 1;
    while (i >= 0 && msgs[i].role !== "user") i--;
    if (i < 0) return null;
    const userMsg = msgs[i];
    if (userMsg.id <= 0 || userMsg.pending) return null;
    return get().sendMessage(userMsg.content, { regenerateOf: userMsg.id, image: null });
  },
}));
