"use client";
import { audioContext } from "@/lib/audio";

export type VoiceEvent =
  | { type: "speaking"; value: boolean }
  | { type: "listening"; value: boolean; mode: "wake" | "ptt" | "off" }
  | { type: "interim"; text: string }
  | { type: "final"; text: string; source: "wake" | "ptt" }
  | { type: "wake" }
  | { type: "engine"; value: "edge" | "browser" }
  | { type: "barge" }
  | { type: "conversation"; value: boolean }
  | { type: "prefs"; }
  | { type: "error"; message: string };

type Listener = (e: VoiceEvent) => void;

/** Live speech session fed by streaming LLM tokens. */
export interface SpeechHandle {
  /** Append raw assistant text; complete clauses are synthesized immediately. */
  push(text: string): void;
  /** Flush the tail and resolve once all scheduled audio has finished. */
  end(): Promise<void>;
  /** Hard-stop playback and in-flight synthesis (barge-in). */
  cancel(): void;
  finished: Promise<void>;
}

interface RecResultLike {
  isFinal: boolean;
  0: { transcript: string; confidence: number };
  length: number;
}
interface RecEventLike {
  resultIndex: number;
  results: { length: number; [i: number]: RecResultLike };
}
interface RecLike {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  maxAlternatives: number;
  onresult: ((e: RecEventLike) => void) | null;
  onend: (() => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onstart: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

function createRecognition(): RecLike | null {
  if (typeof window === "undefined") return null;
  const W = window as unknown as { SpeechRecognition?: new () => RecLike; webkitSpeechRecognition?: new () => RecLike };
  const Ctor = W.SpeechRecognition || W.webkitSpeechRecognition;
  if (!Ctor) return null;
  const r = new Ctor();
  r.lang = "en-GB";
  r.maxAlternatives = 1;
  return r;
}

export interface VoicePrefs {
  engine: "edge" | "browser";
  voice: "en-GB-RyanNeural" | "en-GB-ThomasNeural";
  rate: number;
  wakeWordEnabled: boolean;
  bargeIn: boolean;
  language: string;
  turnEndMs: number;
}

const WAKE_RE = /\b(?:hey|ok|okay)?\s*(?:unyx|zorvex|zorvecks|zorvax|jarvis|sorvex|zorveks)\b[,.!?]?\s*/i;

function latexToSpeech(expression: string): string {
  let value = expression;
  // Resolve common nested-free forms repeatedly before removing remaining commands.
  for (let pass = 0; pass < 3; pass++) {
    value = value
      .replace(/\\frac\s*\{([^{}]+)\}\s*\{([^{}]+)\}/g, "$1 divided by $2")
      .replace(/\\sqrt\s*\{([^{}]+)\}/g, "the square root of $1")
      .replace(/\^\s*\{([^{}]+)\}/g, " to the power of $1")
      .replace(/_\s*\{([^{}]+)\}/g, " sub $1");
  }
  const commands: Record<string, string> = {
    alpha: "alpha", beta: "beta", gamma: "gamma", delta: "delta", theta: "theta", lambda: "lambda", mu: "mu", sigma: "sigma", omega: "omega",
    times: " times ", cdot: " times ", div: " divided by ", pm: " plus or minus ", leq: " less than or equal to ", geq: " greater than or equal to ",
    neq: " not equal to ", approx: " approximately ", infty: " infinity ", sum: " sum ", prod: " product ", int: " integral ", partial: " partial ",
    rightarrow: " implies ", leftarrow: " follows from ", iff: " if and only if ",
  };
  value = value
    .replace(/\\(?:begin|end)\s*\{[^}]+\}/g, " ")
    .replace(/\\([A-Za-z]+)/g, (_match, command: string) => commands[command] ?? " ")
    .replace(/\^\s*([A-Za-z0-9+-]+)/g, " to the power of $1")
    .replace(/_\s*([A-Za-z0-9+-]+)/g, " sub $1")
    .replace(/[{}]/g, " ");
  return value;
}

/** Converts formatted assistant output into natural text before any TTS request. */
export function sanitizeForSpeech(input: string): string {
  let text = input
    .replace(/```[\s\S]*?```/g, " Code example omitted from speech. ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|www\.)[^)]+\)/gi, "$1")
    .replace(/https?:\/\/[^\s<>]+|www\.[^\s<>]+/gi, " ")
    .replace(/\$\$([\s\S]*?)\$\$/g, (_match, expression: string) => ` ${latexToSpeech(expression)} `)
    .replace(/\\\[([\s\S]*?)\\\]/g, (_match, expression: string) => ` ${latexToSpeech(expression)} `)
    .replace(/\\\((.*?)\\\)/g, (_match, expression: string) => ` ${latexToSpeech(expression)} `)
    .replace(/\$([^$\n]+)\$/g, (_match, expression: string) => ` ${latexToSpeech(expression)} `)
    .replace(/`([^`]+)`/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s*/gm, "")
    .replace(/^\s*>+\s?/gm, "")
    .replace(/^\s*(?:[-*+] |\d+[.)]\s+)/gm, "")
    .replace(/\[\^?\d+\]/g, "")
    .replace(/[*_~]/g, "")
    .replace(/<[^>]+>/g, " ")
    .replace(/\|/g, ", ");
  text = latexToSpeech(text)
    .replace(/&(?:nbsp|amp|lt|gt|quot);/g, " ")
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,.;:!?]){2,}/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
  return text;
}

const ABBREVIATION = /(?:^|\s)(?:mr|mrs|ms|dr|prof|sr|jr|st|vs|etc|approx|fig|no|al|e\.g|i\.e)\.$/i;
const SENTENCE_END = /[.!?…]["')\]]*(?=\s|$)|\n{2,}/g;
const CLAUSE_END = /[,;:—–](?=\s)/g;

/**
 * Pulls the next speakable chunk out of a growing buffer.
 * The first chunk is deliberately short so audio can start almost immediately;
 * later chunks prefer full sentences for natural prosody.
 */
export function takeSpeechChunk(buffer: string, first: boolean, force: boolean): [string | null, string] {
  if (!buffer.trim()) return [null, force ? "" : buffer];
  const minLen = first ? 18 : 40;
  const softLimit = first ? 90 : 240;
  let cut = -1;

  SENTENCE_END.lastIndex = 0;
  for (let m = SENTENCE_END.exec(buffer); m; m = SENTENCE_END.exec(buffer)) {
    const end = m.index + m[0].length;
    if (ABBREVIATION.test(buffer.slice(0, m.index + 1))) continue;
    if (end >= minLen) {
      cut = end;
      break;
    }
  }

  if (cut === -1 && first) {
    CLAUSE_END.lastIndex = 0;
    for (let m = CLAUSE_END.exec(buffer); m; m = CLAUSE_END.exec(buffer)) {
      const end = m.index + m[0].length;
      if (end >= minLen && end <= softLimit) {
        cut = end;
        break;
      }
    }
  }

  if (cut === -1 && buffer.length > softLimit) {
    const space = buffer.lastIndexOf(" ", softLimit);
    if (space > minLen) cut = space + 1;
  }

  if (cut === -1) {
    if (!force) return [null, buffer];
    const tail = buffer.trim();
    return [tail || null, ""];
  }

  const chunk = buffer.slice(0, cut).trim();
  const rest = buffer.slice(cut);
  if (!chunk) return [null, force ? "" : rest];
  return [chunk, rest];
}

class VoiceEngine {
  prefs: VoicePrefs = { engine: "edge", voice: "en-GB-RyanNeural", rate: 1.06, wakeWordEnabled: true, bargeIn: true, language: "en-IN", turnEndMs: 650 };
  useGroqStt = false;
  private listeners = new Set<Listener>();
  private speaking = false;
  private conversation = false;
  private pendingFinal = "";
  private turnTimer: number | null = null;
  private lastSpoken = "";
  private lastSpokenAt = 0;
  private playbackWaiters = new Set<() => void>();
  private speakToken = 0;
  private audioEl: HTMLAudioElement | null = null;
  private analyser: AnalyserNode | null = null;
  private levelBuf: Uint8Array<ArrayBuffer> | null = null;
  private synthLevel = 0;
  private synthTimer: number | null = null;
  private wakeRec: RecLike | null = null;
  private wakeMode = false;
  private awaitingCommand = false;
  private awaitingTimer: number | null = null;
  private pttRec: RecLike | null = null;
  private pttActive = false;
  private pttFinal = "";
  private recorder: MediaRecorder | null = null;
  private recorderChunks: Blob[] = [];
  private micStream: MediaStream | null = null;
  private vadAnalyser: AnalyserNode | null = null;
  private vadTimer: number | null = null;
  private vadHot = 0;
  private noiseFloor = 0.01;
  private speakStartedAt = 0;
  private edgeFailures = 0;
  private sharedAnalyser: AnalyserNode | null = null;
  private nextStartTime = 0;
  private activeSources = new Set<AudioBufferSourceNode>();
  private revealTimers = new Set<number>();
  private fetchControllers = new Set<AbortController>();
  private synthSlots = 0;
  private slotWaiters: (() => void)[] = [];
  private finishCurrent: (() => void) | null = null;

  constructor() {
    if (typeof window !== "undefined") {
      try {
        const saved = localStorage.getItem("unyx.voice") ?? localStorage.getItem("zorvex.voice");
        if (saved) this.prefs = { ...this.prefs, ...(JSON.parse(saved) as Partial<VoicePrefs>) };
      } catch {
        /* ignore */
      }
    }
  }

  savePrefs(p: Partial<VoicePrefs>) {
    this.prefs = { ...this.prefs, ...p };
    if (this.wakeRec) this.wakeRec.lang = this.prefs.language;
    try {
      localStorage.setItem("unyx.voice", JSON.stringify(this.prefs));
    } catch {
      /* ignore */
    }
    // Mirror into the signed-in user's per-account vault (best effort).
    void fetch("/api/settings", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key: "UNYX_VOICE_PREFS", value: JSON.stringify(this.prefs) }),
    }).catch(() => undefined);
  }

  /**
   * Adopt server-side prefs after login/bootstrap. Server values win over the
   * localStorage cache; result is re-cached locally for offline starts.
   */
  adoptServerPrefs(p: Partial<VoicePrefs>) {
    this.prefs = { ...this.prefs, ...p };
    if (this.wakeRec) this.wakeRec.lang = this.prefs.language;
    try {
      localStorage.setItem("unyx.voice", JSON.stringify(this.prefs));
    } catch {
      /* ignore */
    }
    this.emit({ type: "prefs" });
  }

  on(l: Listener): () => void {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }
  private emit(e: VoiceEvent) {
    this.listeners.forEach((l) => l(e));
  }

  isSpeaking() {
    return this.speaking;
  }

  level(): number {
    if (!this.speaking) return 0;
    if (this.analyser && this.levelBuf) {
      this.analyser.getByteTimeDomainData(this.levelBuf);
      let sum = 0;
      for (let i = 0; i < this.levelBuf.length; i++) {
        const v = (this.levelBuf[i] - 128) / 128;
        sum += v * v;
      }
      return Math.min(1, Math.sqrt(sum / this.levelBuf.length) * 3.2);
    }
    return this.synthLevel;
  }

  // ---------- TTS (streaming, low latency) ----------

  /** One-shot speech. Internally uses the same streaming pipeline. */
  async speak(text: string): Promise<void> {
    const clean = sanitizeForSpeech(text);
    if (!clean) return;
    const session = this.beginSpeech();
    session.push(clean);
    await session.end();
  }

  private ensureAnalyser(c: AudioContext): AnalyserNode {
    if (!this.sharedAnalyser) {
      const analyser = c.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.7;
      analyser.connect(c.destination);
      this.sharedAnalyser = analyser;
    }
    this.analyser = this.sharedAnalyser;
    this.levelBuf = new Uint8Array(this.sharedAnalyser.fftSize) as Uint8Array<ArrayBuffer>;
    return this.sharedAnalyser;
  }

  private async acquireSlot(): Promise<void> {
    while (this.synthSlots >= 2) await new Promise<void>((resolve) => this.slotWaiters.push(resolve));
    this.synthSlots++;
  }

  private releaseSlot() {
    this.synthSlots = Math.max(0, this.synthSlots - 1);
    this.slotWaiters.shift()?.();
  }

  /** Fetch + decode one chunk. Returns an AudioBuffer, a Blob fallback, or null. */
  private async synthesize(text: string, token: number): Promise<AudioBuffer | Blob | null> {
    const clean = sanitizeForSpeech(text);
    if (!clean || this.prefs.engine !== "edge" || this.edgeFailures >= 3) return null;
    await this.acquireSlot();
    const ctrl = new AbortController();
    const timeout = window.setTimeout(() => ctrl.abort(), 4500);
    this.fetchControllers.add(ctrl);
    try {
      if (token !== this.speakToken) return null;
      const res = await fetch("/api/tts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: clean, voice: this.prefs.voice, rate: this.prefs.rate }),
        signal: ctrl.signal,
      });
      if (!res.ok) return null;
      const bytes = await res.arrayBuffer();
      if (bytes.byteLength < 200) return null;
      const c = audioContext();
      if (!c) return new Blob([bytes], { type: "audio/mpeg" });
      try {
        return await c.decodeAudioData(bytes.slice(0));
      } catch {
        return new Blob([bytes], { type: "audio/mpeg" });
      }
    } catch {
      return null;
    } finally {
      window.clearTimeout(timeout);
      this.fetchControllers.delete(ctrl);
      this.releaseSlot();
    }
  }

  /** Schedules a decoded chunk back-to-back with whatever is already queued. */
  private scheduleBuffer(buffer: AudioBuffer, token: number, onStart?: () => void): boolean {
    const c = audioContext();
    if (!c || c.state !== "running") return false;
    const analyser = this.ensureAnalyser(c);
    const source = c.createBufferSource();
    source.buffer = buffer;
    source.connect(analyser);
    const startAt = Math.max(c.currentTime + 0.03, this.nextStartTime);
    source.start(startAt);
    this.nextStartTime = startAt + buffer.duration;
    this.activeSources.add(source);
    source.onended = () => this.activeSources.delete(source);
    if (onStart) {
      const timer = window.setTimeout(
        () => {
          this.revealTimers.delete(timer);
          if (token === this.speakToken) onStart();
        },
        Math.max(0, (startAt - c.currentTime) * 1000),
      );
      this.revealTimers.add(timer);
    }
    return true;
  }

  /**
   * Opens a speech session that consumes streaming text. Each completed clause is
   * synthesized while later text is still being generated, so audio begins within
   * a few hundred milliseconds of the first tokens instead of after the full reply.
   */
  beginSpeech(opts: { onChunk?: (text: string) => void } = {}): SpeechHandle {
    this.stop();
    const token = ++this.speakToken;
    const c = audioContext();
    this.nextStartTime = c ? c.currentTime + 0.04 : 0;
    this.speaking = true;
    this.speakStartedAt = performance.now();
    this.emit({ type: "speaking", value: true });

    let buffer = "";
    let first = true;
    let closed = false;
    let announcedEngine = false;
    let chain: Promise<void> = Promise.resolve();
    let resolveFinished: () => void = () => undefined;
    const finished = new Promise<void>((resolve) => (resolveFinished = resolve));
    this.finishCurrent = resolveFinished;

    const settle = () => {
      this.lastSpokenAt = performance.now();
      if (token === this.speakToken && this.speaking) {
        this.speaking = false;
        this.emit({ type: "speaking", value: false });
      }
      resolveFinished();
    };

    const enqueue = (chunk: string) => {
      const reveal = () => {
        this.lastSpoken = sanitizeForSpeech(chunk).toLowerCase();
        this.lastSpokenAt = performance.now();
        opts.onChunk?.(chunk);
      };
      const audioPromise = this.synthesize(chunk, token);
      chain = chain.then(async () => {
        if (token !== this.speakToken) return;
        const audio = await audioPromise;
        if (token !== this.speakToken) return;
        if (audio instanceof AudioBuffer && this.scheduleBuffer(audio, token, reveal)) {
          this.edgeFailures = 0;
          if (!announcedEngine) {
            announcedEngine = true;
            this.emit({ type: "engine", value: "edge" });
          }
          return;
        }
        reveal();
        if (audio instanceof Blob) {
          await this.playBlob(audio, token);
          return;
        }
        if (!announcedEngine) {
          announcedEngine = true;
          this.edgeFailures++;
          this.emit({ type: "engine", value: "browser" });
        }
        await this.speakBrowser(sanitizeForSpeech(chunk), token);
      });
    };

    const flush = (force: boolean) => {
      for (;;) {
        const [chunk, rest] = takeSpeechChunk(buffer, first, force);
        buffer = rest;
        if (!chunk) break;
        first = false;
        enqueue(chunk);
      }
    };

    return {
      push: (text: string) => {
        if (closed || token !== this.speakToken) return;
        buffer += text;
        flush(false);
      },
      end: async () => {
        if (closed) return finished;
        closed = true;
        flush(true);
        await Promise.race([chain, finished]);
        const ctx = audioContext();
        if (token === this.speakToken && ctx && ctx.state === "running") {
          const remainMs = Math.max(0, (this.nextStartTime - ctx.currentTime) * 1000);
          if (remainMs > 0) {
            await new Promise<void>((resolve) => {
              const timer = window.setTimeout(() => {
                this.revealTimers.delete(timer);
                this.playbackWaiters.delete(resolve);
                resolve();
              }, remainMs);
              this.playbackWaiters.add(resolve);
              this.revealTimers.add(timer);
            });
          }
        }
        settle();
        return finished;
      },
      cancel: () => {
        if (token === this.speakToken) this.stop();
        else resolveFinished();
      },
      finished,
    };
  }

  /** Element playback fallback for browsers that cannot decode the MP3 chunk. */
  private playBlob(blob: Blob, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (token !== this.speakToken) return resolve();
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      audio.preload = "auto";
      this.audioEl = audio;
      const done = () => {
        this.playbackWaiters.delete(done);
        URL.revokeObjectURL(url);
        if (this.audioEl === audio) this.audioEl = null;
        resolve();
      };
      this.playbackWaiters.add(done);
      audio.onended = done;
      audio.onerror = done;
      audio.play().catch(done);
    });
  }

  private pickBrowserVoice(): SpeechSynthesisVoice | null {
    const voices = speechSynthesis.getVoices();
    const prefer = ["Google UK English Male", "Daniel", "Microsoft Ryan Online (Natural) - English (United Kingdom)", "Microsoft Thomas Online (Natural) - English (United Kingdom)", "Microsoft George", "Arthur", "Oliver"];
    for (const name of prefer) {
      const v = voices.find((x) => x.name.includes(name));
      if (v) return v;
    }
    return voices.find((v) => v.lang === "en-GB" && /male|daniel|ryan|george|arthur/i.test(v.name)) ?? voices.find((v) => v.lang === "en-GB") ?? voices.find((v) => v.lang.startsWith("en")) ?? null;
  }

  private speakBrowser(text: string, token: number): Promise<void> {
    return new Promise((resolve) => {
      if (typeof speechSynthesis === "undefined") return resolve();
      const run = () => {
        if (token !== this.speakToken) return resolve();
        const u = new SpeechSynthesisUtterance(text);
        const v = this.pickBrowserVoice();
        if (v) u.voice = v;
        u.lang = "en-GB";
        u.rate = this.prefs.rate;
        u.pitch = 0.92;
        this.synthLevel = 0.3;
        this.synthTimer = window.setInterval(() => {
          this.synthLevel = 0.25 + Math.random() * 0.55;
        }, 90);
        const finish = () => {
          this.playbackWaiters.delete(finish);
          if (this.synthTimer) window.clearInterval(this.synthTimer);
          this.synthTimer = null;
          this.synthLevel = 0;
          resolve();
        };
        this.playbackWaiters.add(finish);
        u.onend = finish;
        u.onerror = finish;
        speechSynthesis.speak(u);
      };
      if (speechSynthesis.getVoices().length === 0) {
        let fired = false;
        const handler = () => {
          if (fired) return;
          fired = true;
          speechSynthesis.removeEventListener("voiceschanged", handler);
          run();
        };
        speechSynthesis.addEventListener("voiceschanged", handler);
        setTimeout(handler, 400);
      } else run();
    });
  }

  /** Immediate, complete teardown of playback and pending synthesis (barge-in). */
  stop() {
    this.speakToken++;
    for (const source of this.activeSources) {
      try {
        source.onended = null;
        source.stop();
        source.disconnect();
      } catch {
        /* already finished */
      }
    }
    this.activeSources.clear();
    for (const timer of this.revealTimers) window.clearTimeout(timer);
    this.revealTimers.clear();
    for (const finish of this.playbackWaiters) finish();
    this.playbackWaiters.clear();
    for (const ctrl of this.fetchControllers) {
      try {
        ctrl.abort();
      } catch {
        /* ignore */
      }
    }
    this.fetchControllers.clear();
    const c = audioContext();
    this.nextStartTime = c ? c.currentTime : 0;
    if (this.audioEl) {
      try {
        this.audioEl.pause();
        this.audioEl.src = "";
      } catch {
        /* ignore */
      }
      this.audioEl = null;
    }
    if (typeof speechSynthesis !== "undefined") speechSynthesis.cancel();
    if (this.synthTimer) window.clearInterval(this.synthTimer);
    this.synthTimer = null;
    this.synthLevel = 0;
    if (this.speaking) {
      this.speaking = false;
      this.emit({ type: "speaking", value: false });
    }
    this.finishCurrent?.();
    this.finishCurrent = null;
  }

  startConversation(): boolean {
    this.conversation = true;
    if (!this.startWakeWord()) { this.conversation = false; return false; }
    this.emit({ type: "conversation", value: true });
    return true;
  }

  isConversationActive() { return this.conversation; }

  endConversation() {
    this.stopWakeWord();
    this.bargeIn();
  }

  private isEcho(text: string): boolean {
    if (!this.lastSpoken || (!this.speaking && performance.now() - this.lastSpokenAt > 1200)) return false;
    const normalize = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N} ]/gu, "").replace(/\s+/g, " ").trim();
    const heard = normalize(text);
    return heard.length > 3 && normalize(this.lastSpoken).includes(heard);
  }

  private queueTurn(text: string) {
    if (/^(?:stop|cancel|quiet|shut up)[.!?]*$/i.test(text)) {
      this.pendingFinal = "";
      if (this.turnTimer) window.clearTimeout(this.turnTimer);
      this.bargeIn();
      return;
    }
    if (/^(?:end conversation|stop listening|goodbye)[.!?]*$/i.test(text)) {
      this.endConversation();
      return;
    }
    this.pendingFinal = `${this.pendingFinal} ${text}`.trim();
    if (this.turnTimer) window.clearTimeout(this.turnTimer);
    this.turnTimer = window.setTimeout(() => {
      const command = this.pendingFinal;
      this.pendingFinal = "";
      this.turnTimer = null;
      if (command && this.wakeMode) this.emit({ type: "final", text: command, source: "wake" });
    }, Math.max(300, Math.min(1500, this.prefs.turnEndMs)));
  }

  // ---------- Wake word loop ----------
  startWakeWord(): boolean {
    if (this.wakeMode) return true;
    const rec = createRecognition();
    if (!rec) {
      this.emit({ type: "error", message: "Speech recognition is not supported in this browser. Use Chrome or Edge for the wake-word loop." });
      return false;
    }
    this.wakeMode = true;
    rec.lang = this.prefs.language;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        const transcript = (res[0]?.transcript ?? "").trim();
        if (!transcript || this.isEcho(transcript)) continue;
        if (this.speaking && !this.prefs.bargeIn) continue;
        if (!res.isFinal) {
          if (this.turnTimer) window.clearTimeout(this.turnTimer);
          if (this.speaking && this.prefs.bargeIn && (this.conversation || WAKE_RE.test(transcript))) this.bargeIn();
          this.emit({ type: "interim", text: transcript });
          continue;
        }
        if (this.conversation) {
          if (this.speaking) this.bargeIn();
          this.queueTurn(transcript.replace(WAKE_RE, "").trim());
        } else this.handleWakeFinal(transcript);
      }
    };
    rec.onerror = (e) => {
      if (["not-allowed", "service-not-allowed", "audio-capture", "network"].includes(e.error)) {
        this.stopWakeWord();
        this.emit({ type: "error", message: e.error === "network" ? "Speech recognition lost its connection. Check your network, then restart voice conversation." : e.error === "audio-capture" ? "No microphone is available. Connect one and restart voice conversation." : "Microphone permission denied." });
        this.emit({ type: "listening", value: false, mode: "off" });
      }
    };
    rec.onend = () => {
      if (this.pendingFinal && this.wakeMode) this.queueTurn("");
      if (this.wakeMode && !this.pttActive) {
        setTimeout(() => {
          if (this.wakeMode && !this.pttActive) {
            try {
              rec.start();
            } catch {
              /* already started */
            }
          }
        }, 250);
      }
    };
    this.wakeRec = rec;
    try {
      rec.start();
    } catch {
      /* ignore */
    }
    void this.startVAD();
    this.emit({ type: "listening", value: true, mode: "wake" });
    return true;
  }

  private handleWakeFinal(transcript: string) {
    const lower = transcript.toLowerCase();
    if (this.awaitingCommand) {
      this.awaitingCommand = false;
      if (this.awaitingTimer) window.clearTimeout(this.awaitingTimer);
      this.emit({ type: "final", text: transcript.replace(WAKE_RE, "").trim() || transcript, source: "wake" });
      return;
    }
    const m = lower.match(WAKE_RE);
    if (!m || m.index === undefined) return;
    const command = transcript.slice(m.index + m[0].length).trim();
    if (this.speaking) this.bargeIn();
    if (command.length > 2) {
      this.emit({ type: "final", text: command, source: "wake" });
    } else {
      this.awaitingCommand = true;
      this.emit({ type: "wake" });
      this.awaitingTimer = window.setTimeout(() => {
        this.awaitingCommand = false;
      }, 9000);
    }
  }

  stopWakeWord() {
    this.wakeMode = false;
    this.conversation = false;
    this.awaitingCommand = false;
    this.pendingFinal = "";
    if (this.awaitingTimer) window.clearTimeout(this.awaitingTimer);
    if (this.turnTimer) window.clearTimeout(this.turnTimer);
    this.turnTimer = null;
    this.emit({ type: "conversation", value: false });
    try {
      this.wakeRec?.abort();
    } catch {
      /* ignore */
    }
    this.wakeRec = null;
    this.stopVAD();
    this.emit({ type: "listening", value: false, mode: "off" });
  }

  isWakeActive() {
    return this.wakeMode;
  }

  // ---------- Push to talk ----------
  async startPTT() {
    if (this.pttActive) return;
    this.pttActive = true;
    this.pendingFinal = "";
    if (this.turnTimer) window.clearTimeout(this.turnTimer);
    this.pttFinal = "";
    if (this.speaking) this.bargeIn();
    try {
      this.wakeRec?.abort();
    } catch {
      /* ignore */
    }
    this.emit({ type: "listening", value: true, mode: "ptt" });
    if (this.useGroqStt && typeof MediaRecorder !== "undefined") {
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
        if (!this.pttActive) { stream.getTracks().forEach((t) => t.stop()); return; }
        const mime = MediaRecorder.isTypeSupported("audio/webm;codecs=opus") ? "audio/webm;codecs=opus" : MediaRecorder.isTypeSupported("audio/mp4") ? "audio/mp4" : "";
        const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
        this.recorderChunks = [];
        rec.ondataavailable = (e) => {
          if (e.data.size > 0) this.recorderChunks.push(e.data);
        };
        rec.start(250);
        this.recorder = rec;
        return;
      } catch {
        this.recorder = null;
      }
    }
    if (!this.pttActive) return;
    const rec = createRecognition();
    if (!rec) {
      this.pttActive = false;
      this.emit({ type: "error", message: "Speech recognition unavailable." });
      this.emit({ type: "listening", value: false, mode: "off" });
      return;
    }
    rec.lang = this.prefs.language;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      let interim = "";
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const r = e.results[i];
        if (r.isFinal) this.pttFinal = `${this.pttFinal} ${r[0].transcript}`.trim();
        else interim += r[0].transcript;
      }
      this.emit({ type: "interim", text: `${this.pttFinal} ${interim}`.trim() });
    };
    rec.onerror = () => undefined;
    rec.onend = () => {
      if (this.pttActive) {
        try {
          rec.start();
        } catch {
          /* ignore */
        }
      }
    };
    this.pttRec = rec;
    try {
      rec.start();
    } catch {
      /* ignore */
    }
  }

  async stopPTT() {
    if (!this.pttActive) return;
    this.pttActive = false;
    this.emit({ type: "listening", value: this.wakeMode, mode: this.wakeMode ? "wake" : "off" });
    if (this.recorder) {
      const rec = this.recorder;
      this.recorder = null;
      await new Promise<void>((resolve) => {
        rec.onstop = () => resolve();
        try {
          rec.stop();
        } catch {
          resolve();
        }
      });
      rec.stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(this.recorderChunks, { type: rec.mimeType || "audio/webm" });
      this.recorderChunks = [];
      if (blob.size > 1500) {
        try {
          const form = new FormData();
          form.append("audio", blob, "speech.webm");
          const res = await fetch("/api/stt", { method: "POST", body: form });
          const data = (await res.json()) as { text?: string; error?: string };
          if (res.ok && data.text) this.emit({ type: "final", text: data.text, source: "ptt" });
          else if (data.error) this.emit({ type: "error", message: data.error });
        } catch (e) {
          this.emit({ type: "error", message: e instanceof Error ? e.message : "Transcription failed" });
        }
      }
    } else if (this.pttRec) {
      const rec = this.pttRec;
      this.pttRec = null;
      await new Promise<void>((resolve) => {
        const finish = () => resolve();
        rec.onend = finish;
        try {
          rec.stop();
        } catch {
          finish();
        }
        setTimeout(finish, 900);
      });
      const text = this.pttFinal.trim();
      if (text) this.emit({ type: "final", text, source: "ptt" });
    }
    if (this.wakeMode && this.wakeRec) {
      setTimeout(() => {
        try {
          this.wakeRec?.start();
        } catch {
          /* ignore */
        }
      }, 300);
    }
  }

  // ---------- VAD / barge-in ----------
  private async startVAD() {
    if (this.vadTimer || typeof navigator === "undefined" || !navigator.mediaDevices) return;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
      const c = audioContext();
      if (!c || !this.wakeMode) { stream.getTracks().forEach((t) => t.stop()); return; }
      const src = c.createMediaStreamSource(stream);
      const an = c.createAnalyser();
      an.fftSize = 1024;
      src.connect(an);
      this.micStream = stream;
      this.vadAnalyser = an;
      const buf = new Uint8Array(an.fftSize) as Uint8Array<ArrayBuffer>;
      this.vadTimer = window.setInterval(() => {
        if (!this.vadAnalyser) return;
        this.vadAnalyser.getByteTimeDomainData(buf);
        let sum = 0;
        for (let i = 0; i < buf.length; i++) {
          const v = (buf[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / buf.length);
        if (!this.speaking) this.noiseFloor = this.noiseFloor * 0.95 + rms * 0.05;
        const threshold = Math.max(0.045, this.noiseFloor * 3.5);
        if (this.speaking && this.prefs.bargeIn && performance.now() - this.speakStartedAt > 700) {
          this.vadHot = rms > threshold ? this.vadHot + 1 : Math.max(0, this.vadHot - 1);
          if (this.vadHot >= 4) {
            this.vadHot = 0;
            // Speech recognition confirms words before interrupting (avoids speaker echo).
          }
        } else this.vadHot = 0;
      }, 50);
    } catch {
      /* mic denied — recognition-based barge-in still works */
    }
  }

  private stopVAD() {
    if (this.vadTimer) window.clearInterval(this.vadTimer);
    this.vadTimer = null;
    this.micStream?.getTracks().forEach((t) => t.stop());
    this.micStream = null;
    this.vadAnalyser = null;
  }

  private bargeIn() {
    if (this.wakeMode && !this.conversation) {
      this.awaitingCommand = true;
      if (this.awaitingTimer) window.clearTimeout(this.awaitingTimer);
      this.awaitingTimer = window.setTimeout(() => { this.awaitingCommand = false; }, 9000);
    }
    this.stop();
    this.emit({ type: "barge" });
  }
}

let engine: VoiceEngine | null = null;
export function getVoice(): VoiceEngine {
  if (!engine) engine = new VoiceEngine();
  return engine;
}
