"use client";
import { useMemo, useState, type DragEvent } from "react";
import { ChevronLeft, ChevronRight, GripVertical, Trash2, Clock, Plus, Wand2, Loader2, AlertTriangle, CalendarPlus } from "lucide-react";
import { useZ, api, type CalEvent, type Task } from "@/lib/store";
import { cn, Modal, inputCls, btnDark, btnLight } from "@/components/ui";
import { WEEKDAYS, MONTHS, dayKey, fmtTime, toLocalInput } from "@/lib/nlp";
import { formatTime12, hourGutterLabel } from "@/lib/time";

type Mode = "day" | "week" | "month";
const HOUR_H = 44;

function startOfWeek(d: Date) {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7));
  return x;
}

export function CalendarView() {
  const { events, tasks, create, update, remove, toast } = useZ();
  const [mode, setMode] = useState<Mode>("week");
  const [cursor, setCursor] = useState(() => new Date());
  const [editing, setEditing] = useState<Partial<CalEvent> | null>(null);
  const [plotText, setPlotText] = useState("");
  const [plotting, setPlotting] = useState(false);
  const [plotNote, setPlotNote] = useState<{ tone: "ok" | "warn"; text: string } | null>(null);
  const unscheduled = useMemo(() => tasks.filter((t) => t.status !== "done" && !t.archived && !t.scheduledStart), [tasks]);

  const shift = (n: number) => {
    const d = new Date(cursor);
    if (mode === "month") d.setMonth(d.getMonth() + n);
    else if (mode === "week") d.setDate(d.getDate() + n * 7);
    else d.setDate(d.getDate() + n);
    setCursor(d);
  };

  const onDragTask = (e: DragEvent, id: number) => {
    e.dataTransfer.setData("text/task-id", String(id));
    e.dataTransfer.effectAllowed = "copyMove";
  };
  const onDragEvent = (e: DragEvent, id: number) => {
    e.dataTransfer.setData("text/event-id", String(id));
    e.dataTransfer.effectAllowed = "move";
    e.stopPropagation();
  };

  const dropAt = async (e: DragEvent, when: Date, keepTime: boolean) => {
    e.preventDefault();
    const taskId = Number(e.dataTransfer.getData("text/task-id"));
    const eventId = Number(e.dataTransfer.getData("text/event-id"));
    if (taskId) {
      const t = tasks.find((x) => x.id === taskId);
      if (!t) return;
      const start = new Date(when);
      if (keepTime) start.setHours(10, 0, 0, 0);
      const end = new Date(start.getTime() + 3600000);
      await create("events", { title: t.title, startAt: start.toISOString(), endAt: end.toISOString(), taskId: t.id });
      await update("tasks", t.id, { status: "scheduled", scheduledStart: start.toISOString(), scheduledEnd: end.toISOString(), dueAt: t.dueAt ?? start.toISOString() });
      toast("Task scheduled", `${t.title} · ${formatTime12(start)}`, "success");
    } else if (eventId) {
      const ev = events.find((x) => x.id === eventId);
      if (!ev) return;
      const oldStart = new Date(ev.startAt);
      const dur = new Date(ev.endAt).getTime() - oldStart.getTime();
      const start = new Date(when);
      if (keepTime) start.setHours(oldStart.getHours(), oldStart.getMinutes(), 0, 0);
      await update("events", ev.id, { startAt: start.toISOString(), endAt: new Date(start.getTime() + dur).toISOString() });
      if (ev.taskId) await update("tasks", ev.taskId, { scheduledStart: start.toISOString(), scheduledEnd: new Date(start.getTime() + dur).toISOString() });
    }
  };

  const { documents, setView } = useZ();
  const saveEvent = async () => {
    if (!editing?.title?.trim() || !editing.startAt) return;
    const start = new Date(editing.startAt);
    const end = editing.endAt ? new Date(editing.endAt) : new Date(start.getTime() + 3600000);
    const patch = {
      title: editing.title.trim(),
      startAt: start.toISOString(),
      endAt: end.toISOString(),
      notes: editing.notes ?? "",
      prepMinutes: Number(editing.prepMinutes ?? 0),
      travelMinutes: Number(editing.travelMinutes ?? 0),
      linkedDocId: editing.linkedDocId ? Number(editing.linkedDocId) : null,
    };
    if (editing.id) await update("events", editing.id, patch);
    else await create("events", patch);
    setEditing(null);
  };
  const deleteEvent = async () => {
    if (!editing?.id) return;
    const ev = events.find((x) => x.id === editing.id);
    await remove("events", editing.id);
    if (ev?.taskId) await update("tasks", ev.taskId, { status: "planned", scheduledStart: null, scheduledEnd: null });
    setEditing(null);
  };

  const title = mode === "month" ? `${MONTHS[cursor.getMonth()]} ${cursor.getFullYear()}` : mode === "week" ? `Week of ${startOfWeek(cursor).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}` : cursor.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" });

  const days = useMemo(() => {
    if (mode === "day") return [new Date(new Date(cursor).setHours(0, 0, 0, 0))];
    const s = startOfWeek(cursor);
    return Array.from({ length: 7 }, (_, i) => new Date(s.getTime() + i * 86400000));
  }, [cursor, mode]);

  const monthCells = useMemo(() => {
    const first = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    const s = startOfWeek(first);
    return Array.from({ length: 42 }, (_, i) => new Date(s.getTime() + i * 86400000));
  }, [cursor]);

  const todayKey = dayKey(new Date());
  const now = new Date();

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[240px_1fr]">
      <aside className="rounded-3xl bg-white p-4 ring-1 ring-black/[0.03]">
        <h3 className="text-[14px] font-semibold">Unscheduled</h3>
        <p className="mt-0.5 text-[11px] text-zinc-500">Drag onto the calendar to time-block.</p>
        <div className="scroll-thin mt-3 max-h-[60vh] space-y-1.5 overflow-y-auto">
          {unscheduled.map((t: Task) => (
            <div key={t.id} draggable onDragStart={(e) => onDragTask(e, t.id)} className="flex cursor-grab items-center gap-2 rounded-xl bg-zinc-100 px-2 py-2 text-[12.5px] active:cursor-grabbing">
              <GripVertical size={13} className="text-zinc-400" />
              <span className="truncate">{t.title}</span>
              <span className="ml-auto text-[10px] text-zinc-400">{t.code}</span>
            </div>
          ))}
          {unscheduled.length === 0 && <div className="text-[12px] text-zinc-400">Everything is scheduled. Suspiciously organised.</div>}
        </div>
        <button onClick={() => setEditing({ title: "", startAt: new Date(new Date().setMinutes(0, 0, 0) + 3600000).toISOString(), endAt: new Date(new Date().setMinutes(0, 0, 0) + 7200000).toISOString() })} className={cn(btnDark, "mt-4 w-full")}>
          <Plus size={14} /> New event
        </button>
      </aside>

      <section className="rounded-3xl bg-white p-4 ring-1 ring-black/[0.03]">
        <form
          onSubmit={async (e) => {
            e.preventDefault();
            if (!plotText.trim() || plotting) return;
            setPlotting(true);
            try {
              const res = await api<{ label: string; resolution: string; conflicts: { id: number; label: string }[] }>("/api/ai/plot", {
                method: "POST",
                body: JSON.stringify({ text: plotText.trim(), now: new Date().toISOString() }),
              });
              await useZ.getState().load();
              setPlotText("");
              setPlotNote({ tone: res.conflicts.length ? "warn" : "ok", text: `${res.label} · ${res.resolution}` });
            } catch (err) {
              setPlotNote({ tone: "warn", text: err instanceof Error ? err.message : "Could not parse that sentence." });
            } finally {
              setPlotting(false);
            }
          }}
          className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 p-2 ring-1 ring-black/[0.05]"
        >
          <Wand2 size={14} className="ml-1 text-zinc-500" />
          <input value={plotText} onChange={(e) => setPlotText(e.target.value)} placeholder='Plot in plain English — "deep work on the thesis tomorrow 2-4pm"' className="min-w-[200px] flex-1 bg-transparent text-[12.5px] outline-none" />
          <button type="submit" disabled={plotting || !plotText.trim()} className="flex items-center gap-1.5 rounded-full bg-[#18181B] px-3 py-1.5 text-[11.5px] font-medium text-white disabled:opacity-40">
            {plotting ? <Loader2 size={12} className="animate-spin" /> : <CalendarPlus size={12} />} Plot
          </button>
        </form>
        {plotNote && (
          <div className={cn("mb-3 flex items-start gap-2 rounded-2xl px-3 py-2 text-[11.5px]", plotNote.tone === "warn" ? "bg-amber-50 text-amber-800" : "bg-emerald-50 text-emerald-700")}>
            {plotNote.tone === "warn" ? <AlertTriangle size={12} className="mt-0.5 shrink-0" /> : <Clock size={12} className="mt-0.5 shrink-0" />}
            <span className="flex-1">{plotNote.text}</span>
            <button onClick={() => setPlotNote(null)} className="opacity-60">×</button>
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <button onClick={() => shift(-1)} className="rounded-full p-1.5 hover:bg-zinc-100"><ChevronLeft size={16} /></button>
            <button onClick={() => shift(1)} className="rounded-full p-1.5 hover:bg-zinc-100"><ChevronRight size={16} /></button>
            <button onClick={() => setCursor(new Date())} className={btnLight + " !py-1.5 text-xs"}>Today</button>
            <h3 className="ml-2 text-[15px] font-semibold">{title}</h3>
          </div>
          <div className="flex rounded-full bg-zinc-100 p-1 text-[12px]">
            {(["day", "week", "month"] as Mode[]).map((m) => (
              <button key={m} onClick={() => setMode(m)} className={cn("rounded-full px-3 py-1 capitalize transition", mode === m ? "bg-[#18181B] text-white" : "text-zinc-600")}>
                {m}
              </button>
            ))}
          </div>
        </div>

        {mode === "month" ? (
          <div className="mt-4">
            <div className="grid grid-cols-7 text-center text-[11px] text-zinc-500">
              {WEEKDAYS.map((w) => <div key={w} className="pb-2">{w}</div>)}
            </div>
            <div className="grid grid-cols-7 gap-1">
              {monthCells.map((d) => {
                const k = dayKey(d);
                const inMonth = d.getMonth() === cursor.getMonth();
                const dayEvents = events.filter((e) => dayKey(e.startAt) === k);
                return (
                  <div key={k} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void dropAt(e, d, true)} onDoubleClick={() => setEditing({ title: "", startAt: new Date(d.setHours(10, 0, 0, 0)).toISOString(), endAt: new Date(d.getTime() + 3600000).toISOString() })} className={cn("min-h-[92px] rounded-2xl border border-zinc-100 p-1.5 transition hover:border-zinc-300", !inMonth && "opacity-40")}>
                    <div className={cn("mb-1 inline-flex h-6 w-6 items-center justify-center rounded-lg text-[11.5px]", k === todayKey ? "bg-[#18181B] font-semibold text-white" : "text-zinc-600")}>{d.getDate()}</div>
                    <div className="space-y-0.5">
                      {dayEvents.slice(0, 3).map((e) => (
                        <div key={e.id} draggable onDragStart={(ev) => onDragEvent(ev, e.id)} onClick={() => setEditing(e)} className="cursor-pointer truncate rounded-md px-1.5 py-0.5 text-[10.5px] text-white" style={{ background: e.color }}>
                          {fmtTime(e.startAt)} {e.title}
                        </div>
                      ))}
                      {dayEvents.length > 3 && <div className="px-1 text-[10px] text-zinc-500">+{dayEvents.length - 3} more</div>}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          <div className="scroll-thin mt-4 max-h-[68vh] overflow-auto rounded-2xl border border-zinc-100">
            <div className="grid" style={{ gridTemplateColumns: `56px repeat(${days.length}, minmax(0, 1fr))` }}>
              <div className="sticky top-0 z-10 bg-white" />
              {days.map((d) => (
                <div key={dayKey(d)} className="sticky top-0 z-10 border-b border-l border-zinc-100 bg-white px-2 py-2 text-center">
                  <div className="text-[11px] text-zinc-500">{WEEKDAYS[(d.getDay() + 6) % 7]}</div>
                  <div className={cn("mx-auto mt-0.5 flex h-7 w-7 items-center justify-center rounded-lg text-[13px] font-semibold", dayKey(d) === todayKey && "bg-[#18181B] text-white")}>{d.getDate()}</div>
                </div>
              ))}
              {Array.from({ length: 24 }, (_, h) => (
                <div key={`row-${h}`} className="contents">
                  <div className="relative border-t border-zinc-100 pr-2 text-right text-[10px] text-zinc-400" style={{ height: HOUR_H }}>
                    <span className="relative -top-2">{hourGutterLabel(h)}</span>
                  </div>
                  {days.map((d) => {
                    const slot = new Date(d);
                    slot.setHours(h, 0, 0, 0);
                    const isNowRow = dayKey(d) === todayKey && now.getHours() === h;
                    return (
                      <div key={`${dayKey(d)}-${h}`} onDragOver={(e) => e.preventDefault()} onDrop={(e) => void dropAt(e, slot, false)} onDoubleClick={() => setEditing({ title: "", startAt: slot.toISOString(), endAt: new Date(slot.getTime() + 3600000).toISOString() })} className={cn("relative border-l border-t border-zinc-100 transition hover:bg-zinc-50", h >= 9 && h < 18 && "bg-white", (h < 9 || h >= 18) && "bg-zinc-50/40")} style={{ height: HOUR_H }}>
                        {isNowRow && <div className="absolute left-0 right-0 z-10 h-0.5 bg-rose-500" style={{ top: (now.getMinutes() / 60) * HOUR_H }} />}
                        {h === 0 &&
                          events
                            .filter((e) => dayKey(e.startAt) === dayKey(d))
                            .map((e) => {
                              const s = new Date(e.startAt);
                              const en = new Date(e.endAt);
                              const top = (s.getHours() + s.getMinutes() / 60) * HOUR_H;
                              const height = Math.max(22, ((en.getTime() - s.getTime()) / 3600000) * HOUR_H - 2);
                              const hasBuffer = (e.prepMinutes ?? 0) > 0 || (e.travelMinutes ?? 0) > 0;
                              return (
                                <div key={e.id} draggable onDragStart={(ev) => onDragEvent(ev, e.id)} onClick={() => setEditing(e)} className="absolute left-1 right-1 z-20 cursor-pointer overflow-hidden rounded-xl px-2 py-1 text-white shadow-md transition hover:brightness-110" style={{ top, height, background: e.color }}>
                                  <div className="flex items-center justify-between gap-1">
                                    <div className="truncate text-[11px] font-semibold">{e.title}</div>
                                    {e.linkedDocId && (
                                      <span
                                        onClick={(evt) => {
                                          evt.stopPropagation();
                                          setView("documents");
                                        }}
                                        className="shrink-0 text-[9px] bg-white/20 px-1 rounded hover:bg-white/40"
                                        title="Open linked document"
                                      >
                                        Doc ↗
                                      </span>
                                    )}
                                  </div>
                                  <div className="flex items-center gap-1.5 text-[10px] opacity-80">
                                    <span>{fmtTime(s)} – {fmtTime(en)}</span>
                                    {hasBuffer && (
                                      <span className="bg-white/20 px-1 py-0.2 rounded text-[9px]">
                                        +{(e.prepMinutes ?? 0) + (e.travelMinutes ?? 0)}m prep
                                      </span>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                      </div>
                    );
                  })}
                </div>
              ))}
            </div>
          </div>
        )}
        <p className="mt-2 px-1 text-[11px] text-zinc-400">Double-click any slot to create an event · drag events or unscheduled tasks to reschedule.</p>
      </section>

      <Modal open={Boolean(editing)} onClose={() => setEditing(null)} title={editing?.id ? "Edit event" : "New event"} width="max-w-md">
        {editing && (
          <div className="space-y-3">
            <input autoFocus value={editing.title ?? ""} onChange={(e) => setEditing({ ...editing, title: e.target.value })} placeholder="Event title" className={inputCls} />
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs text-zinc-500">
                Start
                <input type="datetime-local" value={toLocalInput(editing.startAt ?? null)} onChange={(e) => setEditing({ ...editing, startAt: new Date(e.target.value).toISOString() })} className={inputCls + " mt-1"} />
                {editing.startAt && <span className="mt-0.5 block text-[10px] text-zinc-400">{formatTime12(editing.startAt)}</span>}
              </label>
              <label className="text-xs text-zinc-500">
                End
                <input type="datetime-local" value={toLocalInput(editing.endAt ?? null)} onChange={(e) => setEditing({ ...editing, endAt: new Date(e.target.value).toISOString() })} className={inputCls + " mt-1"} />
                {editing.endAt && <span className="mt-0.5 block text-[10px] text-zinc-400">{formatTime12(editing.endAt)}</span>}
              </label>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <label className="text-xs text-zinc-500">
                Prep Buffer
                <select
                  value={editing.prepMinutes ?? 0}
                  onChange={(e) => setEditing({ ...editing, prepMinutes: Number(e.target.value) })}
                  className={inputCls + " mt-1"}
                >
                  <option value={0}>No prep buffer</option>
                  <option value={10}>+10m prep</option>
                  <option value={15}>+15m prep buffer</option>
                  <option value={30}>+30m deep prep</option>
                </select>
              </label>
              <label className="text-xs text-zinc-500">
                Travel Buffer
                <select
                  value={editing.travelMinutes ?? 0}
                  onChange={(e) => setEditing({ ...editing, travelMinutes: Number(e.target.value) })}
                  className={inputCls + " mt-1"}
                >
                  <option value={0}>No travel</option>
                  <option value={15}>+15m commute</option>
                  <option value={30}>+30m transit</option>
                  <option value={60}>+60m travel</option>
                </select>
              </label>
            </div>
            <label className="text-xs text-zinc-500 block">
              Cross-Linked Document
              <select
                value={editing.linkedDocId ?? ""}
                onChange={(e) => setEditing({ ...editing, linkedDocId: e.target.value ? Number(e.target.value) : null })}
                className={inputCls + " mt-1"}
              >
                <option value="">No linked document</option>
                {documents.map((d) => (
                  <option key={d.id} value={d.id}>{d.title}</option>
                ))}
              </select>
            </label>
            <textarea value={editing.notes ?? ""} onChange={(e) => setEditing({ ...editing, notes: e.target.value })} placeholder="Notes" rows={2} className={inputCls} />
            <div className="flex items-center justify-between pt-1">
              {editing.id ? (
                <button onClick={() => void deleteEvent()} className="flex items-center gap-1 text-xs text-rose-500 hover:underline"><Trash2 size={13} /> Delete</button>
              ) : (
                <span className="flex items-center gap-1 text-xs text-zinc-400"><Clock size={12} /> 10-minute warning will be spoken</span>
              )}
              <div className="flex gap-2">
                <button onClick={() => setEditing(null)} className={btnLight}>Cancel</button>
                <button onClick={() => void saveEvent()} className={btnDark}>Save</button>
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}
