"use client";
import { useEffect, useMemo, useState, type DragEvent } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { Inbox, CheckCircle2, Layers, ChevronRight, ChevronLeft, ChevronUp, ChevronDown, ListChecks, Plus, CornerDownLeft, GripVertical, Check, Trash2, Calendar as CalIcon, Grid2x2, Wand2, Loader2, Zap, Repeat, Sparkles } from "lucide-react";
import { useZ, api, type Task } from "@/lib/store";
import { useNow, cn } from "@/components/ui";
import { AnalogWatch } from "@/components/AnalogWatch";
import { parseCapture, WEEKDAYS, MONTHS, fmtLongDate, dayKey, fmtDate } from "@/lib/nlp";
import { formatClock12, formatTime12, greetingFor, partOfDay } from "@/lib/time";

type Filter = "unplanned" | "planned" | "all";

function FilterList() {
  const { plannerFilter, set, tasks } = useZ();
  const unplanned = tasks.filter((t) => t.status === "unplanned" && !t.archived).length;
  const items: { id: Filter; label: string; icon: typeof Inbox; count?: number }[] = [
    { id: "unplanned", label: "Unplanned", icon: Inbox, count: unplanned },
    { id: "planned", label: "Planned", icon: CheckCircle2 },
    { id: "all", label: "All", icon: Layers },
  ];
  return (
    <div className="space-y-1">
      {items.map((it) => {
        const active = plannerFilter === it.id;
        return (
          <button key={it.id} onClick={() => set({ plannerFilter: it.id })} className={cn("flex w-full items-center gap-3 rounded-2xl px-3.5 py-2.5 text-[13.5px] transition", active ? "bg-zinc-100 font-medium text-zinc-900" : "text-zinc-600 hover:bg-zinc-50")}>
            <it.icon size={17} strokeWidth={1.8} />
            <span className="flex-1 text-left">{it.label}</span>
            {active && it.count !== undefined && <span className="rounded-md bg-white px-1.5 py-0.5 text-[11px] font-semibold text-zinc-700 ring-1 ring-black/[0.06]">{it.count}</span>}
            {active && <ChevronRight size={15} className="text-zinc-400" />}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Eisenhower matrix: urgency from due date proximity, importance from priority.
 * Clicking a quadrant filters the todo list to exactly those tasks.
 */
function PriorityMatrix() {
  const { tasks, set, toast } = useZ();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const open = tasks.filter((t) => t.status !== "done" && !t.archived);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 60000); return () => clearInterval(timer); }, []);
  const urgent = (t: Task) => (t.dueAt ? new Date(t.dueAt).getTime() - now < 48 * 3_600_000 : false);
  const important = (t: Task) => t.priority === "urgent" || t.priority === "high";
  const quadrants = [
    { id: "do", label: "Do now", hint: "urgent + important", filter: (t: Task) => urgent(t) && important(t), tone: "bg-[#18181B] text-white" },
    { id: "schedule", label: "Schedule", hint: "important, not urgent", filter: (t: Task) => !urgent(t) && important(t), tone: "bg-zinc-100 text-zinc-800" },
    { id: "delegate", label: "Delegate", hint: "urgent, not important", filter: (t: Task) => urgent(t) && !important(t), tone: "bg-zinc-100 text-zinc-800" },
    { id: "drop", label: "Reconsider", hint: "neither", filter: (t: Task) => !urgent(t) && !important(t), tone: "bg-zinc-50 text-zinc-600" },
  ];

  const autoBlock = async () => {
    setBusy(true);
    try {
      const res = await api<{ count: number }>("/api/tasks/autoblock", { method: "POST", body: JSON.stringify({ now: new Date().toISOString(), offsetMin: new Date().getTimezoneOffset() }) });
      await useZ.getState().load();
      toast("Time-blocked", `${res.count} task${res.count === 1 ? "" : "s"} scheduled into free slots — see the calendar.`, "success");
    } catch (e) {
      toast("Auto-block failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-3xl bg-white p-4 ring-1 ring-black/[0.04]">
      <div className="flex items-center justify-between">
        <h3 className="flex items-center gap-1.5 text-[12.5px] font-semibold"><Grid2x2 size={13} /> Priority matrix</h3>
        <button onClick={() => void autoBlock()} disabled={busy} className="flex items-center gap-1 rounded-full bg-[#18181B] px-2.5 py-1 text-[10.5px] font-medium text-white disabled:opacity-50">
          {busy ? <Loader2 size={10} className="animate-spin" /> : <Wand2 size={10} />} Auto-block
        </button>
      </div>
      <div className="mt-2 grid grid-cols-2 gap-1.5">
        {quadrants.map((q) => {
          const items = open.filter(q.filter);
          const active = picked === q.id;
          return (
            <button
              key={q.id}
              onClick={() => { setPicked(active ? null : q.id); set({ plannerFilter: "all" }); }}
              className={cn("rounded-2xl p-2.5 text-left transition", active ? "bg-[#18181B] text-white" : q.tone)}
              title={q.hint}
            >
              <div className="text-[10.5px] font-semibold">{q.label}</div>
              <div className={cn("text-[16px] font-bold leading-tight", active ? "text-white" : "")}>{items.length}</div>
              <div className={cn("truncate text-[9.5px]", active ? "text-zinc-300" : "text-zinc-500")}>{items[0]?.title ?? "clear"}</div>
            </button>
          );
        })}
      </div>
      {picked && (
        <div className="mt-2 space-y-1">
          {open.filter(quadrants.find((q) => q.id === picked)!.filter).slice(0, 3).map((t) => (
            <div key={t.id} className="flex items-center gap-1.5 rounded-lg bg-zinc-50 px-2 py-1 text-[10.5px]">
              <span className="truncate">{t.title}</span>
              <span className="ml-auto shrink-0 text-zinc-400">{t.estMinutes}m</span>
            </div>
          ))}
        </div>
      )}
      <p className="mt-1.5 text-[9.5px] leading-snug text-zinc-400">Urgency = due within 48h · importance = high or urgent priority.</p>
    </div>
  );
}

function ClockCard() {
  const now = useNow(200);
  return (
    <div className="flex items-center gap-4 rounded-3xl bg-gradient-to-br from-white to-zinc-100 p-4 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.3)] ring-1 ring-black/[0.04]">
      <AnalogWatch now={now} size={132} />
      <div className="ml-auto min-w-0 pr-1 text-right">
        <div className="text-[26px] font-bold leading-none tracking-tight tabular-nums">{formatClock12(now, false)}</div>
        <div className="mt-1 text-[12px] tabular-nums text-zinc-500">{formatClock12(now, true)}</div>
        <div className="mt-1 truncate text-[12.5px] text-zinc-600">{fmtLongDate(now)}</div>
        <div className="mt-0.5 text-[10.5px] text-zinc-400">
          {greetingFor(now.getHours())} · {partOfDay(now.getHours())}
        </div>
      </div>
    </div>
  );
}

function MiniCalendar() {
  const { tasks, events, selectedDate, set } = useZ();
  const [cursor, setCursor] = useState(() => {
    const d = new Date();
    return new Date(d.getFullYear(), d.getMonth(), 1);
  });
  const today = dayKey(new Date());
  const busy = useMemo(() => {
    const s = new Set<string>();
    tasks.forEach((t) => {
      if (t.dueAt && t.status !== "done") s.add(dayKey(t.dueAt));
      if (t.scheduledStart) s.add(dayKey(t.scheduledStart));
    });
    events.forEach((e) => s.add(dayKey(e.startAt)));
    return s;
  }, [tasks, events]);
  const cells = useMemo(() => {
    const first = new Date(cursor);
    const offset = (first.getDay() + 6) % 7;
    const start = new Date(first);
    start.setDate(first.getDate() - offset);
    return Array.from({ length: 42 }, (_, i) => {
      const d = new Date(start);
      d.setDate(start.getDate() + i);
      return d;
    });
  }, [cursor]);
  const rows = cells.length / 7;
  const lastRowNeeded = cells.slice(35).some((d) => d.getMonth() === cursor.getMonth());
  const visible = lastRowNeeded ? cells : cells.slice(0, 35);
  return (
    <div>
      <div className="flex items-center justify-between px-1 pb-3">
        <span className="text-[13.5px] font-medium">
          {MONTHS[cursor.getMonth()]} {cursor.getFullYear()}
        </span>
        <div className="flex items-center gap-3 text-zinc-500">
          <button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))} className="hover:text-zinc-900">
            <ChevronLeft size={16} />
          </button>
          <button onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))} className="hover:text-zinc-900">
            <ChevronRight size={16} />
          </button>
        </div>
      </div>
      <div className="rounded-3xl bg-gradient-to-br from-white to-zinc-100 p-4 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.3)] ring-1 ring-black/[0.04]">
        <div className="grid grid-cols-7 text-center text-[11px] text-zinc-500">
          {WEEKDAYS.map((w) => (
            <div key={w} className="pb-2">
              {w}
            </div>
          ))}
        </div>
        <div className="grid grid-cols-7 gap-y-1 text-center text-[12.5px]" style={{ gridTemplateRows: `repeat(${lastRowNeeded ? rows : rows - 1}, minmax(0, 1fr))` }}>
          {visible.map((d) => {
            const k = dayKey(d);
            const inMonth = d.getMonth() === cursor.getMonth();
            const isToday = k === today;
            const isSel = k === selectedDate;
            const isBusy = busy.has(k);
            return (
              <button key={k} onClick={() => set({ selectedDate: k })} className={cn("mx-auto flex h-7 w-7 items-center justify-center rounded-lg transition", isToday ? "bg-[#18181B] font-semibold text-white" : isBusy && inMonth ? "bg-zinc-200/90 text-zinc-800" : inMonth ? "text-zinc-700 hover:bg-zinc-100" : "text-zinc-300", isSel && !isToday && "ring-2 ring-zinc-900/60")}>
                {d.getDate()}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}

function CaptureInput() {
  const { create, projects, toast } = useZ();
  const [value, setValue] = useState("");
  const [busy, setBusy] = useState(false);
  const parsed = value.trim() ? parseCapture(value) : null;
  const submit = async () => {
    if (!value.trim() || busy) return;
    const p = parseCapture(value);
    const project = p.projectName ? projects.find((x) => x.name.toLowerCase().includes(p.projectName!.toLowerCase())) : null;
    setBusy(true);
    try {
      await create("tasks", { title: p.title, dueAt: p.dueAt, priority: p.priority, status: p.dueAt ? "planned" : "unplanned", projectId: project?.id ?? null, reminder: p.reminder });
      setValue("");
      toast("Todo saved", p.dueAt ? `${p.title} · ${fmtDate(p.dueAt, { time: true })}` : p.title, "success");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div>
      <div className="flex items-center gap-2 rounded-2xl border border-zinc-200 bg-white px-3.5 py-2.5 focus-within:border-zinc-900">
        <Plus size={17} className="text-zinc-500" />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => e.key === "Enter" && void submit()}
          placeholder=""
          className="min-w-0 flex-1 bg-transparent text-[13.5px] outline-none"
          aria-label="Add todo"
        />
        {!value && (
          <span className="pointer-events-none absolute ml-7 flex items-center gap-1.5 text-[13px] text-zinc-500">
            Add todo, press <kbd className="rounded-md bg-zinc-100 px-1.5 py-0.5 text-[10px] ring-1 ring-black/[0.06]"><CornerDownLeft size={10} className="inline" /></kbd> ENTER to save
          </span>
        )}
      </div>
      {parsed && (parsed.dueAt || parsed.priority !== "medium" || parsed.projectName) && (
        <div className="mt-1.5 flex flex-wrap gap-1.5 px-1 text-[10.5px] text-zinc-500">
          {parsed.dueAt && <span className="rounded-full bg-zinc-100 px-2 py-0.5">📅 {fmtDate(parsed.dueAt, { time: true })}</span>}
          {parsed.priority !== "medium" && <span className="rounded-full bg-zinc-100 px-2 py-0.5">⚡ {parsed.priority}</span>}
          {parsed.projectName && <span className="rounded-full bg-zinc-100 px-2 py-0.5"># {parsed.projectName}</span>}
          <span className="text-zinc-400">try: &quot;Call Susan tomorrow 3pm !high #marathon&quot;</span>
        </div>
      )}
    </div>
  );
}

function TodoRow({ task, onDragStart }: { task: Task; onDragStart: (e: DragEvent, id: number) => void }) {
  const { update, remove, projects } = useZ();
  const done = task.status === "done";
  const project = projects.find((p) => p.id === task.projectId);
  const overdue = !done && task.dueAt && new Date(task.dueAt) < new Date();
  return (
    <motion.div layout initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, height: 0 }} draggable onDragStart={(e) => onDragStart(e as unknown as DragEvent, task.id)} className="group flex items-center gap-2 rounded-2xl bg-zinc-100/80 px-2 py-2 hover:bg-zinc-100">
      <GripVertical size={15} className="cursor-grab text-zinc-400" />
      <button onClick={() => update("tasks", task.id, { status: done ? "unplanned" : "done" })} className={cn("flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-[12px] font-medium ring-1 transition", done ? "bg-[#18181B] text-white ring-black" : "bg-white text-zinc-800 ring-black/[0.08] hover:ring-black/30")} title={done ? "Reopen" : "Complete"}>
        <Check size={13} className={cn(done ? "text-white" : "text-zinc-500")} />
        {task.code}
      </button>
      <span className={cn("min-w-0 flex-1 truncate text-[13px]", done && "text-zinc-400 line-through")}>{task.title}</span>
      {project && <span className="hidden rounded-full bg-white px-2 py-0.5 text-[10px] text-zinc-500 ring-1 ring-black/[0.05] md:inline">{project.name}</span>}
      {task.dueAt && <span className={cn("flex items-center gap-1 text-[10.5px]", overdue ? "text-rose-500" : "text-zinc-500")}><CalIcon size={10} />{fmtDate(task.dueAt)}</span>}
      {task.recurrence !== "none" && <span title={`Repeats ${task.recurrence}`}><Repeat size={10} className="text-zinc-400" /></span>}
      {task.dependsOn.length > 0 && <span title="Blocked by another task"><Zap size={10} className="text-amber-500" /></span>}
      {task.subtasks.length > 0 && <span className="rounded-full bg-white px-1.5 py-0.5 text-[9.5px] text-zinc-500 ring-1 ring-black/[0.05]">{task.subtasks.filter((x) => x.done).length}/{task.subtasks.length}</span>}
      <span className={cn("h-1.5 w-1.5 rounded-full", task.priority === "urgent" ? "bg-rose-500" : task.priority === "high" ? "bg-zinc-900" : task.priority === "low" ? "bg-zinc-300" : "bg-zinc-400")} title={task.priority} />
      <button
        onClick={async () => {
          const res = await api<{ subtasks: Task["subtasks"] }>("/api/ai/subtasks", { method: "POST", body: JSON.stringify({ taskId: task.id }) });
          await useZ.getState().load();
          useZ.getState().toast("Sub-tasks", `${res.subtasks.length} checklist items on “${task.title}”.`, "success");
        }}
        className="text-zinc-400 opacity-0 transition hover:text-zinc-900 group-hover:opacity-100"
        title="Generate sub-tasks"
      >
        <Sparkles size={13} />
      </button>
      <button onClick={() => remove("tasks", task.id)} className="text-zinc-400 opacity-0 transition hover:text-rose-500 group-hover:opacity-100">
        <Trash2 size={13} />
      </button>
    </motion.div>
  );
}

function Accordion({ title, status, items, defaultOpen, onDropTask, onDragStart, subgroup }: { title: string; status: Task["status"]; items: Task[]; defaultOpen: boolean; onDropTask: (id: number, status: Task["status"]) => void; onDragStart: (e: DragEvent, id: number) => void; subgroup?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const [over, setOver] = useState(false);
  const projects = useZ((s) => s.projects);
  const groups = useMemo(() => {
    if (!subgroup) return [{ label: "", items }];
    const withP = items.filter((t) => t.projectId);
    const without = items.filter((t) => !t.projectId);
    const byProject = new Map<number, Task[]>();
    withP.forEach((t) => byProject.set(t.projectId!, [...(byProject.get(t.projectId!) ?? []), t]));
    const out = [...byProject.entries()].map(([pid, list]) => ({ label: projects.find((p) => p.id === pid)?.name ?? "Project", items: list }));
    if (without.length) out.push({ label: "Without Project", items: without });
    return out;
  }, [items, subgroup, projects]);
  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const id = Number(e.dataTransfer.getData("text/task-id"));
        if (id) onDropTask(id, status);
      }}
      className={cn("rounded-2xl transition", over && "bg-zinc-100 ring-2 ring-dashed ring-zinc-400")}
    >
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-2 px-2 py-2 text-[13.5px] text-zinc-800">
        {open ? <ChevronUp size={15} className="text-zinc-500" /> : <ChevronDown size={15} className="text-zinc-500" />}
        <span className="font-medium">{title}</span>
        <span className={cn("rounded-md px-1.5 py-0.5 text-[11px] font-semibold", items.length ? "bg-zinc-100 text-zinc-700" : "text-zinc-400")}>{items.length}</span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: "auto", opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <div className="space-y-1.5 px-1 pb-2">
              {groups.map((g) => (
                <div key={g.label || "all"}>
                  {g.label && <div className="px-1 pb-1.5 pt-2 text-[12.5px] text-zinc-600">{g.label}</div>}
                  <div className="space-y-1.5">
                    <AnimatePresence>
                      {g.items.map((t) => (
                        <TodoRow key={t.id} task={t} onDragStart={onDragStart} />
                      ))}
                    </AnimatePresence>
                  </div>
                </div>
              ))}
              {items.length === 0 && <div className="px-2 py-1 text-[12px] text-zinc-400">Nothing here. Drop a todo to move it.</div>}
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export function PlannerView() {
  const { tasks, plannerFilter, update, selectedDate } = useZ();
  const live = tasks.filter((t) => !t.archived);
  const by = (s: Task["status"]) => live.filter((t) => t.status === s).sort((a, b) => a.sortOrder - b.sortOrder || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9"));
  const onDragStart = (e: DragEvent, id: number) => {
    e.dataTransfer.setData("text/task-id", String(id));
    e.dataTransfer.effectAllowed = "move";
  };
  const onDropTask = (id: number, status: Task["status"]) => {
    const t = tasks.find((x) => x.id === id);
    if (!t || t.status === status) return;
    const patch: Record<string, unknown> = { status };
    if (status === "scheduled" && !t.scheduledStart) {
      const d = new Date(`${selectedDate}T10:00:00`);
      patch.scheduledStart = d.toISOString();
      patch.scheduledEnd = new Date(d.getTime() + 3600000).toISOString();
      patch.dueAt = t.dueAt ?? d.toISOString();
    }
    void update("tasks", id, patch);
  };
  const show = (s: Task["status"]) => plannerFilter === "all" || (plannerFilter === "unplanned" && s === "unplanned") || (plannerFilter === "planned" && (s === "planned" || s === "scheduled")) || s === "done";
  const label: Record<Filter, string> = { unplanned: "Unplanned", planned: "Planned", all: "All" };
  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-[minmax(300px,380px)_1fr]">
      <section className="rounded-[28px] bg-white/70 p-4 ring-1 ring-black/[0.04]">
        <h2 className="px-1 pb-4 text-[19px] font-semibold tracking-tight">Planner</h2>
        <FilterList />
        <div className="mt-4">
          <PriorityMatrix />
        </div>
        <div className="mt-4">
          <ClockCard />
        </div>
        <div className="mt-5">
          <MiniCalendar />
        </div>
      </section>
      <section className="rounded-[28px] bg-white/70 p-4 ring-1 ring-black/[0.04]">
        <h2 className="px-1 pb-4 text-[19px] font-semibold tracking-tight">Todo&apos;s</h2>
        <div className="flex items-center gap-2 px-1 pb-4 text-[13.5px]">
          <ListChecks size={17} className="text-zinc-700" />
          <span className="text-zinc-600">ToDo</span>
          <span className="font-semibold">{label[plannerFilter]}</span>
          <span className="ml-auto text-[11px] text-zinc-400">Drop rows onto a group to move · {selectedDate} · {formatTime12(new Date())}</span>
        </div>
        <div className="relative">
          <CaptureInput />
        </div>
        <div className="mt-4 space-y-1">
          {show("unplanned") && <Accordion title="Unplanned" status="unplanned" items={by("unplanned")} defaultOpen={plannerFilter !== "planned"} onDropTask={onDropTask} onDragStart={onDragStart} subgroup />}
          {show("planned") && <Accordion title="Todo's" status="planned" items={by("planned")} defaultOpen={plannerFilter === "planned" || plannerFilter === "all"} onDropTask={onDropTask} onDragStart={onDragStart} />}
          {show("scheduled") && <Accordion title="Scheduled" status="scheduled" items={by("scheduled")} defaultOpen={plannerFilter === "planned"} onDropTask={onDropTask} onDragStart={onDragStart} />}
          <Accordion title="Done" status="done" items={by("done").slice(0, 12)} defaultOpen={false} onDropTask={onDropTask} onDragStart={onDragStart} />
        </div>
      </section>
    </div>
  );
}
