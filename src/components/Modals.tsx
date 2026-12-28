"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { KeyRound, Mic2, Info, CheckCircle2, XCircle, Loader2, Search, ArrowRight, Bell, AlarmClock, Timer, CalendarClock, Cpu, Sparkles, Trash2, Brain, Plus, LogOut } from "lucide-react";
import { useZ, api, type Task, type Doc, type Alarm, type Timer as TimerT } from "@/lib/store";
import { Modal, cn, inputCls, btnDark, btnLight, Toggle } from "@/components/ui";
import { getVoice, type VoicePrefs } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";
import { parseCapture, fmtDate, toLocalInput } from "@/lib/nlp";
import { formatAlarmTime, formatClock12, formatTime12, joinTime12, splitTime24, type Meridiem } from "@/lib/time";

// ------------------------------------------------------------------ Settings
interface KeyRow { name: string; set: boolean; masked: string; source: string }
const KEY_META: Record<string, { label: string; service: string; hint: string }> = {
  GEMINI_API_KEY: { label: "Google Gemini", service: "gemini", hint: "Vision + chat · free tier has quotas; billing depends on your account" },
  GROQ_API_KEY: { label: "Groq", service: "groq", hint: "Fast voice brain + Whisper STT (free plan has quotas)" },
  NVIDIA_API_KEY: { label: "NVIDIA NIM", service: "nvidia", hint: "Default brain · Nemotron 3.5 supports chat and tools · NVIDIA account quotas apply" },
  OPENROUTER_API_KEY: { label: "OpenRouter", service: "openrouter", hint: "Free Models Router · uses only free models in Auto; availability and quotas vary" },
  HF_TOKEN: { label: "Hugging Face", service: "huggingface", hint: "Token needs Make calls to Inference Providers permission. Select explicitly in chat; limited included credits, then paid usage." },
  CEREBRAS_API_KEY: { label: "Cerebras", service: "cerebras", hint: "Fast GPT OSS / Qwen · free trial quotas apply; use a free account to avoid charges." },
  SERPAPI_API_KEY: { label: "SerpApi", service: "serpapi", hint: "Primary Google search, news, weather" },
  TAVILY_API_KEY: { label: "Tavily", service: "tavily", hint: "Backup search + deep research extraction" },
  OLLAMA_BASE_URL: { label: "Ollama base URL", service: "ollama", hint: "100% offline fallback, e.g. http://localhost:11434" },
  SEARXNG_BASE_URL: { label: "SearXNG search URL", service: "searxng", hint: "Self-hosted search, no API credits. Enable JSON output on your instance." },
  OLLAMA_MODEL: { label: "Ollama model", service: "ollama", hint: "e.g. llama3.1, qwen2.5" },
};

export function SettingsModal() {
  const { settingsOpen, set, load, toast, memories, refreshMemories, user, logout } = useZ();
  const [tab, setTab] = useState<"keys" | "memory" | "voice" | "about">("keys");
  const [rows, setRows] = useState<KeyRow[]>([]);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [testing, setTesting] = useState<Record<string, { ok: boolean; detail: string } | "busy" | undefined>>({});
  const [prefs, setPrefs] = useState<VoicePrefs>(() => getVoice().prefs);
  const [memFilter, setMemFilter] = useState("");
  const [newMemory, setNewMemory] = useState("");
  const [newKind, setNewKind] = useState("fact");
  const [memoryBusy, setMemoryBusy] = useState(false);
  const close = useCallback(() => set({ settingsOpen: false }), [set]);

  useEffect(() => {
    if (!settingsOpen) return;
    api<{ keys: KeyRow[] }>("/api/settings").then((d) => setRows(d.keys)).catch(() => undefined);
    void refreshMemories();
    setPrefs(getVoice().prefs);
  }, [settingsOpen, refreshMemories]);

  const save = async (name: string) => {
    const value = drafts[name] ?? "";
    await api("/api/settings", { method: "POST", body: JSON.stringify({ key: name, value }) });
    const d = await api<{ keys: KeyRow[] }>("/api/settings");
    setRows(d.keys);
    setDrafts((x) => ({ ...x, [name]: "" }));
    toast("Vault updated", `${KEY_META[name]?.label ?? name} ${value ? "saved and hot-swapped" : "cleared"}.`, "success");
    void load();
  };
  const test = async (name: string) => {
    const service = KEY_META[name]?.service;
    setTesting((t) => ({ ...t, [name]: "busy" }));
    try {
      const r = await fetch("/api/settings/test", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ service, key: drafts[name] || undefined }) });
      const data = (await r.json()) as { ok: boolean; detail: string; latencyMs: number };
      setTesting((t) => ({ ...t, [name]: { ok: data.ok, detail: `${data.detail} (${data.latencyMs}ms)` } }));
    } catch (e) {
      setTesting((t) => ({ ...t, [name]: { ok: false, detail: e instanceof Error ? e.message : "failed" } }));
    }
  };
  const updatePrefs = (p: Partial<VoicePrefs>) => {
    getVoice().savePrefs(p);
    setPrefs(getVoice().prefs);
  };
  const addMemory = async () => {
    const content = newMemory.trim();
    if (!content) return;
    setMemoryBusy(true);
    try {
      await api("/api/data/memories", { method: "POST", body: JSON.stringify({ content, kind: newKind, source: "settings" }) });
      setNewMemory("");
      await refreshMemories();
      toast("Memory saved", "It is now recallable and semantically indexed.", "success");
    } catch (e) {
      toast("Save failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setMemoryBusy(false);
    }
  };
  const deleteMemory = async (id: number) => {
    try {
      await api(`/api/data/memories/${id}`, { method: "DELETE" });
      await refreshMemories();
    } catch (e) {
      toast("Delete failed", e instanceof Error ? e.message : "", "error");
    }
  };

  const visibleMemories = memories.filter((m) => {
    const needle = memFilter.trim().toLowerCase();
    return !needle || m.content.toLowerCase().includes(needle) || m.kind.toLowerCase().includes(needle);
  });

  return (
    <Modal open={settingsOpen} onClose={close} title="Settings" width="max-w-3xl">
      <div className="mb-4 flex gap-1 rounded-full bg-zinc-100 p-1 text-[12px]">
        {([["keys", "API Key Vault", KeyRound], ["memory", "Memory", Brain], ["voice", "Voice & Wake Word", Mic2], ["about", "Account & About", Info]] as const).map(([id, label, Icon]) => (
          <button key={id} onClick={() => setTab(id)} className={cn("flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-1.5 transition", tab === id ? "bg-[#18181B] text-white" : "text-zinc-600")}>
            <Icon size={13} /> {label}
          </button>
        ))}
      </div>
      {tab === "memory" && (
        <div className="space-y-3">
          <p className="text-[12px] text-zinc-500">Everything Unyx remembers about you, except snippets derived from documents. Documents and files keep their own semantic index and are removed with the resource.</p>
          <div className="flex gap-2">
            <input value={newMemory} onChange={(e) => setNewMemory(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void addMemory(); } }} placeholder='New memory, e.g. "I prefer terse answers"' className={inputCls} />
            <select value={newKind} onChange={(e) => setNewKind(e.target.value)} className={cn(inputCls, "w-32")}>
              {["fact", "preference", "summary"].map((k) => <option key={k} value={k}>{k}</option>)}
            </select>
            <button onClick={() => void addMemory()} disabled={memoryBusy || !newMemory.trim()} className={btnDark}>{memoryBusy ? <Loader2 size={13} className="animate-spin" /> : <Plus size={13} />} Add</button>
          </div>
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={memFilter} onChange={(e) => setMemFilter(e.target.value)} placeholder="Filter memories…" className={cn(inputCls, "pl-8")} />
          </div>
          <div className="scroll-thin max-h-[42vh] space-y-1.5 overflow-y-auto pr-1">
            {visibleMemories.map((m) => (
              <div key={m.id} className="group flex items-start gap-2.5 rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04]">
                <span className="mt-0.5 shrink-0 rounded-full bg-white px-2 py-0.5 text-[9.5px] uppercase tracking-wide text-zinc-500 ring-1 ring-black/[0.05]">{m.kind}</span>
                <p className="min-w-0 flex-1 text-[12.5px] leading-relaxed text-zinc-700">{m.content}</p>
                <button onClick={() => void deleteMemory(m.id)} className="rounded-full p-1.5 text-zinc-400 opacity-0 transition hover:bg-rose-50 hover:text-rose-500 group-hover:opacity-100" title="Forget this memory">
                  <Trash2 size={13} />
                </button>
              </div>
            ))}
            {visibleMemories.length === 0 && <div className="px-2 py-8 text-center text-[12.5px] text-zinc-400">{memFilter ? "No memories match that filter." : "No memories yet — Unyx learns facts, preferences and document summaries over time."}</div>}
          </div>
        </div>
      )}
      {tab === "keys" && (
        <div className="scroll-thin max-h-[60vh] space-y-3 overflow-y-auto pr-1">
          <p className="text-[12px] text-zinc-500">Keys are stored in the local vault (PostgreSQL) and take effect immediately — no restart required. Values from the server <code>.env</code> are used when the vault is empty.</p>
          {rows.map((r) => {
            const meta = KEY_META[r.name];
            const t = testing[r.name];
            return (
              <div key={r.name} className="rounded-2xl bg-zinc-50 p-3 ring-1 ring-black/[0.04]">
                <div className="flex items-center gap-2">
                  <span className={cn("h-2 w-2 rounded-full", r.set ? "bg-emerald-500" : "bg-zinc-300")} />
                  <span className="text-[13px] font-semibold">{meta?.label ?? r.name}</span>
                  <code className="text-[10.5px] text-zinc-400">{r.name}</code>
                  <span className="ml-auto text-[10.5px] text-zinc-400">{r.set ? `${r.masked} · ${r.source}` : "not set"}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-zinc-500">{meta?.hint}</div>
                <div className="mt-2 flex gap-2">
                  <input type={r.name.includes("URL") || r.name.includes("MODEL") ? "text" : "password"} value={drafts[r.name] ?? ""} onChange={(e) => setDrafts((d) => ({ ...d, [r.name]: e.target.value }))} placeholder={r.set ? "Paste a new value to replace…" : "Paste value…"} className={inputCls} />
                  <button onClick={() => void test(r.name)} className={btnLight}>{t === "busy" ? <Loader2 size={13} className="animate-spin" /> : "Test"}</button>
                  <button onClick={() => void save(r.name)} disabled={!drafts[r.name] && !r.set} className={btnDark}>{drafts[r.name] ? "Save" : r.set ? "Clear" : "Save"}</button>
                </div>
                {t && t !== "busy" && (
                  <div className={cn("mt-2 flex items-center gap-1.5 text-[11.5px]", t.ok ? "text-emerald-600" : "text-rose-600")}>
                    {t.ok ? <CheckCircle2 size={13} /> : <XCircle size={13} />} {t.detail}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
      {tab === "voice" && (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="text-[12px] text-zinc-600">
              Engine
              <select value={prefs.engine} onChange={(e) => updatePrefs({ engine: e.target.value as VoicePrefs["engine"] })} className={cn(inputCls, "mt-1")}>
                <option value="edge">Edge Neural (en-GB) — streamed per sentence</option>
                <option value="browser">Browser Web Speech (Google UK English Male / Daniel)</option>
              </select>
            </label>
            <label className="text-[12px] text-zinc-600">
              Neural voice
              <select value={prefs.voice} onChange={(e) => updatePrefs({ voice: e.target.value as VoicePrefs["voice"] })} className={cn(inputCls, "mt-1")}>
                <option value="en-GB-RyanNeural">en-GB-RyanNeural (default J.A.R.V.I.S. cadence)</option>
                <option value="en-GB-ThomasNeural">en-GB-ThomasNeural</option>
              </select>
            </label>
          </div>
          <label className="block text-[12px] text-zinc-600">
            Recognition language
            <select value={prefs.language} onChange={(e) => updatePrefs({ language: e.target.value })} className={inputCls}>
              <option value="en-IN">English (India)</option><option value="en-GB">English (UK)</option><option value="en-US">English (US)</option><option value="hi-IN">Hindi (India)</option>
            </select>
          </label>
          <label className="block text-[12px] text-zinc-600">
            Pause before sending · {prefs.turnEndMs} ms
            <input type="range" min={300} max={1500} step={50} value={prefs.turnEndMs} onChange={(e) => updatePrefs({ turnEndMs: Number(e.target.value) })} className="w-full accent-black" />
          </label>
          <label className="block text-[12px] text-zinc-600">
            Rate · {Math.round((prefs.rate - 1) * 100) >= 0 ? "+" : ""}{Math.round((prefs.rate - 1) * 100)}%
            <input type="range" min={0.8} max={1.3} step={0.02} value={prefs.rate} onChange={(e) => updatePrefs({ rate: Number(e.target.value) })} className="mt-1 w-full accent-black" />
          </label>
          <div className="flex items-center justify-between rounded-2xl bg-zinc-50 p-3 text-[12.5px]">
            <div>
              <div className="font-medium">Barge-in (interrupt while speaking)</div>
              <div className="text-[11px] text-zinc-500">Recognised speech interrupts replies; headphones reduce speaker echo.</div>
            </div>
            <Toggle checked={prefs.bargeIn} onChange={(v) => updatePrefs({ bargeIn: v })} />
          </div>
          <div className="flex gap-2">
            <button onClick={() => { unlockAudio(); void getVoice().speak("Voice check complete. Crisp, British, and only mildly judgemental."); }} className={btnDark}>Test voice</button>
            <button onClick={() => { unlockAudio(); const v = getVoice(); if (v.isWakeActive()) { v.stopWakeWord(); } else { v.startWakeWord(); } }} className={btnLight}>Toggle wake word</button>
          </div>
          <p className="text-[11px] text-zinc-500">Start voice conversation in chat to speak naturally without a wake word. Browser recognition may send audio to its speech service. Wake words: &quot;Hey Unyx&quot; / &quot;Unyx&quot;. Push-to-talk: hold <kbd className="rounded bg-zinc-100 px-1">Space</kbd> or <kbd className="rounded bg-zinc-100 px-1">Alt+Z</kbd>. STT uses Groq Whisper (whisper-large-v3-turbo) when a Groq key is present, otherwise the browser recogniser.</p>
        </div>
      )}
      {tab === "about" && (
        <div className="space-y-3 text-[13px] text-zinc-700">
          <p><strong>Unyx</strong> is a personal workspace for planning, notes, research, voice assistance, and connected tools. Its Brain Router supports NVIDIA, OpenRouter, Groq, Cerebras, Gemini, Hugging Face, and local Ollama. Provider quotas and billing depend on your account. Workspace data is stored in PostgreSQL. Existing reminders and system monitoring run locally while the app is open.</p>
          <ul className="grid grid-cols-1 gap-1.5 text-[12px] md:grid-cols-2">
            <li><kbd className="rounded bg-zinc-100 px-1.5">⌘/Ctrl + K</kbd> Command palette</li>
            <li><kbd className="rounded bg-zinc-100 px-1.5">Space</kbd> (hold) Push-to-talk</li>
            <li><kbd className="rounded bg-zinc-100 px-1.5">Alt + Z</kbd> (hold) Push-to-talk</li>
            <li><kbd className="rounded bg-zinc-100 px-1.5">Esc</kbd> Close dialogs</li>
            <li>Double-click calendar slot → new event</li>
            <li>Drag todos between groups / onto calendar</li>
          </ul>
        </div>
      )}
    </Modal>
  );
}

// ------------------------------------------------------------------ Create
const TABS = ["task", "project", "event", "alarm", "timer", "document", "goal"] as const;

/** 12-hour alarm picker; stores the 24-hour equivalent the scheduler expects. */
function AlarmFields({ f, setF }: { f: Record<string, string>; setF: React.Dispatch<React.SetStateAction<Record<string, string>>> }) {
  const base = splitTime24(f.time || "07:00");
  const hour12 = Number(f.hour12 ?? base.hour);
  const minute = Number(f.minute ?? base.minute);
  const meridiem = (f.meridiem as Meridiem) ?? base.meridiem;
  const update = (patch: Partial<Record<"hour12" | "minute" | "meridiem", string | number>>) => {
    const next = { hour12: String(hour12), minute: String(minute), meridiem, ...Object.fromEntries(Object.entries(patch).map(([k, val]) => [k, String(val)])) };
    setF((prev) => ({ ...prev, ...next, time: joinTime12(Number(next.hour12), Number(next.minute), next.meridiem as Meridiem) }));
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 p-2 ring-1 ring-black/[0.05]">
        <select aria-label="Hour" value={hour12} onChange={(e) => update({ hour12: e.target.value })} className={cn(inputCls, "w-20 text-lg font-semibold tabular-nums")}>
          {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => <option key={h} value={h}>{h}</option>)}
        </select>
        <span className="text-lg font-semibold text-zinc-400">:</span>
        <select aria-label="Minute" value={minute} onChange={(e) => update({ minute: e.target.value })} className={cn(inputCls, "w-24 text-lg font-semibold tabular-nums")}>
          {Array.from({ length: 60 }, (_, i) => i).map((m) => <option key={m} value={m}>{String(m).padStart(2, "0")}</option>)}
        </select>
        <div className="flex overflow-hidden rounded-xl ring-1 ring-black/[0.08]">
          {(["AM", "PM"] as Meridiem[]).map((m) => (
            <button key={m} type="button" onClick={() => update({ meridiem: m })} className={cn("px-3 py-2 text-[12px] font-semibold", meridiem === m ? "bg-[#18181B] text-white" : "bg-white text-zinc-500")}>{m}</button>
          ))}
        </div>
        <span className="ml-auto pr-1 text-[11px] text-zinc-500">{formatAlarmTime(joinTime12(hour12, minute, meridiem))}</span>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <input value={f.label ?? ""} onChange={(e) => setF((prev) => ({ ...prev, label: e.target.value }))} placeholder="Label" className={inputCls} />
        <select value={f.repeat ?? "once"} onChange={(e) => setF((prev) => ({ ...prev, repeat: e.target.value }))} className={inputCls}><option value="once">Once</option><option value="weekdays">Weekdays</option><option value="daily">Every day</option></select>
      </div>
      <label className="flex items-center gap-2 text-[12.5px]"><Toggle small checked={f.briefing === "1"} onChange={(x) => setF((prev) => ({ ...prev, briefing: x ? "1" : "0" }))} /> Wake-up briefing</label>
    </div>
  );
}
export function CreateModal() {
  const { createOpen, createTab, set, create, projects, toast, setView } = useZ();
  const [tab, setTab] = useState<(typeof TABS)[number]>("task");
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [defaultStart] = useState(() => new Date(Math.ceil(Date.now() / 3600000) * 3600000));
  const [previousOpen, setPreviousOpen] = useState(createOpen);
  const [previousTab, setPreviousTab] = useState(createTab);
  if (previousOpen !== createOpen || previousTab !== createTab) {
    setPreviousOpen(createOpen);
    setPreviousTab(createTab);
    if (createOpen) {
      setTab((TABS.find((t) => t === createTab) ?? "task") as (typeof TABS)[number]);
      setF({});
    }
  }
  const close = useCallback(() => set({ createOpen: false }), [set]);
  const v = (k: string) => f[k] ?? "";
  const on = (k: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));
  const parsed = tab === "task" && v("title") ? parseCapture(v("title")) : null;

  const submit = async () => {
    setBusy(true);
    try {
      if (tab === "task") {
        const p = parseCapture(v("title"));
        const due = v("dueAt") ? new Date(v("dueAt")).toISOString() : p.dueAt;
        await create("tasks", { title: p.title, dueAt: due, priority: v("priority") || p.priority, status: due ? "planned" : "unplanned", projectId: v("projectId") ? Number(v("projectId")) : null, notes: v("notes"), reminder: v("reminder") === "1" || p.reminder, icon: v("icon") || "check" });
      } else if (tab === "project") {
        await create("projects", { name: v("name"), category: v("category") || "Project", description: v("description"), stepsTotal: Number(v("stepsTotal") || 4), status: "in_progress" });
      } else if (tab === "event") {
        const start = new Date(v("startAt") || Date.now());
        await create("events", { title: v("title"), startAt: start.toISOString(), endAt: v("endAt") ? new Date(v("endAt")).toISOString() : new Date(start.getTime() + 3600000).toISOString(), notes: v("notes") });
      } else if (tab === "alarm") {
        await create("alarms", { time: v("time") || "07:00", label: v("label") || "Alarm", days: v("repeat") === "weekdays" ? [1, 2, 3, 4, 5] : v("repeat") === "daily" ? [0, 1, 2, 3, 4, 5, 6] : [], briefing: v("briefing") === "1", enabled: true });
        setView("alarms");
      } else if (tab === "timer") {
        await create("timers", { label: v("label") || "Timer", kind: v("kind") || "timer", durationSec: Math.round(Number(v("minutes") || 10) * 60), status: "running" });
        setView("alarms");
      } else if (tab === "document") {
        await create("documents", { title: v("title") || "Untitled", content: v("content") || `# ${v("title") || "Untitled"}\n\n`, tags: v("tags").split(",").map((t) => t.trim()).filter(Boolean) });
        setView("documents");
      } else if (tab === "goal") {
        await create("goals", { title: v("title") });
      }
      toast(`${tab[0].toUpperCase()}${tab.slice(1)} created`, undefined, "success");
      close();
    } catch (e) {
      toast("Create failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setBusy(false);
    }
  };
  const valid = tab === "task" || tab === "event" || tab === "document" || tab === "goal" ? Boolean(v("title").trim()) : tab === "project" ? Boolean(v("name").trim()) : true;

  return (
    <Modal open={createOpen} onClose={close} title="Create" width="max-w-xl">
      <div className="mb-4 flex flex-wrap gap-1 rounded-2xl bg-zinc-100 p-1 text-[12px]">
        {TABS.map((t) => (
          <button key={t} onClick={() => setTab(t)} className={cn("rounded-xl px-3 py-1.5 capitalize transition", tab === t ? "bg-[#18181B] text-white" : "text-zinc-600")}>{t}</button>
        ))}
      </div>
      <form onSubmit={(e) => { e.preventDefault(); if (valid && !busy) void submit(); }} className="space-y-3">
        {tab === "task" && (
          <>
            <input autoFocus value={v("title")} onChange={on("title")} placeholder='e.g. "Call Susan tomorrow 3pm !high #marathon"' className={inputCls} />
            {parsed && (parsed.dueAt || parsed.priority !== "medium") && <div className="text-[11px] text-zinc-500">Parsed → {parsed.title}{parsed.dueAt ? ` · ${fmtDate(parsed.dueAt, { time: true })}` : ""} · {parsed.priority}</div>}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <input type="datetime-local" value={v("dueAt")} onChange={on("dueAt")} className={inputCls} />
                {v("dueAt") && <div className="mt-1 pl-1 text-[10.5px] text-zinc-500">Due {fmtDate(new Date(v("dueAt")).toISOString())} at {formatClock12(new Date(v("dueAt")), false)}</div>}
              </div>
              <select value={v("priority")} onChange={on("priority")} className={inputCls}><option value="">Priority (auto)</option>{["low", "medium", "high", "urgent"].map((p) => <option key={p} value={p}>{p}</option>)}</select>
              <select value={v("projectId")} onChange={on("projectId")} className={inputCls}><option value="">No project</option>{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
              <select value={v("icon")} onChange={on("icon")} className={inputCls}>{["check", "gift", "health", "run", "book", "code"].map((i) => <option key={i} value={i}>{i}</option>)}</select>
            </div>
            <textarea value={v("notes")} onChange={on("notes")} placeholder="Notes" rows={2} className={inputCls} />
            <label className="flex items-center gap-2 text-[12.5px]"><Toggle small checked={v("reminder") === "1"} onChange={(x) => setF((s) => ({ ...s, reminder: x ? "1" : "0" }))} /> Bell reminder</label>
          </>
        )}
        {tab === "project" && (
          <>
            <input autoFocus value={v("name")} onChange={on("name")} placeholder="Project name" className={inputCls} />
            <div className="grid grid-cols-2 gap-3">
              <select value={v("category")} onChange={on("category")} className={inputCls}>{["Project", "Study", "Sport", "Work", "Personal"].map((c) => <option key={c}>{c}</option>)}</select>
              <input type="number" min={1} value={v("stepsTotal")} onChange={on("stepsTotal")} placeholder="Milestones (4)" className={inputCls} />
            </div>
            <textarea value={v("description")} onChange={on("description")} placeholder="Description" rows={2} className={inputCls} />
          </>
        )}
        {tab === "event" && (
          <>
            <input autoFocus value={v("title")} onChange={on("title")} placeholder="Event title" className={inputCls} />
            <div className="grid grid-cols-2 gap-3">
              <div>
                <input type="datetime-local" value={v("startAt") || toLocalInput(defaultStart)} onChange={on("startAt")} className={inputCls} />
                <div className="mt-1 pl-1 text-[10.5px] text-zinc-500">Starts {formatTime12(v("startAt") || defaultStart)}</div>
              </div>
              <div>
                <input type="datetime-local" value={v("endAt")} onChange={on("endAt")} className={inputCls} />
                {v("endAt") && <div className="mt-1 pl-1 text-[10.5px] text-zinc-500">Ends {formatTime12(v("endAt"))}</div>}
              </div>
            </div>
            <textarea value={v("notes")} onChange={on("notes")} placeholder="Notes" rows={2} className={inputCls} />
          </>
        )}
        {tab === "alarm" && <AlarmFields f={f} setF={setF} />}
        {tab === "timer" && (
          <div className="grid grid-cols-3 gap-3">
            <input type="number" min={1} value={v("minutes") || "10"} onChange={on("minutes")} className={inputCls} />
            <input value={v("label")} onChange={on("label")} placeholder="Label" className={inputCls} />
            <select value={v("kind")} onChange={on("kind")} className={inputCls}><option value="timer">Timer</option><option value="pomodoro">Pomodoro</option><option value="break">Break</option></select>
          </div>
        )}
        {tab === "document" && (
          <>
            <input autoFocus value={v("title")} onChange={on("title")} placeholder="Title" className={inputCls} />
            <input value={v("tags")} onChange={on("tags")} placeholder="tags, comma, separated" className={inputCls} />
            <textarea value={v("content")} onChange={on("content")} placeholder="Markdown content" rows={5} className={inputCls} />
          </>
        )}
        {tab === "goal" && <input autoFocus value={v("title")} onChange={on("title")} placeholder="Monthly goal" className={inputCls} />}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={close} className={btnLight}>Cancel</button>
          <button type="submit" disabled={!valid || busy} className={btnDark}>{busy ? <Loader2 size={14} className="animate-spin" /> : "Create"}</button>
        </div>
      </form>
    </Modal>
  );
}

// ------------------------------------------------------------------ Command palette
interface PaletteItem { id: string; label: string; hint?: string; icon: React.ReactNode; run: () => void }
export function CommandPalette() {
  const { paletteOpen, set } = useZ();
  const close = useCallback(() => set({ paletteOpen: false }), [set]);
  return (
    <Modal open={paletteOpen} onClose={close} width="max-w-xl">
      {paletteOpen && <PaletteBody close={close} />}
    </Modal>
  );
}

function PaletteBody({ close }: { close: () => void }) {
  const { set, setView, tasks, projects, documents, update, sendMessage, openCreate } = useZ();
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const [memories, setMemories] = useState<{ id: number; content: string; kind: string }[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
  }, []);
  useEffect(() => {
    if (q.trim().length < 3) return;
    let cancelled = false;
    const t = setTimeout(() => api<{ id: number; content: string; kind: string }[]>(`/api/data/memories?q=${encodeURIComponent(q)}&limit=5`).then((m) => !cancelled && setMemories(m)).catch(() => !cancelled && setMemories([])), 250);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [q]);

  const items = useMemo<PaletteItem[]>(() => {
    const ql = q.trim().toLowerCase();
    const out: PaletteItem[] = [];
    const nav: { v: Parameters<typeof setView>[0]; label: string }[] = [
      { v: "dashboard", label: "Go to Dashboard" }, { v: "planner", label: "Go to Planner & Todo's" }, { v: "calendar", label: "Go to Calendar" }, { v: "tasks", label: "Go to My Tasks" }, { v: "alarms", label: "Go to Alarms & Timers" }, { v: "files", label: "Go to File Handler" }, { v: "documents", label: "Go to Documents" },
    ];
    nav.filter((n) => !ql || n.label.toLowerCase().includes(ql)).forEach((n) => out.push({ id: `nav-${n.v}`, label: n.label, icon: <ArrowRight size={14} />, run: () => setView(n.v) }));
    if (!ql || "settings api keys".includes(ql)) out.push({ id: "settings", label: "Open Settings · API Key Vault", icon: <Cpu size={14} />, run: () => set({ settingsOpen: true }) });
    if (!ql || "create task".includes(ql)) out.push({ id: "create", label: "Create task", icon: <Sparkles size={14} />, run: () => openCreate("task") });
    if (ql) out.unshift({ id: "ask", label: `Ask Unyx: “${q.trim()}”`, hint: "Brain Router", icon: <Sparkles size={14} />, run: () => void sendMessage(q.trim()) });
    if (ql) {
      tasks.filter((t) => `${t.code} ${t.title}`.toLowerCase().includes(ql)).slice(0, 6).forEach((t: Task) => out.push({ id: `task-${t.id}`, label: `${t.code} · ${t.title}`, hint: t.status === "done" ? "done · click to reopen" : "click to complete", icon: <CheckCircle2 size={14} />, run: () => void update("tasks", t.id, { status: t.status === "done" ? "planned" : "done" }) }));
      projects.filter((p) => p.name.toLowerCase().includes(ql)).slice(0, 4).forEach((p) => out.push({ id: `proj-${p.id}`, label: p.name, hint: `project · ${p.status.replace("_", " ")}`, icon: <ArrowRight size={14} />, run: () => setView("tasks") }));
      documents.filter((d) => `${d.title} ${d.content}`.toLowerCase().includes(ql)).slice(0, 4).forEach((d: Doc) => out.push({ id: `doc-${d.id}`, label: d.title, hint: "document", icon: <ArrowRight size={14} />, run: () => setView("documents") }));
      memories.forEach((m) => out.push({ id: `mem-${m.id}`, label: m.content.slice(0, 90), hint: `memory · ${m.kind}`, icon: <Sparkles size={14} />, run: () => void sendMessage(`Remind me what you know about: ${m.content.slice(0, 80)}`) }));
    }
    return out;
  }, [q, tasks, projects, documents, memories, setView, set, update, sendMessage, openCreate]);

  const active = Math.min(idx, Math.max(0, items.length - 1));

  return (
    <>
      <div className="flex items-center gap-2 border-b border-zinc-100 pb-3">
        <Search size={16} className="text-zinc-400" />
        <input
          ref={inputRef}
          value={q}
          onChange={(e) => { setQ(e.target.value); setIdx(0); }}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") { e.preventDefault(); setIdx(Math.min(items.length - 1, active + 1)); }
            if (e.key === "ArrowUp") { e.preventDefault(); setIdx(Math.max(0, active - 1)); }
            if (e.key === "Enter" && items[active]) { items[active].run(); close(); }
          }}
          placeholder="Search tasks, projects, documents, memory — or ask Unyx…"
          className="flex-1 bg-transparent text-[14px] outline-none"
        />
        <kbd className="rounded bg-zinc-100 px-1.5 py-0.5 text-[10px] text-zinc-500">esc</kbd>
      </div>
      <div className="scroll-thin mt-2 max-h-[50vh] overflow-y-auto">
        {items.map((it, i) => (
          <button key={it.id} onMouseEnter={() => setIdx(i)} onClick={() => { it.run(); close(); }} className={cn("flex w-full items-center gap-3 rounded-xl px-3 py-2 text-left text-[13px]", i === active ? "bg-[#18181B] text-white" : "text-zinc-800 hover:bg-zinc-100")}>
            <span className={cn(i === active ? "text-white" : "text-zinc-400")}>{it.icon}</span>
            <span className="min-w-0 flex-1 truncate">{it.label}</span>
            {it.hint && <span className={cn("text-[10.5px]", i === active ? "text-zinc-300" : "text-zinc-400")}>{it.hint}</span>}
          </button>
        ))}
        {items.length === 0 && <div className="px-3 py-6 text-center text-[12.5px] text-zinc-400">Nothing found.</div>}
      </div>
    </>
  );
}

// ------------------------------------------------------------------ Notifications
export function NotificationsPopover() {
  const { notifOpen, notifications, markAllRead, set, remove, toast } = useZ();
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!notifOpen) return;
    const onDoc = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) set({ notifOpen: false });
    };
    const t = setTimeout(() => document.addEventListener("mousedown", onDoc), 0);
    return () => {
      clearTimeout(t);
      document.removeEventListener("mousedown", onDoc);
    };
  }, [notifOpen, set]);
  const icon = (kind: string) => (kind === "alarm" || kind === "briefing" ? <AlarmClock size={13} /> : kind === "timer" ? <Timer size={13} /> : kind === "upcoming" ? <CalendarClock size={13} /> : kind === "telemetry" ? <Cpu size={13} /> : kind === "unyx" ? <Sparkles size={13} /> : <Bell size={13} />);
  return (
    <AnimatePresence>
      {notifOpen && (
        <motion.div ref={ref} initial={{ opacity: 0, y: -6, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -6, scale: 0.98 }} className="absolute right-0 top-12 z-[70] w-[340px] rounded-3xl bg-white p-3 shadow-2xl ring-1 ring-black/5">
          <div className="flex items-center justify-between px-1 pb-2">
            <span className="text-[13px] font-semibold">Notifications</span>
            <button onClick={() => void markAllRead().catch(() => toast("Could not mark all read", "Please retry.", "error"))} className="text-[11px] text-zinc-500 hover:text-zinc-900">Mark all read</button>
          </div>
          <div className="scroll-thin max-h-[380px] space-y-1 overflow-y-auto">
            {notifications.slice(0, 30).map((n) => (
              <div key={n.id} className={cn("group flex items-start gap-2.5 rounded-2xl px-2.5 py-2", n.read ? "opacity-60" : "bg-zinc-50")}>
                <span className={cn("mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-full", n.read ? "bg-zinc-100 text-zinc-500" : "bg-[#18181B] text-white")}>{icon(n.kind)}</span>
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12.5px] font-medium">{n.title}</div>
                  {n.body && <div className="line-clamp-2 text-[11px] text-zinc-500">{n.body}</div>}
                  <div className="text-[10px] text-zinc-400">{new Date(n.createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })} · {formatTime12(n.createdAt)}</div>
                </div>
                <button onClick={() => void remove("notifications", n.id)} className="text-zinc-300 opacity-0 hover:text-rose-500 group-hover:opacity-100"><Trash2 size={12} /></button>
              </div>
            ))}
            {notifications.length === 0 && <div className="px-2 py-6 text-center text-[12px] text-zinc-400">All quiet.</div>}
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}

// ------------------------------------------------------------------ Security lock
export function SecurityModal() {
  const { securityOpen, set, toast } = useZ();
  const [phrase, setPhrase] = useState("");
  const close = useCallback(() => set({ securityOpen: false }), [set]);
  const unlock = () => {
    if (phrase.trim().toLowerCase() !== "unyx unlock") {
      toast("Still locked", "Enter the local unlock phrase to continue.", "error");
      return;
    }
    set({ securityUnlocked: true, securityOpen: false });
    setPhrase("");
    toast("Workspace unlocked", "Privileged voice and spatial commands are available again.", "success");
  };
  return (
    <Modal open={securityOpen} onClose={close} width="max-w-md">
      <div className="space-y-4 p-5">
        <div className="flex items-center gap-2">
          <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-[#18181B] text-white"><KeyRound size={15} /></span>
          <div>
            <div className="text-[14px] font-semibold">Workspace locked</div>
            <div className="text-[11.5px] text-zinc-500">Voice and spatial mutations are paused on this device.</div>
          </div>
        </div>
        <input
          className={inputCls}
          value={phrase}
          onChange={(e) => setPhrase(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") unlock(); }}
          placeholder="Local unlock phrase"
          autoComplete="off"
        />
        <div className="flex justify-end gap-2">
          <button className={btnLight} onClick={close}>Cancel</button>
          <button className={btnDark} onClick={unlock}>Unlock</button>
        </div>
        <p className="text-[10.5px] leading-relaxed text-zinc-400">
          This is a local convenience lock, not cryptographic authentication. The optional voice biometric profile is documented separately.
        </p>
      </div>
    </Modal>
  );
}

export type { Alarm, TimerT };
