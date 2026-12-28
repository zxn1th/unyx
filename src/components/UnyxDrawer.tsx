"use client";
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import ReactMarkdown from "react-markdown";
import { X, Send, Mic, Square, Sparkles, Wrench, Link2, Camera, Aperture, Volume2, VolumeX, ChevronDown, Trash2, Copy, PencilLine, RefreshCw, Check, CircleDashed, CircleCheck, CircleX } from "lucide-react";
import { useZ, api, stopTurn, type Msg } from "@/lib/store";
import { cn } from "@/components/ui";
import { getVoice } from "@/lib/voice";
import { unlockAudio } from "@/lib/audio";

function Waveform({ speaking, listening, thinking }: { speaking: boolean; listening: boolean; thinking: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    let raf = 0;
    const bars = 42;
    const smooth = new Array(bars).fill(0.08) as number[];
    let t = 0;
    const draw = () => {
      const w = (canvas.width = canvas.clientWidth * devicePixelRatio);
      const h = (canvas.height = canvas.clientHeight * devicePixelRatio);
      ctx.clearRect(0, 0, w, h);
      const level = getVoice().level();
      t += 0.05;
      const gap = w / bars;
      for (let i = 0; i < bars; i++) {
        const center = Math.exp(-Math.pow((i - bars / 2) / (bars / 3.2), 2));
        let target: number;
        if (speaking) target = Math.max(0.08, level * (0.55 + Math.random() * 0.8) * (0.4 + center));
        else if (thinking) target = 0.12 + 0.18 * center * (0.5 + 0.5 * Math.sin(t * 2 + i * 0.5));
        else if (listening) target = 0.08 + 0.1 * center * (0.5 + 0.5 * Math.sin(t * 1.4 + i * 0.3));
        else target = 0.06 + 0.04 * center * (0.5 + 0.5 * Math.sin(t * 0.8 + i * 0.25));
        smooth[i] += (target - smooth[i]) * (speaking ? 0.45 : 0.12);
        const bh = Math.max(2 * devicePixelRatio, smooth[i] * h);
        const x = i * gap + gap * 0.25;
        ctx.fillStyle = speaking ? "#18181B" : listening ? "#10B981" : "#A1A1AA";
        const r = gap * 0.25;
        ctx.beginPath();
        ctx.roundRect(x, h / 2 - bh / 2, gap * 0.5, bh, r);
        ctx.fill();
      }
      raf = requestAnimationFrame(draw);
    };
    draw();
    return () => cancelAnimationFrame(raf);
  }, [speaking, listening, thinking]);
  return <canvas ref={ref} className="h-14 w-full" />;
}

function CameraPanel() {
  const { camera, set, sendMessage, toast } = useZ();
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    if (!camera) return;
    let cancelled = false;
    navigator.mediaDevices
      .getUserMedia({ video: { width: 640, height: 480, facingMode: "user" }, audio: false })
      .then((s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop());
          return;
        }
        streamRef.current = s;
        if (videoRef.current) {
          videoRef.current.srcObject = s;
          void videoRef.current.play();
        }
        setReady(true);
      })
      .catch((e) => {
        toast("Camera", e instanceof Error ? e.message : "Camera unavailable", "error");
        set({ camera: false });
      });
    return () => {
      cancelled = true;
      streamRef.current?.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
      setReady(false);
    };
  }, [camera, set, toast]);
  if (!camera) return null;
  const capture = (prompt: string) => {
    const v = videoRef.current;
    if (!v) return;
    const c = document.createElement("canvas");
    const scale = Math.min(1, 640 / (v.videoWidth || 640));
    c.width = (v.videoWidth || 640) * scale;
    c.height = (v.videoHeight || 480) * scale;
    c.getContext("2d")?.drawImage(v, 0, 0, c.width, c.height);
    const data = c.toDataURL("image/jpeg", 0.72);
    void sendMessage(prompt, { image: data });
  };
  return (
    <div className="mx-4 mt-3 overflow-hidden rounded-2xl bg-black ring-1 ring-black/10">
      <video ref={videoRef} muted playsInline className="aspect-video w-full object-cover" />
      <div className="flex items-center gap-2 p-2">
        <button disabled={!ready} onClick={() => capture("Describe what you see in this camera frame and point out anything noteworthy.")} className="flex flex-1 items-center justify-center gap-1.5 rounded-full bg-white px-3 py-1.5 text-[12px] font-medium text-zinc-900 disabled:opacity-50">
          <Aperture size={13} /> Capture & ask
        </button>
        <button disabled={!ready} onClick={() => capture("Read any text visible in this frame and summarise it.")} className="rounded-full bg-white/15 px-3 py-1.5 text-[12px] text-white disabled:opacity-50">
          Read text
        </button>
        <button onClick={() => set({ camera: false })} className="rounded-full bg-white/15 p-1.5 text-white">
          <X size={13} />
        </button>
      </div>
    </div>
  );
}

const PHASE_LABEL: Record<string, string> = {
  thinking: "Reading your workspace…",
  planning: "Choosing a strategy…",
  executing: "Running tools…",
  responding: "Responding…",
  done: "Finished",
};

function PlanTrace({ plan }: { plan: NonNullable<Msg["plan"]> }) {
  return (
    <div className="mt-2 rounded-xl bg-white/60 px-2.5 py-2 text-[10.5px] leading-relaxed ring-1 ring-black/[0.05]">
      <div className="mb-1 font-semibold uppercase tracking-wide text-zinc-400">{plan.title}</div>
      <ul className="space-y-0.5">
        {plan.steps.map((s, i) => {
          const Icon = s.state === "ok" ? CircleCheck : s.state === "failed" ? CircleX : CircleDashed;
          return (
            <li key={i} className="flex items-center gap-1.5" title={s.summary}>
              <Icon size={11} className={s.state === "ok" ? "text-emerald-600" : s.state === "failed" ? "text-rose-500" : "text-zinc-400"} />
              <span className="truncate text-zinc-600">{s.label}</span>
              {s.summary && <span className="ml-auto max-w-[50%] truncate text-[9.5px] text-zinc-400">{s.summary}</span>}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

function MessageActions({ m, isLast, onResend, onRegenerate }: { m: Msg; isLast: boolean; onResend: (text: string) => void; onRegenerate: () => void }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(m.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard unavailable */
    }
  };
  return (
    <div className="mt-1 flex items-center gap-1 opacity-0 transition group-hover:opacity-100">
      <button onClick={() => void copy()} className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white hover:text-zinc-700" title="Copy message">
        {copied ? <Check size={10} /> : <Copy size={10} />} {copied ? "Copied" : "Copy"}
      </button>
      {m.role === "user" && m.id > 0 && (
        <button onClick={() => onResend(m.content)} className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white hover:text-zinc-700" title="Put this text back in the composer">
          <PencilLine size={10} /> Edit
        </button>
      )}
      {m.role === "assistant" && isLast && m.id > 0 && (
        <button onClick={onRegenerate} className="flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white hover:text-zinc-700" title="Generate this reply again">
          <RefreshCw size={10} /> Regenerate
        </button>
      )}
    </div>
  );
}

export function UnyxDrawer() {
  const { drawerOpen, set, messages, thinking, speaking, streaming, listening, conversation, transcript, model, catalog, keyStatus, lastProvider, lastLatency, autoSpeak, sendMessage, regenerateLast, setModel, camera, toast } = useZ();
  const [input, setInput] = useState("");
  const [modelOpen, setModelOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const holding = useRef(false);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight, behavior: "smooth" });
  }, [messages, thinking, drawerOpen]);

  const send = () => {
    if (!input.trim()) return;
    unlockAudio();
    void sendMessage(input);
    setInput("");
  };
  const pttDown = () => {
    unlockAudio();
    holding.current = true;
    void getVoice().startPTT();
  };
  const pttUp = () => {
    if (!holding.current) return;
    holding.current = false;
    void getVoice().stopPTT();
  };
  const clearHistory = async () => {
    const ids = messages.filter((m) => m.id > 0).map((m) => m.id);
    set({ messages: [] });
    await Promise.all(ids.map((id) => api(`/api/data/messages/${id}`, { method: "DELETE" }).catch(() => undefined)));
    toast("Conversation cleared", "Memory store retained, naturally.");
  };
  const current = catalog.find((c) => c.id === model) ?? catalog[0];
  const available = (p: string) => p === "ollama" || keyStatus[p === "huggingface" ? "HF_TOKEN" : `${p.toUpperCase()}_API_KEY`];
  const quick = [
    "Run a deep academic research synthesis on...",
    "Create a structured study plan for...",
    "Quiz me on my latest study notes",
    "Start a 25-minute deep work sprint",
    "Analyze my weekly task efficiency",
  ];

  return (
    <>
      <AnimatePresence>
        {!drawerOpen && (
          <motion.button initial={{ scale: 0, opacity: 0 }} animate={{ scale: 1, opacity: 1 }} exit={{ scale: 0, opacity: 0 }} onClick={() => set({ drawerOpen: true })} className={cn("fixed bottom-6 right-6 z-[80] flex h-14 w-14 items-center justify-center rounded-full bg-[#18181B] text-white shadow-2xl shadow-black/30", (speaking || listening) && "pulse-ring")} title="Open Unyx">
            <Sparkles size={22} />
          </motion.button>
        )}
      </AnimatePresence>
      <AnimatePresence>
        {drawerOpen && (
          <motion.aside initial={{ x: 460, opacity: 0 }} animate={{ x: 0, opacity: 1 }} exit={{ x: 460, opacity: 0 }} transition={{ type: "spring", stiffness: 300, damping: 32 }} className="fixed bottom-3 right-3 top-3 z-[85] flex w-[min(440px,calc(100vw-24px))] flex-col overflow-hidden rounded-[28px] bg-white shadow-2xl shadow-black/25 ring-1 ring-black/5">
            <div className="flex items-center gap-3 border-b border-zinc-100 px-4 py-3">
              <div className={cn("relative flex h-10 w-10 items-center justify-center rounded-2xl bg-[#18181B] text-white", speaking && "pulse-ring")}>
                <Sparkles size={18} />
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-[15px] font-semibold leading-tight">Unyx</div>
                <div className="truncate text-[11px] text-zinc-500">{thinking ? "Thinking…" : speaking ? "Speaking…" : streaming ? "Responding…" : listening ? "Listening" : lastProvider ? `${lastProvider} · ${lastLatency}ms` : "Standing by."}</div>
              </div>
              <div className="relative">
                <button onClick={() => setModelOpen((o) => !o)} className="flex max-w-[150px] items-center gap-1 rounded-full bg-zinc-100 px-2.5 py-1.5 text-[11px] font-medium">
                  <span className="truncate">{current?.label ?? "Auto"}</span>
                  <ChevronDown size={12} />
                </button>
                {modelOpen && (
                  <div className="absolute right-0 top-9 z-20 w-64 rounded-2xl bg-[#18181B] p-1.5 text-white shadow-2xl" onMouseLeave={() => setModelOpen(false)}>
                    {catalog.map((c) => {
                      const ok = c.id === "auto" || available(c.provider);
                      return (
                        <button key={c.id} onClick={() => { setModel(c.id); setModelOpen(false); }} className={cn("flex w-full flex-col rounded-xl px-2.5 py-1.5 text-left hover:bg-white/10", model === c.id && "bg-white/10", !ok && "opacity-40")}>
                          <span className="text-[12px] font-medium">{c.label}{!ok && " · no key"}</span>
                          <span className="text-[10px] text-zinc-400">{c.hint}</span>
                        </button>
                      );
                    })}
                  </div>
                )}
              </div>
              <button onClick={() => set({ autoSpeak: !autoSpeak })} className={cn("rounded-full p-2", autoSpeak ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-500")} title={autoSpeak ? "Voice replies on" : "Voice replies off"}>
                {autoSpeak ? <Volume2 size={14} /> : <VolumeX size={14} />}
              </button>
              <button onClick={() => set({ drawerOpen: false })} className="rounded-full p-2 text-zinc-500 hover:bg-zinc-100">
                <X size={16} />
              </button>
            </div>

            <div className="px-4 pt-2">
              <Waveform speaking={speaking} listening={listening} thinking={thinking} />
              <div className="flex items-center justify-between text-[10.5px] text-zinc-400">
                <span>{transcript ? `“${transcript}”` : listening ? 'Say "Hey Unyx…" or hold Space' : "Hold Space / Alt+Z to talk"}</span>
                {(speaking || streaming) && (
                  <button onClick={() => stopTurn()} className="flex items-center gap-1 rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-700" title="Stop generating and speaking">
                    <Square size={9} /> Stop
                  </button>
                )}
              </div>
            </div>
            <CameraPanel />

            <div ref={listRef} className="scroll-thin flex-1 space-y-3 overflow-y-auto px-4 py-3">
              {messages.length === 0 && (
                <div className="rounded-2xl bg-zinc-50 p-4 text-[13px] text-zinc-600">
                  Good day. I have your tasks, calendar, alarms, documents and memory at hand — and a dry sense of humour on standby. Ask away.
                </div>
              )}
              {messages.map((m, mi) => {
                const isLastAssistant = m.role === "assistant" && !messages.slice(mi + 1).some((x) => x.role === "assistant");
                return (
                  <div key={m.id} className={cn("group flex", m.role === "user" ? "justify-end" : "justify-start")}>
                    <div className={cn("max-w-[88%] rounded-2xl px-3.5 py-2.5 text-[13px] leading-relaxed", m.role === "user" ? "rounded-br-md bg-[#18181B] text-white" : "rounded-bl-md bg-zinc-100 text-zinc-900")}>
                      {m.role === "user" ? <p className="whitespace-pre-wrap">{m.content}</p> : <div className="prose-z"><ReactMarkdown>{m.content}</ReactMarkdown></div>}
                      {m.pending && m.phase && (
                        <div className="mt-1.5 flex items-center gap-1.5 text-[10.5px] text-zinc-500">
                          <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" />
                          {PHASE_LABEL[m.phase] ?? m.phase}
                        </div>
                      )}
                      {m.plan && m.plan.steps.length > 0 && <PlanTrace plan={m.plan} />}
                      {m.toolCalls?.length > 0 && (
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {m.toolCalls.map((t, i) => (
                            <span key={i} title={JSON.stringify(t.args)} className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium", t.ok ? "bg-white text-zinc-700 ring-1 ring-black/[0.06]" : "bg-rose-50 text-rose-600")}>
                              <Wrench size={9} /> {t.name} · {t.summary}
                            </span>
                          ))}
                        </div>
                      )}
                      {m.citations?.length > 0 && (
                        <div className="mt-2 space-y-1">
                          {m.citations.slice(0, 6).map((c, i) => (
                            <a key={i} href={c.url} target="_blank" rel="noreferrer" className="flex items-center gap-1.5 truncate text-[11px] text-zinc-600 underline-offset-2 hover:underline">
                              <Link2 size={10} /> <span className="truncate">{c.title || c.url}</span>
                            </a>
                          ))}
                        </div>
                      )}
                      {m.role === "assistant" && m.provider && <div className="mt-1.5 text-[10px] text-zinc-400">{m.provider} · {m.model}</div>}
                      {m.id > 0 ? (
                        <div className={m.role === "user" ? "-mt-0.5 flex justify-end" : ""}>
                          <MessageActions
                            m={m}
                            isLast={!!isLastAssistant}
                            onResend={(text) => { setInput(text); }}
                            onRegenerate={() => void regenerateLast()}
                          />
                        </div>
                      ) : null}
                    </div>
                  </div>
                );
              })}
              {thinking && (
                <div className="flex justify-start">
                  <div className="flex items-center gap-2 rounded-2xl rounded-bl-md bg-zinc-100 px-3.5 py-3">
                    {[0, 1, 2].map((i) => (
                      <motion.span key={i} animate={{ opacity: [0.3, 1, 0.3] }} transition={{ repeat: Infinity, duration: 1.1, delay: i * 0.18 }} className="h-1.5 w-1.5 rounded-full bg-zinc-500" />
                    ))}
                    <span className="text-[10.5px] text-zinc-500">{PHASE_LABEL.thinking}</span>
                  </div>
                </div>
              )}
            </div>

            <div className="scroll-thin flex gap-1.5 overflow-x-auto px-4 pb-2">
              {quick.map((q) => (
                <button key={q} onClick={() => void sendMessage(q)} className="shrink-0 rounded-full bg-zinc-100 px-2.5 py-1 text-[11px] text-zinc-700 hover:bg-zinc-200">{q}</button>
              ))}
            </div>
            <div className="flex items-end gap-2 border-t border-zinc-100 p-3">
              <button onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); pttDown(); }} onPointerUp={pttUp} onPointerCancel={pttUp} onKeyDown={(e) => { if ((e.key === " " || e.key === "Enter") && !e.repeat) { e.preventDefault(); pttDown(); } }} onKeyUp={(e) => { if (e.key === " " || e.key === "Enter") pttUp(); }} className={cn("flex h-10 w-10 shrink-0 select-none items-center justify-center rounded-full transition", listening ? "bg-emerald-500 text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200")} title="Hold to talk">
                <Mic size={16} />
              </button>
              <button onClick={() => set({ camera: !camera })} className={cn("flex h-10 w-10 shrink-0 items-center justify-center rounded-full", camera ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-700 hover:bg-zinc-200")} title="Camera vision">
                <Camera size={16} />
              </button>
              <textarea
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    send();
                  }
                }}
                rows={1}
                placeholder="Message Unyx…"
                className="max-h-28 min-h-[40px] flex-1 resize-none rounded-2xl bg-zinc-100 px-3.5 py-2.5 text-[13px] outline-none focus:ring-2 focus:ring-zinc-900/10"
              />
              <button onClick={send} disabled={!input.trim() || thinking} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#18181B] text-white disabled:opacity-40">
                <Send size={15} />
              </button>
            </div>
            <div className="px-4 pb-2">
              <button aria-pressed={conversation} onClick={() => {
                unlockAudio();
                const voice = getVoice();
                if (voice.isConversationActive()) voice.endConversation();
                else voice.startConversation();
              }} className={cn("w-full rounded-xl px-3 py-2 text-xs font-medium", conversation ? "bg-emerald-100 text-emerald-900" : "bg-zinc-100 text-zinc-700")}>
                {conversation ? "End conversation" : "Start voice conversation"}
              </button>
              <p role="status" className="mt-1 text-center text-[11px] text-zinc-500">
                {conversation ? (speaking ? "Speaking · interrupt to change direction" : thinking || streaming ? "Thinking… · you can interrupt" : "Listening · no wake word needed") : "Hands-free conversation · say ‘stop listening’ to end"}
              </p>
            </div>
            <div className="flex items-center justify-between px-4 pb-2 text-[10px] text-zinc-400">
              <span>Enter to send · Shift+Enter newline</span>
              <button onClick={() => void clearHistory()} className="flex items-center gap-1 hover:text-zinc-700"><Trash2 size={10} /> Clear chat</button>
            </div>
          </motion.aside>
        )}
      </AnimatePresence>
    </>
  );
}
