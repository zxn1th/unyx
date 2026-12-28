"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { X, Play, Pause, RotateCcw, Volume2, VolumeX, CloudRain, Trees, Waves, ListChecks, FileText, Coffee, Timer, ShieldOff, Loader2 } from "lucide-react";
import { useZ, api } from "@/lib/store";
import { cn } from "@/components/ui";
import { audioContext, playChime, unlockAudio } from "@/lib/audio";
import { countdown, formatTime12 } from "@/lib/time";
import { getVoice } from "@/lib/voice";

type Ambient = "rain" | "forest" | "ocean" | "off";

/** Procedural ambient bed — no audio assets, generated live in the Web Audio graph. */
function createAmbient(ctx: AudioContext, kind: Ambient) {
  const master = ctx.createGain();
  master.gain.value = 0;
  master.connect(ctx.destination);

  const length = ctx.sampleRate * 3;
  const buffer = ctx.createBuffer(1, length, ctx.sampleRate);
  const data = buffer.getChannelData(0);
  let last = 0;
  for (let i = 0; i < length; i++) {
    const white = Math.random() * 2 - 1;
    // Brown-ish noise reads as rain/ocean rather than harsh static.
    last = (last + 0.02 * white) / 1.02;
    data[i] = last * 3.5;
  }
  const source = ctx.createBufferSource();
  source.buffer = buffer;
  source.loop = true;

  const filter = ctx.createBiquadFilter();
  filter.type = kind === "rain" ? "highpass" : kind === "ocean" ? "lowpass" : "bandpass";
  filter.frequency.value = kind === "rain" ? 900 : kind === "ocean" ? 420 : 700;
  filter.Q.value = kind === "forest" ? 0.6 : 0.3;

  source.connect(filter).connect(master);
  source.start();

  let lfo: OscillatorNode | null = null;
  let lfoGain: GainNode | null = null;
  if (kind === "ocean") {
    lfo = ctx.createOscillator();
    lfoGain = ctx.createGain();
    lfo.frequency.value = 0.08;
    lfoGain.gain.value = 0.11;
    lfo.connect(lfoGain).connect(master.gain);
    lfo.start();
  }

  master.gain.linearRampToValueAtTime(kind === "off" ? 0 : 0.16, ctx.currentTime + 1.6);

  return {
    setVolume: (value: number) => master.gain.linearRampToValueAtTime(value, ctx.currentTime + 0.4),
    stop: () => {
      try {
        master.gain.linearRampToValueAtTime(0, ctx.currentTime + 0.6);
        setTimeout(() => {
          try {
            source.stop();
            lfo?.stop();
          } catch {
            /* already stopped */
          }
        }, 700);
      } catch {
        /* ignore */
      }
    },
  };
}

export function FocusRoom() {
  const { focusOpen, set, tasks, documents, focusMinutes, suppressNotifications, toast, refreshFocus } = useZ();
  const [ambient, setAmbient] = useState<Ambient>("rain");
  const [running, setRunning] = useState(false);
  const [remaining, setRemaining] = useState(25 * 60);
  const [sessionId, setSessionId] = useState<number | null>(null);
  const [chain, setChain] = useState(0);
  const [starting, setStarting] = useState(false);
  const ambientRef = useRef<ReturnType<typeof createAmbient> | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const total = focusMinutes * 60;

  const [previousFocus, setPreviousFocus] = useState({ open: focusOpen, minutes: focusMinutes });
  if (previousFocus.open !== focusOpen || previousFocus.minutes !== focusMinutes) {
    setPreviousFocus({ open: focusOpen, minutes: focusMinutes });
    if (focusOpen) setRemaining(focusMinutes * 60);
  }

  useEffect(() => {
    if (focusOpen) {
      set({ suppressNotifications: true });
    } else {
      set({ suppressNotifications: false });
    }
    return () => set({ suppressNotifications: false });
  }, [focusOpen, focusMinutes, set]);

  const stopAmbient = useCallback(() => {
    ambientRef.current?.stop();
    ambientRef.current = null;
  }, []);

  const playAmbient = useCallback((kind: Ambient) => {
    stopAmbient();
    if (kind === "off") return;
    const ctx = audioContext();
    if (!ctx) return;
    ambientRef.current = createAmbient(ctx, kind);
  }, [stopAmbient]);

  useEffect(() => {
    if (focusOpen && running) playAmbient(ambient);
    else stopAmbient();
    return () => stopAmbient();
  }, [focusOpen, running, ambient, playAmbient, stopAmbient]);

  const findFirstOutside = async () => {
    try {
      await document.exitFullscreen?.().catch(() => undefined);
    } catch {
      /* ignore */
    }
  };

  // Countdown
  useEffect(() => {
    if (!focusOpen || !running) return;
    const id = setInterval(() => {
      setRemaining((r) => {
        if (r <= 1) {
          clearInterval(id);
          setRunning(false);
          playChime("timer");
          void getVoice().speak("That focus block is complete. Stand up, look at something distant, and let your eyes forgive you.");
          if (sessionId) void api("/api/focus", { method: "POST", body: JSON.stringify({ action: "end", id: sessionId }) }).then(() => refreshFocus());
          void findFirstOutside();
          return 0;
        }
        return r - 1;
      });
    }, 1000);
    return () => clearInterval(id);
  }, [focusOpen, running, sessionId, refreshFocus]);



  const start = async () => {
    unlockAudio();
    setStarting(true);
    try {
      const session = await api<{ id: number }>("/api/focus", { method: "POST", body: JSON.stringify({ action: "start", label: "Deep focus", minutes: focusMinutes, ambient }) });
      setSessionId(session.id);
      setRemaining(total);
      setRunning(true);
      await refreshFocus();
    } catch (e) {
      toast("Focus session", e instanceof Error ? e.message : "Could not start", "error");
    } finally {
      setStarting(false);
    }
  };

  const pause = () => {
    setRunning(false);
    stopAmbient();
    if (sessionId) void api("/api/focus", { method: "POST", body: JSON.stringify({ action: "end", id: sessionId }) }).then(() => { setSessionId(null); void refreshFocus(); });
  };

  const startBreak = () => {
    setChain((c) => c + 1);
    set({ focusMinutes: 5 });
    setRemaining(5 * 60);
    setRunning(false);
    toast("Break queued", "Five minutes away from the screen. Unyx will keep watch.");
  };

  const nextTasks = tasks.filter((t) => t.status !== "done" && !t.archived).slice(0, 3);
  const activeDoc = documents[0];
  const progress = total ? 1 - remaining / total : 0;
  // Warm → cool shift as the block completes.
  const hue = 26 - progress * 16;
  const chroma = 0.04 + progress * 0.06;
  const ringRef = useRef<HTMLDivElement>(null);

  if (!focusOpen) return null;

  return (
    <AnimatePresence>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} className="fixed inset-0 z-[92] overflow-hidden" style={{ background: `oklch(0.22 ${chroma} ${hue})` }}>
        <div className="pointer-events-none absolute inset-0" style={{ background: `radial-gradient(circle at 50% 18%, oklch(0.5 0.09 ${hue} / 0.55), transparent 62%)`, transition: "background 1.2s ease" }} />
        <div className="pointer-events-none absolute inset-0 opacity-[0.05]" style={{ backgroundImage: "radial-gradient(#fff 1px, transparent 1px)", backgroundSize: "22px 22px" }} />

        <div className="relative flex h-full flex-col px-5 py-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2 text-white/85">
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-white/10"><Timer size={15} /></span>
              <div>
                <div className="text-[13px] font-semibold leading-tight">Study & Deep Focus</div>
                <div className="text-[10px] text-white/50">Notifications suppressed · {suppressNotifications ? "active" : "idle"}</div>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button onClick={() => set({ focusOpen: false })} className="rounded-full bg-white/10 p-2 text-white/80 hover:bg-white/20"><X size={16} /></button>
            </div>
          </div>

          <div className="flex flex-1 flex-col items-center justify-center">
            <div ref={ringRef} className="relative flex h-[260px] w-[260px] items-center justify-center">
              <svg viewBox="0 0 260 260" className="absolute inset-0 -rotate-90">
                <circle cx="130" cy="130" r="116" fill="none" stroke="rgba(255,255,255,0.12)" strokeWidth="10" />
                <motion.circle
                  cx="130" cy="130" r="116" fill="none" stroke="white" strokeWidth="10" strokeLinecap="round"
                  strokeDasharray={2 * Math.PI * 116}
                  animate={{ strokeDashoffset: 2 * Math.PI * 116 * (1 - progress) }}
                  transition={{ duration: 0.9, ease: "easeOut" }}
                />
              </svg>
              <div className="text-center text-white">
                <div className="text-[54px] font-bold leading-none tabular-nums">{countdown(remaining)}</div>
                <div className="mt-2 text-[11px] uppercase tracking-[0.24em] text-white/50">{running ? "in focus" : remaining === total ? "ready" : "paused"}</div>
                <div className="mt-1 text-[10.5px] text-white/40">{focusMinutes} min block · chain {chain}</div>
              </div>
            </div>

            <div className="mt-6 flex flex-wrap items-center justify-center gap-2">
              {running ? (
                <button onClick={pause} className="flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-[12.5px] font-semibold text-zinc-900"><Pause size={14} /> Pause</button>
              ) : (
                <button onClick={() => void start()} disabled={starting} className="flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-[12.5px] font-semibold text-zinc-900 disabled:opacity-60">
                  {starting ? <Loader2 size={14} className="animate-spin" /> : <Play size={14} />} Begin focus
                </button>
              )}
              <button onClick={() => { setRunning(false); setRemaining(total); stopAmbient(); }} className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-[12.5px] font-medium text-white/85 hover:bg-white/20"><RotateCcw size={13} /> Reset</button>
              <button onClick={startBreak} className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2.5 text-[12.5px] font-medium text-white/85 hover:bg-white/20"><Coffee size={13} /> Chain break</button>
            </div>

            <div className="mt-5 flex items-center gap-1.5 rounded-full bg-white/10 p-1">
              {([["rain", CloudRain], ["forest", Trees], ["ocean", Waves], ["off", VolumeX]] as const).map(([id, Icon]) => (
                <button key={id} onClick={() => { setAmbient(id); if (running) playAmbient(id); }} className={cn("flex items-center gap-1 rounded-full px-2.5 py-1.5 text-[11px] capitalize", ambient === id ? "bg-white text-zinc-900" : "text-white/70 hover:bg-white/10")}>
                  <Icon size={12} /> {id}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
            <div className="rounded-2xl bg-white/10 p-3 backdrop-blur-xl">
              <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-white/50"><ListChecks size={11} /> Up next</div>
              <ul className="mt-1.5 space-y-1">
                {nextTasks.length ? nextTasks.map((t) => (
                  <li key={t.id} className="truncate text-[11.5px] text-white/85">· {t.title}</li>
                )) : <li className="text-[11.5px] text-white/50">Nothing queued. Rare.</li>}
              </ul>
            </div>
            <div className="rounded-2xl bg-white/10 p-3 backdrop-blur-xl">
              <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-white/50"><FileText size={11} /> Reference</div>
              <p className="mt-1.5 line-clamp-3 text-[11.5px] leading-snug text-white/85">{activeDoc ? activeDoc.content.replace(/[#*_`>]/g, "").slice(0, 130) : "Open a document to pin it here."}</p>
            </div>
            <div className="rounded-2xl bg-white/10 p-3 backdrop-blur-xl">
              <div className="flex items-center gap-1.5 text-[10.5px] uppercase tracking-wide text-white/50"><ShieldOff size={11} /> Sanctuary</div>
              <p className="mt-1.5 text-[11.5px] leading-snug text-white/85">Alarms still sound. Everything else waits until you surface. Now: {formatTime12(new Date())}.</p>
              <div className="mt-1.5 flex items-center gap-1 text-[10px] text-white/50"><Volume2 size={10} /> ambient {ambient}</div>
            </div>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}
