"use client";

let ctx: AudioContext | null = null;
let alarmHandle: { stop: () => void } | null = null;

export function audioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  if (!ctx) {
    const Ctor = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return null;
    ctx = new Ctor();
  }
  if (ctx.state === "suspended") void ctx.resume();
  return ctx;
}

export function unlockAudio() {
  const c = audioContext();
  if (!c) return;
  const o = c.createOscillator();
  const g = c.createGain();
  g.gain.value = 0.0001;
  o.connect(g).connect(c.destination);
  o.start();
  o.stop(c.currentTime + 0.02);
}

function tone(c: AudioContext, freq: number, start: number, dur: number, type: OscillatorType = "sine", gainPeak = 0.25) {
  const o = c.createOscillator();
  const g = c.createGain();
  o.type = type;
  o.frequency.setValueAtTime(freq, start);
  g.gain.setValueAtTime(0.0001, start);
  g.gain.exponentialRampToValueAtTime(gainPeak, start + 0.015);
  g.gain.exponentialRampToValueAtTime(0.0001, start + dur);
  o.connect(g).connect(c.destination);
  o.start(start);
  o.stop(start + dur + 0.05);
}

export function playChime(kind: "alarm" | "timer" | "notify" | "tick" | "success" | "bell" = "notify") {
  const c = audioContext();
  if (!c) return;
  const t = c.currentTime;
  switch (kind) {
    case "tick":
      tone(c, 1200, t, 0.05, "square", 0.05);
      break;
    case "success":
      tone(c, 659.25, t, 0.12, "triangle", 0.18);
      tone(c, 987.77, t + 0.1, 0.25, "triangle", 0.18);
      break;
    case "notify":
      tone(c, 880, t, 0.14, "sine", 0.2);
      tone(c, 1174.66, t + 0.12, 0.3, "sine", 0.16);
      break;
    case "timer":
      [0, 0.18, 0.36].forEach((d, i) => {
        tone(c, i === 2 ? 1318.5 : 1046.5, t + d, 0.35, "triangle", 0.22);
      });
      tone(c, 1568, t + 0.6, 0.6, "sine", 0.18);
      break;
    case "bell":
      [523.25, 659.25, 783.99, 1046.5].forEach((f, i) => tone(c, f, t + i * 0.09, 1.2 - i * 0.15, "sine", 0.16));
      break;
    case "alarm":
    default:
      startAlarmLoop(10000);
  }
}

export function startAlarmLoop(durationMs = 15000) {
  const c = audioContext();
  if (!c) return;
  stopAlarm();
  let stopped = false;
  const started = performance.now();
  const tick = () => {
    if (stopped || performance.now() - started > durationMs) return;
    const t = c.currentTime;
    // Classic J.A.R.V.I.S.-style bright bell pattern
    [0, 0.14, 0.28].forEach((d, i) => {
      tone(c, i === 1 ? 1318.5 : 1046.5, t + d, 0.22, "triangle", 0.26);
      tone(c, i === 1 ? 2637 : 2093, t + d, 0.12, "sine", 0.08);
    });
    setTimeout(tick, 900);
  };
  tick();
  alarmHandle = {
    stop: () => {
      stopped = true;
    },
  };
}

export function stopAlarm() {
  alarmHandle?.stop();
  alarmHandle = null;
}
