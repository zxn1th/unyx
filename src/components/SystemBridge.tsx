"use client";
import { useEffect, useRef } from "react";
import { useZ, api, stopTurn, type Telemetry } from "@/lib/store";
import { getVoice } from "@/lib/voice";
import { playChime, startAlarmLoop, stopAlarm } from "@/lib/audio";

import { routeCommand } from "@/components/CommandCentre";
import type { MultiIntentResponse } from "@/app/api/kernel/multi-intent/route";

interface MonitorItem {
  kind: "alarm" | "timer" | "overdue" | "upcoming" | "telemetry" | "briefing";
  title: string;
  body: string;
  speech: string;
  sound: "alarm" | "timer" | "notify" | "none";
  id: string;
}
interface MonitorResponse {
  items: MonitorItem[];
  telemetry: Telemetry;
  unread: number;
  serverTime: string;
}

let voiceCommandEpoch = 0;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function SystemBridge() {
  const groqKey = useZ((s) => s.keyStatus.GROQ_API_KEY);
  const timers = useZ((s) => s.timers);
  const pollRef = useRef<(() => Promise<void>) | null>(null);

  // Fire a poll the moment the earliest running timer elapses (instead of waiting for the next 15s tick)
  useEffect(() => {
    const running = timers.filter((t) => t.status === "running" && t.endsAt);
    if (!running.length) return;
    const earliest = Math.min(...running.map((t) => new Date(t.endsAt as string).getTime()));
    const delay = Math.max(250, earliest - Date.now() + 400);
    if (delay > 6 * 60 * 60 * 1000) return;
    const id = setTimeout(() => void pollRef.current?.(), delay);
    return () => clearTimeout(id);
  }, [timers]);

  useEffect(() => {
    const v = getVoice();
    useZ.setState({ speakHook: (text: string) => void v.speak(text) });
    const off = v.on((e) => {
      const st = useZ.getState();
      switch (e.type) {
        case "conversation":
          st.set({ conversation: e.value });
          break;
        case "speaking":
          st.set({ speaking: e.value });
          break;
        case "listening":
          st.set({ listening: e.value, wakeWord: e.mode === "wake" ? e.value : e.mode === "off" ? false : st.wakeWord });
          break;
        case "interim":
          st.set({ transcript: e.text });
          break;
        case "final":
          st.set({ transcript: "" });
          stopTurn();
          const commandEpoch = ++voiceCommandEpoch;
          void (async () => {
            const intent = routeCommand(e.text);
            // Security lock: privileged commands never dispatch while locked.
            if (!st.securityUnlocked && intent.kind !== "ask") {
              st.set({ securityOpen: true, paletteOpen: false });
              return;
            }
            const spatialText = e.text.replace(/^(?:hey\s+)?unyx[,:\s]*/i, "").trim();
            if (st.spatialOpen && /^(spawn (cube|torus|knot|core|icosahedron)|wireframe (on|off)|rotate faster|stop rotation|scale (up|down)|add task .+|complete|delete|rename .+|mind ?map|model|orbit)$/i.test(spatialText)) {
              window.dispatchEvent(new CustomEvent("unyx:spatial-command", { detail: spatialText }));
              return;
            }
            let confirmation = "";
            switch (intent.kind) {
              case "multi-intent": {
                const res = await api<MultiIntentResponse>("/api/kernel/multi-intent", { method: "POST", body: JSON.stringify({ command: intent.text }) });
                await st.load();
                if (useZ.getState().securityUnlocked === false) return;
                {
                  const d = res.uiDirectives;
                  st.set({
                    paletteOpen: false,
                    ...(d.focusMinutes ? { focusMinutes: d.focusMinutes } : {}),
                    ...(d.openSpatial ? { spatialOpen: true, spatialMode: d.spatialMode ?? "model" } : {}),
                    ...(d.openFocus ? { focusOpen: true } : {}),
                  });
                  if (d.targetView) st.setView(d.targetView);
                }
                if (res.ok) playChime("success");
                else st.toast("Pipeline incomplete", res.vocalConfirmation, "error");
                confirmation = res.vocalConfirmation;
                break;
              }
              case "spatial":
                st.set({ [intent.target === "focus" ? "focusOpen" : "spatialOpen"]: true, paletteOpen: false });
                confirmation = intent.target === "focus" ? "Focus room ready." : "Spatial room ready.";
                break;
              case "focus":
                st.set({ focusOpen: true, focusMinutes: intent.minutes, paletteOpen: false });
                confirmation = `${intent.minutes} minutes ready. Begin when you are.`;
                break;
              case "module":
                st.setView(intent.target);
                confirmation = `${intent.target} open.`;
                break;
              case "autoblock": {
                const result = await api<{ count: number }>("/api/tasks/autoblock", { method: "POST", body: JSON.stringify({ now: new Date().toISOString(), offsetMin: new Date().getTimezoneOffset() }) });
                await st.load();
                confirmation = `${result.count} blocks scheduled.`;
                break;
              }
              case "plot": {
                const result = await api<{ label: string }>("/api/ai/plot", { method: "POST", body: JSON.stringify({ text: intent.text.replace(/^(schedule|plot|add to (my )?calendar|block out)\s+/i, ""), now: new Date().toISOString() }) });
                await st.load();
                if (useZ.getState().securityUnlocked === false) return;
                st.setView("calendar");
                st.toast("Event plotted", result.label, "success");
                confirmation = "Calendar updated.";
                break;
              }
              case "batch-complete-overdue": {
                const ids = st.tasks.filter((task) => !task.archived && task.status !== "done" && task.dueAt && new Date(task.dueAt).getTime() < Date.now()).map((task) => task.id);
                if (ids.length) {
                  await api("/api/tasks/batch", { method: "POST", body: JSON.stringify({ ids, action: "complete" }) });
                  await st.load();
                }
                confirmation = ids.length ? `${ids.length} overdue tasks closed.` : "Nothing overdue. Suspiciously efficient.";
                break;
              }
              case "ask":
                await st.sendMessage(e.text, { voice: true });
                return;
            }
            if (commandEpoch !== voiceCommandEpoch) return;
            const speech = v.beginSpeech({ onChunk: (chunk) => st.set({ transcript: chunk }) });
            speech.push(confirmation);
            await speech.end();
            st.set({ transcript: "" });
          })().catch((error: unknown) => {
            if (commandEpoch !== voiceCommandEpoch) return;
            st.toast("Command failed", error instanceof Error ? error.message : "Please try again.", "error");
            void v.speak("That failed. Please try again.");
          });
          break;
        case "barge":
          voiceCommandEpoch++;
          // The user started talking: cancel generation and playback at once.
          stopTurn();
          st.set({ thinking: false, streaming: false, transcript: "" });
          break;
        case "wake":
          playChime("tick");
          void v.speak("Yes?");
          break;
        case "engine":
          if (e.value === "browser") st.toast("Voice engine", "Edge neural voice unreachable — using the browser's British voice.", "info");
          break;
        case "error":
          st.toast("Voice", e.message, "error");
          break;
      }
    });
    return () => {
      off();
      useZ.setState({ speakHook: null });
    };
  }, []);

  useEffect(() => {
    getVoice().useGroqStt = Boolean(groqKey);
  }, [groqKey]);

  // Pre-open the neural voice socket and keep it warm so the first spoken
  // chunk of a reply starts without paying the TTS handshake cost.
  useEffect(() => {
    const warm = () => {
      if (getVoice().prefs.engine !== "edge") return;
      const voice = getVoice().prefs.voice;
      void fetch(`/api/tts?voice=${encodeURIComponent(voice)}`).catch(() => undefined);
    };
    warm();
    const id = setInterval(() => {
      if (document.visibilityState === "visible") warm();
    }, 120000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      try {
        const q = new URLSearchParams({ now: new Date().toISOString(), offsetMin: String(new Date().getTimezoneOffset()), tz: Intl.DateTimeFormat().resolvedOptions().timeZone });
        const data = await api<MonitorResponse>(`/api/monitor?${q.toString()}`);
        if (!active) return;
        const st = useZ.getState();
        st.set({ telemetry: data.telemetry });
        if (data.items.length) {
          const v = getVoice();
          for (const item of data.items) {
            const urgent = item.kind === "alarm" || item.kind === "timer" || item.kind === "briefing";
            // Deep Focus suppresses everything except alarms and timers.
            if (useZ.getState().suppressNotifications && !urgent) continue;
            st.toast(item.title, item.body, item.sound === "notify" ? "info" : "alarm");
            if (item.sound === "alarm") {
              startAlarmLoop(4500);
              await sleep(4600);
              stopAlarm();
            } else if (item.sound === "timer") {
              playChime("timer");
              await sleep(1300);
            } else if (item.sound === "notify") {
              playChime("notify");
              await sleep(500);
            }
            await v.speak(item.speech);
          }
          await st.load();
        } else {
          const localUnread = st.notifications.filter((n) => !n.read).length;
          if (data.unread !== localUnread) await st.load();
        }
      } catch {
        /* server unreachable — retry next tick */
      } finally {
        busy = false;
      }
    };
    pollRef.current = poll;
    void poll();
    const id = setInterval(poll, 15000);
    const onVisible = () => document.visibilityState === "visible" && void poll();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      active = false;
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);

  // Zero-latency Kernel SSE Event Bus (<10ms server-to-client event propagation)
  useEffect(() => {
    if (typeof EventSource === "undefined") return;
    const es = new EventSource("/api/kernel/bus");

    es.onmessage = (event) => {
      try {
        const payload = JSON.parse(event.data);
        const st = useZ.getState();
        if (payload.type === "spatial:sync") {
          {
            const mode: unknown = payload.transform?.mode;
            st.set({ spatialOpen: true, spatialMode: mode === "orbit" || mode === "mindmap" || mode === "model" ? mode : "model" });
          }
          void st.load();
        } else if (payload.type === "agent:progress") {
          if (payload.status === "completed") {
            st.toast("Unyx Agent", "Autonomous execution completed. Deliverable saved.", "success");
            playChime("success");
            void st.load();
          } else if (payload.status === "failed") {
            st.toast("Agent Error", "Autonomous execution failed.", "error");
          }
        } else if (payload.type?.startsWith("task:") || payload.type?.startsWith("document:")) {
          void st.load();
        } else if (payload.type === "iot:state") {
          st.set({
            iotDevices: st.iotDevices.map((d) =>
              d.id === payload.deviceId ? { ...d, state: { ...d.state, ...payload.state } } : d
            ),
          });
        }
      } catch {
        // Ping or non-JSON frame
      }
    };

    return () => {
      es.close();
    };
  }, []);

  // Bidirectional sync across tabs and surfaces: a state signature change is
  // broadcast, and remote peers reload so 2D, 3D and focus views agree instantly.
  useEffect(() => {
    if (typeof BroadcastChannel === "undefined") return;
    const channel = new BroadcastChannel("unyx-sync");
    let applyingRemote = false;
    const signature = (state: ReturnType<typeof useZ.getState>) =>
      [
        state.tasks.length,
        state.tasks[0]?.updatedAt ?? "",
        state.documents.length,
        state.documents[0]?.updatedAt ?? "",
        state.files.length,
        state.events.length,
        state.projects.length,
        state.goals.length,
        state.alarms.length,
        state.notifications.length,
      ].join("|");

    channel.onmessage = () => {
      applyingRemote = true;
      void useZ.getState().load().finally(() => {
        setTimeout(() => {
          applyingRemote = false;
        }, 500);
      });
    };
    const unsubscribe = useZ.subscribe((state, previous) => {
      if (applyingRemote) return;
      if (signature(state) === signature(previous)) return;
      try {
        channel.postMessage({ type: "mutate" });
      } catch {
        /* channel closed */
      }
    });
    return () => {
      unsubscribe();
      channel.close();
    };
  }, []);

  useEffect(() => {
    type Battery = { level: number; charging: boolean; addEventListener: (t: string, cb: () => void) => void; removeEventListener: (t: string, cb: () => void) => void };
    const nav = navigator as Navigator & { getBattery?: () => Promise<Battery> };
    if (!nav.getBattery) return;
    let battery: Battery | null = null;
    let warned = false;
    const check = () => {
      if (!battery) return;
      if (!battery.charging && battery.level <= 0.2 && !warned) {
        warned = true;
        const pct = Math.round(battery.level * 100);
        useZ.getState().toast("Battery low", `${pct}% remaining and discharging`, "alarm");
        playChime("notify");
        void getVoice().speak(`The battery is at ${pct} percent and falling. I would suggest a charger before your workstation does something dramatic.`);
      }
      if (battery.charging || battery.level > 0.3) warned = false;
    };
    nav.getBattery().then((b) => {
      battery = b;
      b.addEventListener("levelchange", check);
      b.addEventListener("chargingchange", check);
      check();
    }).catch(() => undefined);
    return () => {
      battery?.removeEventListener("levelchange", check);
      battery?.removeEventListener("chargingchange", check);
    };
  }, []);

  return null;
}
