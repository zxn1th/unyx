"use client";
import { useMemo, useState } from "react";
import { AlarmClock, Sunrise, Trash2, Play, Pause, Square, Timer as TimerIcon, Volume2, Coffee, Brain, Moon, Mic, Link2, Loader2 } from "lucide-react";
import { useZ, type Timer, type Alarm } from "@/lib/store";
import { Card, Toggle, Ring, cn, inputCls, btnDark, btnLight, useNow } from "@/components/ui";
import { countdown } from "@/lib/nlp";
import { formatAlarmTime, formatClock12, formatTime12, fmtFullDate, humanDuration, joinTime12, partOfDay, splitTime24, type Meridiem } from "@/lib/time";
import { AnalogWatch } from "@/components/AnalogWatch";
import { playChime, startAlarmLoop, stopAlarm, unlockAudio } from "@/lib/audio";
import { getVoice } from "@/lib/voice";
import { formatHour12 } from "@/lib/time";

const DAYS = ["S", "M", "T", "W", "T", "F", "S"];

function remaining(t: Timer, now: Date): number {
  if (t.status === "running" && t.endsAt) return Math.max(0, (new Date(t.endsAt).getTime() - now.getTime()) / 1000);
  if (t.status === "paused") return t.remainingSec;
  return 0;
}

function AlarmRow({ a }: { a: Alarm }) {
  const { update, remove } = useZ();
  const toggleDay = (d: number) => update("alarms", a.id, { days: a.days.includes(d) ? a.days.filter((x) => x !== d) : [...a.days, d].sort() });
  return (
    <div className={cn("flex flex-wrap items-center gap-4 rounded-2xl p-4 ring-1 ring-black/[0.04] transition", a.enabled ? "bg-white" : "bg-zinc-50 opacity-70")}>
      <div className="flex items-baseline gap-1">
        <span className="text-[30px] font-bold tabular-nums leading-none tracking-tight">{splitTime24(a.time).hour}:{String(splitTime24(a.time).minute).padStart(2, "0")}</span>
        <span className="text-[12px] font-semibold uppercase tracking-wide text-zinc-400">{splitTime24(a.time).meridiem}</span>
      </div>
      <div className="min-w-0 flex-1">
        <input value={a.label} onChange={(e) => update("alarms", a.id, { label: e.target.value })} className="w-full bg-transparent text-[13.5px] font-medium outline-none" />
        <div className="mt-1.5 flex items-center gap-1">
          {DAYS.map((d, i) => (
            <button key={i} onClick={() => toggleDay(i)} className={cn("h-6 w-6 rounded-full text-[10px] font-semibold transition", a.days.includes(i) ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-500 hover:bg-zinc-200")}>
              {d}
            </button>
          ))}
          <span className="ml-2 text-[10.5px] text-zinc-400">{a.days.length === 0 ? "Once" : a.days.length === 7 ? "Every day" : a.days.length === 5 && !a.days.includes(0) && !a.days.includes(6) ? "Weekdays" : "Weekly"}</span>
          {a.lastFiredOn && <span className="ml-2 text-[10.5px] text-zinc-400">· last fired {a.lastFiredOn}</span>}
        </div>
      </div>
      <button onClick={() => update("alarms", a.id, { briefing: !a.briefing })} className={cn("flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11.5px] font-medium transition", a.briefing ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-600")} title="Wake-up briefing: Unyx speaks weather, schedule and top tasks">
        <Sunrise size={13} /> Briefing
      </button>
      <Toggle checked={a.enabled} onChange={(v) => update("alarms", a.id, { enabled: v })} />
      <button onClick={() => remove("alarms", a.id)} className="text-zinc-400 hover:text-rose-500"><Trash2 size={15} /></button>
    </div>
  );
}

export function AlarmsView() {
  const { alarms, timers, create, update, toast, set } = useZ();
  const now = useNow(1000);
  const initial = splitTime24("07:00");
  const [hour12, setHour12] = useState(initial.hour);
  const [minute, setMinute] = useState(initial.minute);
  const [meridiem, setMeridiem] = useState<Meridiem>(initial.meridiem);
  const [label, setLabel] = useState("Morning briefing");
  const [days, setDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [briefing, setBriefing] = useState(true);
  const [minutes, setMinutes] = useState(10);
  const [tLabel, setTLabel] = useState("Timer");
  const [ringing, setRinging] = useState(false);
  const [listening, setListening] = useState(false);
  const [chain, setChain] = useState(false);

  const active = useMemo(() => timers.filter((t) => t.status === "running" || t.status === "paused"), [timers]);
  const recent = useMemo(() => timers.filter((t) => t.status === "done" || t.status === "cancelled").slice(0, 5), [timers]);
  const pomo = active.find((t) => t.kind === "pomodoro" || t.kind === "break");
  const todayKey = now.toDateString();
  const cycles = timers.filter((t) => t.kind === "pomodoro" && t.status === "done" && new Date(t.createdAt).toDateString() === todayKey).length;

  const nextAlarm = useMemo(() => {
    const nowMin = now.getHours() * 60 + now.getMinutes();
    let best: { a: Alarm; delta: number } | null = null;
    for (const a of alarms.filter((x) => x.enabled)) {
      const [h, m] = a.time.split(":").map(Number);
      for (let add = 0; add < 8; add++) {
        const day = (now.getDay() + add) % 7;
        if (a.days.length && !a.days.includes(day)) continue;
        const delta = add * 1440 + h * 60 + m - nowMin;
        if (delta <= 0) continue;
        if (!best || delta < best.delta) best = { a, delta };
        break;
      }
    }
    return best;
  }, [alarms, now]);

  const addAlarm = async () => {
    const time24 = joinTime12(hour12, minute, meridiem);
    await create("alarms", { time: time24, label: label || "Alarm", days, briefing, enabled: true });
    toast("Alarm set", `${label || "Alarm"} at ${formatAlarmTime(time24)}${briefing ? " · with briefing" : ""}`, "success");
  };
  const startTimer = async (mins: number, lbl = tLabel, kind = "timer") => {
    unlockAudio();
    await create("timers", { label: lbl, kind, durationSec: Math.round(mins * 60), status: "running" });
    toast(kind === "pomodoro" ? "Focus sprint started" : kind === "break" ? "Break started" : "Timer started", `${mins} min · ${lbl}`, "success");
  };
  const testChime = () => {
    unlockAudio();
    if (ringing) {
      stopAlarm();
      setRinging(false);
      return;
    }
    setRinging(true);
    startAlarmLoop(4000);
    setTimeout(() => setRinging(false), 4100);
  };
  const previewBriefing = () => {
    unlockAudio();
    void getVoice().speak(`Good morning. It is ${formatTime12(now)}. This is a preview of your wake-up briefing: weather, today's schedule, and your top three tasks, with only a modest amount of commentary.`);
  };

  // Circadian-friendly wake suggestions: sleep cycles are ~90 minutes, so offer
  // the next few cycle boundaries after the current time.
  const circadian = useMemo(() => {
    const out: { label: string; time24: string; cycles: number }[] = [];
    for (let cycles = 3; cycles <= 5; cycles++) {
      const wake = new Date(now.getTime() + cycles * 90 * 60_000);
      const time24 = `${String(wake.getHours()).padStart(2, "0")}:${String(wake.getMinutes()).padStart(2, "0")}`;
      out.push({ label: `${cycles} cycles · ${formatAlarmTime(time24)}`, time24, cycles });
    }
    return out;
  }, [now]);

  const setCircadian = async (time24: string, cycles: number) => {
    await create("alarms", { time: time24, label: `Circadian wake (${cycles} cycles)`, days: [], briefing: true, enabled: true });
    toast("Circadian alarm set", `${formatAlarmTime(time24)} with wake-up briefing.`, "success");
  };

  const addToChain = () => {
    setChain(true);
    set({ focusOpen: true, focusMinutes: 25, focusAmbient: "rain" });
    toast("Pomodoro chain", "Focus room opened for 25 minutes. Chain a 5-minute break afterwards.", "success");
  };

  const voiceTimer = () => {
    unlockAudio();
    const W = window as unknown as { SpeechRecognition?: new () => VoiceRecognition; webkitSpeechRecognition?: new () => VoiceRecognition };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) {
      toast("Voice timers unavailable", "Use the Unyx drawer microphone instead.", "error");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-GB";
    rec.interimResults = false;
    rec.onresult = (e) => {
      const said = e.results[0][0].transcript;
      const match = said.match(/(\d{1,3})/);
      const minutes = match ? Math.max(1, Math.min(600, Number(match[1]))) : 5;
      void startTimer(minutes, `${minutes} min timer`);
    };
    rec.onerror = () => toast("Voice timer", "I did not catch a duration.", "error");
    rec.onend = () => setListening(false);
    setListening(true);
    try {
      rec.start();
    } catch {
      setListening(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card dark className="lg:col-span-1">
          <div className="flex items-center gap-2 text-[13px] text-zinc-400"><AlarmClock size={14} /> Local time</div>
          <div className="mt-3 flex items-center gap-4">
            <AnalogWatch now={now} size={124} tone="dark" />
            <div className="min-w-0">
              <div className="text-[32px] font-bold tabular-nums leading-none tracking-tight">{formatClock12(now, false)}</div>
              <div className="mt-1 text-[12px] tabular-nums text-zinc-400">{formatClock12(now, true)}</div>
              <div className="mt-1.5 text-[11.5px] leading-snug text-zinc-400">{fmtFullDate(now)}</div>
              <div className="text-[10.5px] text-zinc-500">{partOfDay(now.getHours())}</div>
            </div>
          </div>
          <div className="mt-5 rounded-2xl bg-white/10 p-3 text-[12.5px]">
            {nextAlarm ? (
              <>
                <div className="text-zinc-300">Next alarm</div>
                <div className="mt-0.5 font-semibold">{nextAlarm.a.label} · {formatAlarmTime(nextAlarm.a.time)}</div>
                <div className="text-zinc-400">in {humanDuration(nextAlarm.delta * 60000)}{nextAlarm.a.briefing ? " · wake-up briefing" : ""}</div>
              </>
            ) : (
              <div className="text-zinc-300">No alarms armed. Living dangerously.</div>
            )}
          </div>
          <div className="mt-3 flex gap-2">
            <button onClick={testChime} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/10 px-3 py-2 text-[12px] hover:bg-white/20"><Volume2 size={13} /> {ringing ? "Stop" : "Test chime"}</button>
            <button onClick={previewBriefing} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white/10 px-3 py-2 text-[12px] hover:bg-white/20"><Sunrise size={13} /> Preview briefing</button>
          </div>
        </Card>

        <Card className="lg:col-span-2">
          <h3 className="text-[15px] font-semibold">New alarm</h3>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5 rounded-2xl bg-zinc-50 px-2 py-1.5 ring-1 ring-black/[0.06]">
              <select aria-label="Hour" value={hour12} onChange={(e) => setHour12(Number(e.target.value))} className="rounded-lg bg-white px-2 py-1 text-[18px] font-semibold tabular-nums outline-none ring-1 ring-black/[0.06]">
                {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                  <option key={h} value={h}>{h}</option>
                ))}
              </select>
              <span className="text-[18px] font-semibold text-zinc-400">:</span>
              <select aria-label="Minute" value={minute} onChange={(e) => setMinute(Number(e.target.value))} className="rounded-lg bg-white px-2 py-1 text-[18px] font-semibold tabular-nums outline-none ring-1 ring-black/[0.06]">
                {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                  <option key={m} value={m}>{String(m).padStart(2, "0")}</option>
                ))}
              </select>
              <div className="ml-1 flex overflow-hidden rounded-lg ring-1 ring-black/[0.06]">
                {(["AM", "PM"] as Meridiem[]).map((m) => (
                  <button key={m} onClick={() => setMeridiem(m)} className={cn("px-2 py-1 text-[11px] font-semibold", meridiem === m ? "bg-[#18181B] text-white" : "bg-white text-zinc-500")}>{m}</button>
                ))}
              </div>
            </div>
            <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="Label" className={cn(inputCls, "max-w-[220px] flex-1")} />
            <button onClick={() => void addAlarm()} className={btnDark}>Set alarm</button>
          </div>
          <div className="mt-1.5 text-[11px] text-zinc-400">Sets {formatAlarmTime(joinTime12(hour12, minute, meridiem))} · shown in 12-hour time</div>
          <div className="mt-3 flex flex-wrap items-center gap-3">
            <div className="flex items-center gap-1">
              {DAYS.map((d, i) => (
                <button key={i} onClick={() => setDays(days.includes(i) ? days.filter((x) => x !== i) : [...days, i].sort())} className={cn("h-7 w-7 rounded-full text-[11px] font-semibold", days.includes(i) ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-500")}>{d}</button>
              ))}
            </div>
            <label className="flex items-center gap-2 text-[12.5px] text-zinc-700"><Toggle small checked={briefing} onChange={setBriefing} /> Wake-up briefing (weather · schedule · top tasks)</label>
          </div>
          <div className="mt-5 space-y-2">
            {alarms.map((a) => <AlarmRow key={a.id} a={a} />)}
            {alarms.length === 0 && <div className="text-[12.5px] text-zinc-400">No alarms yet.</div>}
          </div>
        </Card>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <div className="mb-4 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 p-3">
            <Moon size={14} className="text-zinc-500" />
            <span className="text-[12px] font-medium">Circadian wake suggestions</span>
            <div className="ml-auto flex flex-wrap gap-1.5">
              {circadian.map((c) => (
                <button key={c.cycles} onClick={() => void setCircadian(c.time24, c.cycles)} className="rounded-full bg-white px-2.5 py-1 text-[11px] font-medium text-zinc-700 ring-1 ring-black/[0.06] hover:bg-zinc-100">
                  {c.label}
                </button>
              ))}
            </div>
          </div>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><TimerIcon size={15} /> Timers</h3>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {[5, 15, 25, 45, 60].map((m) => (
              <button key={m} onClick={() => void startTimer(m, `${m} min timer`)} className={btnLight}>{m} min</button>
            ))}
            <div className="ml-auto flex items-center gap-2">
              <input type="number" min={1} max={600} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} className={cn(inputCls, "w-20")} />
              <input value={tLabel} onChange={(e) => setTLabel(e.target.value)} className={cn(inputCls, "w-36")} />
              <button onClick={() => void startTimer(minutes)} className={btnDark}><Play size={13} /> Start</button>
            </div>
          </div>
          <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
            {active.map((t) => {
              const rem = remaining(t, now);
              return (
                <div key={t.id} className="flex items-center gap-4 rounded-2xl bg-zinc-50 p-4 ring-1 ring-black/[0.04]">
                  <Ring value={t.durationSec ? 1 - rem / t.durationSec : 0} size={64} stroke={5} color="#18181B">
                    <span className="text-[11px] font-semibold tabular-nums">{countdown(rem)}</span>
                  </Ring>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[13.5px] font-medium">{t.label}</div>
                    <div className="text-[11px] capitalize text-zinc-500">{t.kind} · {t.status} · {Math.round(t.durationSec / 60)} min</div>
                  </div>
                  {t.status === "running" ? (
                    <button onClick={() => update("timers", t.id, { status: "paused" })} className="rounded-full bg-white p-2 ring-1 ring-black/[0.06]" title="Pause"><Pause size={14} /></button>
                  ) : (
                    <button onClick={() => update("timers", t.id, { status: "running" })} className="rounded-full bg-[#18181B] p-2 text-white" title="Resume"><Play size={14} /></button>
                  )}
                  <button onClick={() => update("timers", t.id, { status: "cancelled" })} className="rounded-full bg-white p-2 text-zinc-500 ring-1 ring-black/[0.06] hover:text-rose-500" title="Cancel"><Square size={14} /></button>
                </div>
              );
            })}
            {active.length === 0 && <div className="text-[12.5px] text-zinc-400">No running timers.</div>}
          </div>
          {recent.length > 0 && (
            <div className="mt-4 flex flex-wrap gap-2 text-[11px] text-zinc-500">
              {recent.map((t) => (
                <span key={t.id} className="rounded-full bg-zinc-100 px-2.5 py-1">{t.label} · {t.status} · {Math.round(t.durationSec / 60)}m</span>
              ))}
            </div>
          )}
        </Card>

        <Card dark>
          <h3 className="flex items-center gap-2 text-[15px] font-semibold"><Brain size={15} /> Pomodoro</h3>
          <div className="mt-4 flex items-center justify-center">
            <Ring value={pomo ? 1 - remaining(pomo, now) / pomo.durationSec : 0} size={150} stroke={8} track="rgba(255,255,255,0.15)" color="#fff">
              <div className="text-center">
                <div className="text-[28px] font-bold tabular-nums leading-none">{pomo ? countdown(remaining(pomo, now)) : "25:00"}</div>
                <div className="mt-1 text-[11px] capitalize text-zinc-400">{pomo ? `${pomo.kind} · ${pomo.status}` : "ready"}</div>
              </div>
            </Ring>
          </div>
          <div className="mt-3 grid grid-cols-2 gap-2 text-[11.5px]">
            <button onClick={addToChain} className="flex items-center justify-center gap-1 rounded-full bg-white px-2 py-2 font-medium text-zinc-900"><Link2 size={12} /> Chain in room</button>
            <button onClick={voiceTimer} className={cn("flex items-center justify-center gap-1 rounded-full px-2 py-2 font-medium", listening ? "bg-emerald-500 text-white" : "bg-white/10 text-white hover:bg-white/20")}>
              {listening ? <Loader2 size={12} className="animate-spin" /> : <Mic size={12} />} Voice timer
            </button>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-2 text-[12px]">
            <button onClick={() => void startTimer(25, "Focus sprint", "pomodoro")} className="rounded-full bg-white px-2 py-2 font-medium text-zinc-900">Focus 25</button>
            <button onClick={() => void startTimer(5, "Short break", "break")} className="flex items-center justify-center gap-1 rounded-full bg-white/10 px-2 py-2 hover:bg-white/20"><Coffee size={12} /> Break 5</button>
            <button onClick={() => void startTimer(15, "Long break", "break")} className="rounded-full bg-white/10 px-2 py-2 hover:bg-white/20">Break 15</button>
          </div>
          {pomo && (
            <div className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
              {pomo.status === "running" ? (
                <button onClick={() => update("timers", pomo.id, { status: "paused" })} className="rounded-full bg-white/10 py-2 hover:bg-white/20">Pause</button>
              ) : (
                <button onClick={() => update("timers", pomo.id, { status: "running" })} className="rounded-full bg-white/10 py-2 hover:bg-white/20">Resume</button>
              )}
              <button onClick={() => update("timers", pomo.id, { status: "cancelled" })} className="rounded-full bg-white/10 py-2 hover:bg-white/20">Reset</button>
            </div>
          )}
          <div className="mt-4 text-center text-[11.5px] text-zinc-400">{cycles} focus sprint{cycles === 1 ? "" : "s"} completed today</div>
          <button onClick={() => playChime("timer")} className="mt-3 w-full rounded-full bg-white/5 py-1.5 text-[11px] text-zinc-400 hover:bg-white/10">Preview timer chime</button>
        </Card>
      </div>
    </div>
  );
}

interface VoiceResultLike { 0: { transcript: string }; length: number }
interface VoiceRecognition {
  lang: string;
  interimResults: boolean;
  onresult: ((e: { results: { length: number; [i: number]: VoiceResultLike } }) => void) | null;
  onerror: (() => void) | null;
  onend: (() => void) | null;
  start(): void;
}
