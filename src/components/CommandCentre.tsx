"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  Mic, Square, Sparkles, ArrowRight, Box, Timer, HardDrive, FileText,
  CalendarClock, ListChecks, Command, Wand2, AlarmClock, Loader2, CheckCircle2,
  Terminal, Cpu, Sliders, Zap, Play
} from "lucide-react";
import { useZ, api, type Task } from "@/lib/store";
import { Modal, cn, inputCls } from "@/components/ui";
import { getVoice } from "@/lib/voice";
import { unlockAudio, playChime } from "@/lib/audio";
import type { MultiIntentResponse } from "@/app/api/kernel/multi-intent/route";

export type CommandIntent =
  | { kind: "multi-intent"; clauses: string[]; text: string }
  | { kind: "module"; target: "dashboard" | "planner" | "calendar" | "tasks" | "alarms" | "documents" | "files" }
  | { kind: "spatial"; target: "spatial" | "focus" }
  | { kind: "focus"; minutes: number }
  | { kind: "autoblock" }
  | { kind: "plot"; text: string }
  | { kind: "batch-complete-overdue" }
  | { kind: "ask"; text: string };

function parseClauses(raw: string): string[] {
  const cleaned = raw.replace(/^(?:hey\s+)?(?:unyx|zorvex)[,:\s]*/i, "").trim();
  const clauses = cleaned
    .split(/(?:,\s*and\s+|\s+and\s+then\s+|\s+then\s+|;\s*|,\s+(?=(?:pull|mount|load|project|open|launch|show|clear|wipe|cancel|start|begin|set|run|execute|create|add|complete|finish|dim|lock|unlock)\b)|\s+and\s+(?=(?:pull|mount|load|project|open|launch|show|clear|wipe|cancel|start|begin|set|run|execute|create|add|complete|finish|dim|lock|unlock)\b))/i)
    .map((c) => c.trim())
    .filter(Boolean);
  return clauses;
}

/**
 * Deterministic voice/text command routing. Multi-intent utterances are split
 * and dispatched concurrently; single intents execute immediately; anything
 * unmatched falls through to Unyx's streaming brain.
 */
export function routeCommand(raw: string): CommandIntent {
  const text = raw.replace(/^(?:hey\s+)?(?:unyx|zorvex)[,:\s]*/i, "").trim();
  const lower = text.toLowerCase();

  if (/^(?:what|why|how|explain|describe|compare|research|search|find|tell me)\b/i.test(text)) return { kind: "ask", text };
  const clauses = parseClauses(text);
  if (clauses.length >= 2) {
    return { kind: "multi-intent", clauses, text };
  }

  if (/\b(auto[- ]?block|time[- ]?block|plan my day|schedule everything)\b/.test(lower)) return { kind: "autoblock" };
  if (/^(schedule|plot|add to (my )?calendar|block out)\b/.test(lower)) return { kind: "plot", text };

  const focusMatch = lower.match(/\b(?:focus|deep work|pomodoro)\b.*?(\d{1,3})\s*(?:min|mins|minutes)?/) ?? lower.match(/(\d{1,3})\s*-?\s*(?:min|mins|minute|minutes)\s+(?:of\s+)?(?:deep\s+)?(?:focus|deep work)/);
  if (focusMatch) return { kind: "focus", minutes: Math.max(1, Math.min(180, Number(focusMatch[1]))) };
  if (/^(focus|deep work|enter focus)/.test(lower)) return { kind: "focus", minutes: 25 };

  if (/^(?:(?:open|show|enter|launch|load)\s+(?:the\s+)?)?(?:3d(?: spatial)?|spatial|hologram|mind ?map|model(?:ling)?)(?:\s+room)?$/.test(lower)) return { kind: "spatial", target: "spatial" };
  if (/\b(study room|focus room|deep (work|focus)|sanctuary|immersive)\b/.test(lower)) return { kind: "spatial", target: "focus" };
  if (/\b(complete|finish|clear)\b.*\boverdue\b/.test(lower)) return { kind: "batch-complete-overdue" };


  const modules: [RegExp, Extract<CommandIntent, { kind: "module" }>["target"]][] = [
    [/dashboard|home/, "dashboard"],
    [/planner|todo/, "planner"],
    [/calendar|timeline/, "calendar"],
    [/task/, "tasks"],
    [/alarm|timer/, "alarms"],
    [/document|note|second brain/, "documents"],
    [/file|storage|upload/, "files"],
  ];
  if (/^\s*(open|go to|show|switch to|take me to)\b/.test(lower)) {
    for (const [re, target] of modules) if (re.test(lower)) return { kind: "module", target };
  }

  return { kind: "ask", text };
}

const MODULES = [
  { id: "dashboard", label: "Dashboard", icon: Command, spatial: false },
  { id: "planner", label: "Planner & Todo's", icon: CalendarClock, spatial: false },
  { id: "calendar", label: "Calendar", icon: CalendarClock, spatial: false },
  { id: "tasks", label: "My Tasks", icon: ListChecks, spatial: false },
  { id: "alarms", label: "Alarms & Timers", icon: AlarmClock, spatial: false },
  { id: "documents", label: "Documents Hub", icon: FileText, spatial: false },
  { id: "files", label: "File Handler", icon: HardDrive, spatial: false },
  { id: "spatial", label: "3D Spatial Room", icon: Box, spatial: true },
  { id: "focus", label: "Study Focus Room", icon: Timer, spatial: true },
] as const;

const MULTI_INTENT_PRESET =
  "Unyx, pull the schematics from my external drive, project them into the 3D room, clear my afternoon calendar, and start a 90-minute focus timer";

export function CommandCentre() {
  const state = useZ();
  const { paletteOpen, set, setView, tasks, sendMessage, toast, iotDevices } = state;
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<"command" | "kernel" | "modules" | "voice">("command");
  const [listening, setListening] = useState(false);
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<{ text: string; route: string; detail: string }[]>([]);
  const [vocalStreamText, setVocalStreamText] = useState("");
  const [cliInput, setCliInput] = useState("uname -a && uptime");
  const [cliOutput, setCliOutput] = useState<{ stdout: string; stderr: string; durationMs: number } | null>(null);
  const [cliRunning, setCliRunning] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const close = () => set({ paletteOpen: false });

  useEffect(() => {
    if (!paletteOpen) return;
    const t = setTimeout(() => inputRef.current?.focus(), 60);
    return () => clearTimeout(t);
  }, [paletteOpen]);

  const intent = useMemo(() => (q.trim() ? routeCommand(q) : null), [q]);
  const suggestion = useMemo(() => {
    if (!tasks.length) return "Speak or type a single directive or a multi-intent compound pipeline.";
    const overdue = tasks.filter((t: Task) => t.status !== "done" && t.dueAt && new Date(t.dueAt) < new Date());
    return overdue.length ? `${overdue.length} overdue · say “complete overdue”` : "Say “plan my day” or run the 4-stage parallel pipeline below";
  }, [tasks]);


  const execute = async (text: string) => {
    const route = routeCommand(text);
    setBusy(true);
    setVocalStreamText("");
    try {
      if (route.kind === "multi-intent") {
        const res = await api<MultiIntentResponse>("/api/kernel/multi-intent", {
          method: "POST",
          body: JSON.stringify({ command: route.text }),
        });

        await state.load();
        if (res.ok) playChime("success");

        // Stream text in lockstep with voice synthesis cadence
        unlockAudio();
        const speech = getVoice().beginSpeech({ onChunk: (chunk) => setVocalStreamText((text) => text ? `${text} ${chunk}` : chunk) });
        speech.push(res.vocalConfirmation);
        void speech.end();

        const newLogs = res.executions.map((ex) => ({
          text: ex.clause,
          route: ex.intentType,
          detail: `${ex.summary} (${ex.durationMs}ms)`,
        }));
        setLog((l) => [...newLogs, ...l].slice(0, 8));

        toast(
          `Parallel Pipeline (${res.parallelCount} Intents · ${res.totalDurationMs}ms)`,
          res.vocalConfirmation,
          res.ok ? "success" : "error"
        );

        {
          const directives = res.uiDirectives;
          set({
            ...(directives.focusMinutes ? { focusMinutes: directives.focusMinutes } : {}),
            ...(directives.openSpatial ? { spatialOpen: true, spatialMode: directives.spatialMode ?? "model" } : {}),
            ...(directives.openFocus ? { focusOpen: true } : {}),
            paletteOpen: false,
          });
          if (directives.targetView) setView(directives.targetView);
        }
        return;
      }

      if (route.kind === "module") {
        setView(route.target);
        setLog((l) => [{ text, route: "module", detail: `Opened ${route.target}` }, ...l].slice(0, 6));
        close();
        return;
      }
      if (route.kind === "spatial") {
        set({ [route.target === "focus" ? "focusOpen" : "spatialOpen"]: true, paletteOpen: false });
        setLog((l) => [{ text, route: "spatial", detail: `Opened ${route.target} room` }, ...l].slice(0, 6));
        return;
      }
      if (route.kind === "focus") {
        set({ focusOpen: true, focusMinutes: route.minutes, paletteOpen: false });
        setLog((l) => [{ text, route: "focus", detail: `Focus ${route.minutes} min` }, ...l].slice(0, 6));
        return;
      }
      if (route.kind === "autoblock") {
        const res = await api<{ count: number }>("/api/tasks/autoblock", { method: "POST", body: JSON.stringify({ now: new Date().toISOString(), offsetMin: new Date().getTimezoneOffset() }) });
        await state.load();
        toast("Time-blocked", `${res.count} task${res.count === 1 ? "" : "s"} placed into free slots.`, "success");
        setLog((l) => [{ text, route: "autoblock", detail: `${res.count} blocks created` }, ...l].slice(0, 6));
        close();
        return;
      }
      if (route.kind === "plot") {
        const res = await api<{ label: string; conflictNote?: string; resolution: string; conflicts: unknown[] }>("/api/ai/plot", {
          method: "POST",
          body: JSON.stringify({ text: text.replace(/^(schedule|plot|add to (my )?calendar|block out)\s+/i, ""), now: new Date().toISOString() }),
        });
        await state.load();
        toast("Event plotted", `${res.label} · ${res.resolution}`, "success");
        setView("calendar");
        setLog((l) => [{ text, route: "plot", detail: res.label }, ...l].slice(0, 6));
        close();
        return;
      }
      if (route.kind === "batch-complete-overdue") {
        const overdue = tasks.filter((t) => t.status !== "done" && t.dueAt && new Date(t.dueAt) < new Date()).map((t) => t.id);
        if (!overdue.length) {
          toast("Nothing overdue", "Suspiciously efficient.");
          close();
          return;
        }
        await api("/api/tasks/batch", { method: "POST", body: JSON.stringify({ ids: overdue, action: "complete" }) });
        await state.load();
        toast("Batch complete", `${overdue.length} overdue task${overdue.length === 1 ? "" : "s"} closed.`, "success");
        setLog((l) => [{ text, route: "batch", detail: `${overdue.length} completed` }, ...l].slice(0, 6));
        close();
        return;
      }
      setLog((l) => [{ text, route: "brain", detail: "Routed to Unyx" }, ...l].slice(0, 6));
      void sendMessage(text, { voice: true });
      close();
    } catch (e) {
      toast("Command failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setBusy(false);
    }
  };

  const runKernelCli = async () => {
    if (!cliInput.trim() || cliRunning) return;
    setCliRunning(true);
    try {
      const res = await api<{ stdout: string; stderr: string; durationMs: number }>("/api/kernel/exec", {
        method: "POST",
        body: JSON.stringify({ command: cliInput }),
      });
      setCliOutput(res);
    } catch (err: unknown) {
      setCliOutput({ stdout: "", stderr: err instanceof Error ? err.message : "Failed", durationMs: 0 });
    } finally {
      setCliRunning(false);
    }
  };

  const toggleIot = async (id: string, patch: Record<string, unknown>) => {
    try {
      await api("/api/kernel/iot", { method: "POST", body: JSON.stringify({ id, state: patch }) });
      await state.load();
      toast("Environment Synced", `Updated ${id} parameters.`);
    } catch (e) {
      toast("IoT Error", String(e), "error");
    }
  };

  const listen = () => {
    unlockAudio();
    const W = window as unknown as { SpeechRecognition?: new () => RecognitionLike; webkitSpeechRecognition?: new () => RecognitionLike };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) {
      toast("Voice unavailable", "Use the mic button in the Unyx drawer instead.", "error");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-GB";
    rec.interimResults = true;
    rec.continuous = false;
    let captured = "";
    setListening(true);
    rec.onresult = (e: { results: { length: number; [i: number]: RecognitionResultLike } }) => {
      let text = "";
      for (let i = 0; i < e.results.length; i++) text += ` ${e.results[i][0].transcript}`;
      captured = text.trim();
      setQ(captured);
    };
    rec.onerror = () => {
      setListening(false);
      toast("Voice unavailable", "Microphone permission was refused.", "error");
    };
    rec.onend = () => {
      setListening(false);
      if (captured.trim()) void execute(captured.trim());
    };
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const openModule = (id: string, spatial: boolean) => {
    if (spatial) {
      set({ [id === "focus" ? "focusOpen" : "spatialOpen"]: true, paletteOpen: false });
      return;
    }
    setView(id as Parameters<typeof setView>[0]);
    close();
  };

  const routing = intent
    ? intent.kind === "multi-intent"
      ? `Parallel Pipeline · ${intent.clauses.length} Intents`
      : intent.kind === "ask"
        ? "Unyx Brain"
        : intent.kind
    : "idle";

  return (
    <Modal open={paletteOpen} onClose={close} width="max-w-2xl">
      <div className="flex items-center gap-2 border-b border-zinc-100 pb-3">
        <Command size={16} className="text-zinc-400" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && q.trim()) void execute(q.trim());
          }}
          placeholder="Speak or type single or multi-intent compound commands…"
          className="flex-1 bg-transparent text-[14px] outline-none"
        />
        <button onClick={listen} className={cn("flex h-8 w-8 items-center justify-center rounded-full", listening ? "bg-emerald-500 text-white pulse-ring" : "bg-zinc-100 text-zinc-600 hover:bg-zinc-200")} title="Voice command">
          {listening ? <Square size={12} /> : <Mic size={13} />}
        </button>
      </div>

      <div className="mt-3 flex gap-1 rounded-full bg-zinc-100 p-1 text-[11.5px]">
        {([
          ["command", "Multi-Intent Router"],
          ["kernel", "OS Kernel & IoT"],
          ["modules", "Spatial & 2D Modules"],
          ["voice", "Voice Cadence"],
        ] as const).map(([id, label]) => (
          <button key={id} onClick={() => setTab(id)} className={cn("flex-1 rounded-full px-3 py-1.5 font-medium transition", tab === id ? "bg-[#18181B] text-white" : "text-zinc-600")}>
            {label}
          </button>
        ))}
      </div>

      <div className="scroll-thin mt-3 max-h-[54vh] overflow-y-auto">
        {tab === "command" && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04]">
              <div className="flex items-center gap-2 text-[11px] text-zinc-500">
                <Sparkles size={12} /> Routing Engine
                <span className="ml-auto rounded-full bg-white px-2.5 py-0.5 text-[10px] font-semibold text-zinc-800 ring-1 ring-black/[0.06]">{routing}</span>
              </div>

              {intent?.kind === "multi-intent" && (
                <div className="mt-2.5 space-y-1.5">
                  <div className="text-[11px] font-semibold text-emerald-700">
                    Concurrent Execution Pipeline ({intent.clauses.length} parallel actions):
                  </div>
                  <div className="grid grid-cols-1 gap-1 sm:grid-cols-2">
                    {intent.clauses.map((clause, idx) => (
                      <div key={idx} className="flex items-center gap-1.5 rounded-xl bg-white px-2.5 py-1.5 text-[11px] text-zinc-800 ring-1 ring-black/[0.05]">
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#18181B] text-[9px] font-bold text-white">
                          {idx + 1}
                        </span>
                        <span className="truncate">{clause}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {intent && intent.kind !== "multi-intent" && (
                <div className="mt-2 flex items-center gap-2 text-[12px] text-zinc-700">
                  <ArrowRight size={12} className="text-zinc-400" />
                  {intent.kind === "module" && `Open ${intent.target}`}
                  {intent.kind === "spatial" && `Open ${intent.target} room`}
                  {intent.kind === "focus" && `Start a ${intent.minutes}-minute deep focus session`}
                  {intent.kind === "autoblock" && "Auto-block open tasks into free slots"}
                  {intent.kind === "plot" && "Plot a calendar event from that sentence"}
                  {intent.kind === "batch-complete-overdue" && "Close every overdue task"}
                  {intent.kind === "ask" && "Dispatch to Unyx streaming brain with full tool suite"}
                </div>
              )}
              {!intent && <p className="mt-1 text-[11.5px] text-zinc-400">{suggestion}</p>}
            </div>

            {vocalStreamText && (
              <div className="rounded-2xl bg-[#18181B] p-3 text-[12px] text-zinc-100 shadow-md">
                <div className="flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-emerald-400">
                  <Zap size={11} /> Lockstep Vocal Confirmation
                </div>
                <p className="mt-1 leading-relaxed">“{vocalStreamText}”</p>
              </div>
            )}

            <button onClick={() => q.trim() && void execute(q.trim())} disabled={!q.trim() || busy} className="flex w-full items-center justify-center gap-2 rounded-full bg-[#18181B] py-2.5 text-[13px] font-medium text-white disabled:opacity-40">
              {busy ? <Loader2 size={14} className="animate-spin" /> : <Wand2 size={14} />} Execute Directive
            </button>

            {/* Flagship 4-Way Multi-Intent Preset */}
            <div className="rounded-2xl border border-dashed border-zinc-300 bg-white p-2.5">
              <div className="flex items-center justify-between text-[10.5px] font-semibold text-zinc-500">
                <span>MULTI-INTENT PARALLEL PIPELINE</span>
                <button
                  onClick={() => {
                    setQ(MULTI_INTENT_PRESET);
                    void execute(MULTI_INTENT_PRESET);
                  }}
                  className="rounded-full bg-[#18181B] px-2.5 py-0.5 text-[10px] font-medium text-white hover:bg-black"
                >
                  Run 4-Stage Pipeline →
                </button>
              </div>
              <button
                onClick={() => setQ(MULTI_INTENT_PRESET)}
                className="mt-1 text-left text-[11.5px] text-zinc-700 hover:text-black"
              >
                “{MULTI_INTENT_PRESET}”
              </button>
            </div>

            <div className="flex flex-wrap gap-1.5">
              {["open my planner", "focus 45 minutes", "plan my day", "schedule a deep work block tomorrow at 2pm", "complete overdue", "open file handler"].map((c) => (
                <button key={c} onClick={() => void execute(c)} className="rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] text-zinc-700 hover:bg-zinc-200">{c}</button>
              ))}
            </div>

            {log.length > 0 && (
              <div className="space-y-1 pt-1">
                {log.map((entry, i) => (
                  <div key={i} className="flex items-center gap-2 rounded-xl bg-white px-2.5 py-1.5 text-[11px] ring-1 ring-black/[0.04]">
                    <CheckCircle2 size={11} className="text-emerald-500 shrink-0" />
                    <span className="min-w-0 flex-1 truncate text-zinc-700">{entry.text}</span>
                    <span className="shrink-0 text-[10px] text-zinc-400">{entry.detail}</span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {tab === "kernel" && (
          <div className="space-y-3">
            {/* Safe OS CLI Bridge */}
            <div className="rounded-2xl bg-[#18181B] p-3.5 text-white">
              <div className="flex items-center justify-between text-[11.5px] text-zinc-400">
                <span className="flex items-center gap-1.5 font-semibold text-white">
                  <Terminal size={13} className="text-emerald-400" /> OS Kernel CLI Bridge
                </span>
                <span className="text-[10px]">Sandboxed R/W Execution</span>
              </div>
              <div className="mt-2 flex gap-2">
                <input
                  value={cliInput}
                  onChange={(e) => setCliInput(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void runKernelCli()}
                  className="flex-1 rounded-xl bg-white/10 px-3 py-1.5 font-mono text-[12px] text-white outline-none placeholder:text-zinc-500"
                  placeholder="uname -a, df -h, git status, ls -la…"
                />
                <button
                  onClick={() => void runKernelCli()}
                  disabled={cliRunning}
                  className="flex items-center gap-1 rounded-xl bg-emerald-500 px-3 py-1.5 text-[11.5px] font-semibold text-zinc-950 hover:bg-emerald-400 disabled:opacity-50"
                >
                  <Play size={11} /> Run
                </button>
              </div>
              {cliOutput && (
                <pre className="mt-2 max-h-32 overflow-auto rounded-xl bg-black/50 p-2.5 font-mono text-[11px] text-emerald-300">
                  {cliOutput.stdout || cliOutput.stderr || "Done."}
                </pre>
              )}
            </div>

            {/* Smart Environment & IoT Hooks */}
            <div className="rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04]">
              <div className="flex items-center gap-1.5 text-[12px] font-semibold text-zinc-800">
                <Sliders size={13} /> Smart Environment &amp; IoT Hooks
              </div>
              <div className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-2">
                {iotDevices.map((dev) => (
                  <div key={dev.id} className="flex items-center justify-between rounded-xl bg-white p-2.5 ring-1 ring-black/[0.05]">
                    <div className="min-w-0">
                      <div className="truncate text-[12px] font-medium text-zinc-900">{dev.name}</div>
                      <div className="text-[10px] text-zinc-500">{dev.location} · {dev.type}</div>
                    </div>
                    <button
                      onClick={() =>
                        void toggleIot(dev.id, {
                          active: !(dev.state?.active ?? true),
                          updatedAt: new Date().toISOString(),
                        })
                      }
                      className="rounded-full bg-[#18181B] px-2.5 py-1 text-[10px] font-medium text-white hover:bg-black"
                    >
                      Sync
                    </button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {tab === "modules" && (
          <div className="grid grid-cols-2 gap-2">
            {MODULES.map((m) => {
              return (
                <button key={m.id} onClick={() => openModule(m.id, m.spatial)} className="flex items-center gap-2.5 rounded-2xl bg-zinc-50 px-3 py-2.5 text-left text-[12.5px] font-medium ring-1 ring-black/[0.04] transition hover:bg-white hover:shadow-sm">
                  <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white text-zinc-700 ring-1 ring-black/[0.05]"><m.icon size={15} /></span>
                  <span className="min-w-0 flex-1 truncate">{m.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {tab === "voice" && (
          <div className="space-y-3">
            <div className="rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04]">
              <div className="text-[12.5px] font-semibold">Voice commands</div>
              <p className="mt-1 text-[11.5px] text-zinc-500">Wake word: “Hey Unyx”. Hold Space or Alt+Z anywhere to speak. Streaming audio with barge-in and text revealed during playback.</p>
              <div className="mt-2 flex gap-2">
                <button onClick={() => { getVoice().startWakeWord(); set({ wakeWord: true, paletteOpen: false }); toast("Wake word armed", 'Say "Hey Unyx".', "success"); }} className="rounded-full bg-zinc-100 px-3 py-1.5 text-[11.5px] font-medium text-zinc-700">
                  Arm wake word
                </button>
              </div>
            </div>
            <div className="rounded-2xl bg-zinc-50 p-3 text-[11px] text-zinc-500">
              <div className="font-semibold text-zinc-700">Multi-Intent &amp; Single-Intent Voice Examples</div>
              <ul className="mt-1 space-y-0.5">
                <li>“{MULTI_INTENT_PRESET}” → 4-way parallel pipeline</li>
                <li>“open the 3D spatial room” → spatial</li>
                <li>“start a 45 minute deep focus” → focus room</li>
                <li>“plan my day” → auto time-blocking</li>
                <li>“schedule a deep work block tomorrow at 2 PM” → calendar plot</li>
              </ul>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
}

interface RecognitionResultLike { 0: { transcript: string }; length: number }
interface RecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((e: { results: { length: number; [i: number]: RecognitionResultLike } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
}
