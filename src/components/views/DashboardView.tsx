"use client";
import { useMemo, useState } from "react";
import { AnimatePresence, motion } from "framer-motion";
import { ResponsiveContainer, LineChart, Line, XAxis, Tooltip, YAxis } from "recharts";
import { Share2, MoreHorizontal, History, TrendingUp, Download, Pencil, Pin, Trash2, Bell, Plus, Gift, HeartPulse, Footprints, BookOpen, Code2, CheckSquare, ChevronDown, LayoutGrid, List, Target, Loader2, CheckCircle2, X, Check } from "lucide-react";
import { useZ, type Task, type Project } from "@/lib/store";
import { Card, Pill, Ring, Check as CheckBox, cn, inputCls } from "@/components/ui";
import { fmtDate } from "@/lib/nlp";
import { AnalogWatch } from "@/components/AnalogWatch";
import { formatAlarmTime, formatClock12, formatTime12, fmtFullDate, greetingFor, humanDuration, nextOccurrence, partOfDay } from "@/lib/time";
import { useNow } from "@/components/ui";

export function taskIcon(icon: string, size = 18) {
  const map: Record<string, typeof Gift> = { gift: Gift, health: HeartPulse, run: Footprints, book: BookOpen, code: Code2, check: CheckSquare };
  const Icon = map[icon] ?? CheckSquare;
  return <Icon size={size} />;
}

function OverallCard() {
  const stats = useZ((s) => s.stats);
  const setView = useZ((s) => s.setView);
  const toast = useZ((s) => s.toast);
  const share = async () => {
    const text = `Workspace summary · ${stats?.tasksDoneAllTime ?? 0} tasks completed · ${stats?.projects.inProgress ?? 0} projects in progress · ${stats?.projects.completed ?? 0} completed.`;
    try {
      await navigator.clipboard.writeText(text);
      toast("Copied to clipboard", text);
    } catch {
      toast("Share", text);
    }
  };
  const subs = [
    { label: "Projects", value: stats?.projects.total ?? 0, icon: <Target size={14} /> },
    { label: "In Progress", value: stats?.projects.inProgress ?? 0, icon: <Loader2 size={14} /> },
    { label: "Completed", value: stats?.projects.completed ?? 0, icon: <CheckCircle2 size={14} /> },
  ];
  return (
    <Card dark className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Overall Information</h3>
        <div className="flex items-center gap-1 text-zinc-400">
          <button onClick={share} className="rounded-full p-1.5 hover:bg-white/10 hover:text-white" title="Share">
            <Share2 size={15} />
          </button>
          <button onClick={() => setView("files")} className="rounded-full p-1.5 hover:bg-white/10 hover:text-white" title="File Handler">
            <MoreHorizontal size={16} />
          </button>
        </div>
      </div>
      <div className="mt-5 flex items-end gap-6">
        <div className="flex items-end gap-2">
          <span className="text-[44px] font-bold leading-none tracking-tight">{stats?.tasksDoneAllTime ?? 0}</span>
          <span className="pb-1 text-[11px] leading-tight text-zinc-400">
            Tasks done
            <br />
            for all time
          </span>
        </div>
        <div className="mb-1 h-8 w-px bg-white/15" />
        <div className="flex items-end gap-2">
          <span className="text-[30px] font-bold leading-none tracking-tight">{stats?.projects.stopped ?? 0}</span>
          <span className="pb-0.5 text-[11px] leading-tight text-zinc-400">
            projects are
            <br />
            stopped
          </span>
        </div>
      </div>
      <div className="mt-auto grid grid-cols-3 gap-2.5 pt-6">
        {subs.map((s) => (
          <button key={s.label} onClick={() => setView("tasks")} className="rounded-2xl bg-zinc-200 p-3 text-left text-zinc-900 transition hover:bg-white">
            <span className="flex h-7 w-7 items-center justify-center rounded-full border border-zinc-400 text-zinc-700">{s.icon}</span>
            <div className="mt-3 text-[22px] font-bold leading-none">{s.value}</div>
            <div className="mt-1 text-[11px] text-zinc-600">{s.label}</div>
          </button>
        ))}
      </div>
    </Card>
  );
}

function WeeklyCard() {
  const stats = useZ((s) => s.stats);
  const data = stats?.weekly ?? [];
  const change = stats?.weeklyChange ?? 0;
  const peakIdx = data.reduce((best, d, i) => (d.thisWeek > (data[best]?.thisWeek ?? -1) ? i : best), 0);
  return (
    <Card className="relative flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Weekly progress</h3>
        <History size={16} className="text-zinc-400" />
      </div>
      <div className="mt-1 flex items-center gap-4 text-[11px] text-zinc-500">
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-[#18181B]" /> This week
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-zinc-300" /> Last week
        </span>
      </div>
      <div className="relative mt-2 flex-1" style={{ minHeight: 140 }}>
        <motion.div initial={{ opacity: 0, y: 6 }} animate={{ opacity: 1, y: 0 }} transition={{ delay: 0.5 }} className="pointer-events-none absolute z-10 rounded-full bg-[#18181B] px-2 py-0.5 text-[10px] font-semibold text-white shadow" style={{ left: `${Math.min(84, Math.max(6, (peakIdx / 6) * 100 - 6))}%`, top: 2 }}>
          {change >= 0 ? "+" : ""}
          {change}%
        </motion.div>
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={data} margin={{ top: 22, right: 8, left: 8, bottom: 0 }}>
            <XAxis
              dataKey="day"
              axisLine={false}
              tickLine={false}
              interval={0}
              tick={(props: { x?: string | number; y?: string | number; index?: number; payload?: { value?: string | number } }) => {
                const today = data[props.index ?? -1]?.isToday;
                return (
                  <g transform={`translate(${Number(props.x ?? 0)},${Number(props.y ?? 0) + 6})`}>
                    {today && <circle r={10} fill="#18181B" />}
                    <text textAnchor="middle" dy={4} fontSize={11} fontWeight={600} fill={today ? "#fff" : "#71717A"}>
                      {props.payload?.value ?? ""}
                    </text>
                  </g>
                );
              }}
            />
            <YAxis hide domain={[0, "dataMax + 1"]} />
            <Tooltip
              cursor={{ stroke: "rgba(0,0,0,0.08)" }}
              content={({ active, payload }) =>
                active && payload?.length ? (
                  <div className="rounded-full bg-[#18181B] px-2.5 py-1 text-[11px] font-medium text-white shadow">
                    {payload[0]?.value} this week · {payload[1]?.value ?? 0} last week
                  </div>
                ) : null
              }
            />
            <Line type="monotone" dataKey="thisWeek" stroke="#18181B" strokeWidth={2.2} dot={false} activeDot={{ r: 4, fill: "#18181B" }} isAnimationActive />
            <Line type="monotone" dataKey="lastWeek" stroke="#A1A1AA" strokeWidth={1.8} dot={false} strokeDasharray="0" activeDot={{ r: 3, fill: "#A1A1AA" }} isAnimationActive />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </Card>
  );
}

function MonthCard() {
  const stats = useZ((s) => s.stats);
  const toast = useZ((s) => s.toast);
  const cats = stats?.month.categories ?? [];
  const pct = stats?.month.pct ?? 0;
  const change = stats?.month.change ?? 0;
  const rings = [
    { r: 42, stroke: "#18181B", value: Math.min(1, pct / 150) },
    { r: 33, stroke: "#52525B", value: (cats[0]?.pct ?? 0) / 100 },
    { r: 24, stroke: "#A1A1AA", value: (cats[1]?.pct ?? 0) / 100 },
  ];
  const download = () => {
    const a = document.createElement("a");
    a.href = `/api/report?month=${new Date().toISOString().slice(0, 7)}`;
    a.download = "";
    document.body.appendChild(a);
    a.click();
    a.remove();
    toast("Report exported", "Your monthly report is downloading.", "success");
  };
  const share = async () => {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/api/report?month=${new Date().toISOString().slice(0, 7)}`);
      toast("Report link copied");
    } catch {
      toast("Share unavailable");
    }
  };
  return (
    <Card className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Month progress</h3>
        <TrendingUp size={16} className="text-zinc-400" />
      </div>
      <div className="mt-0.5 text-[11px] text-zinc-500">
        {change >= 0 ? "+" : ""}
        {change}% compared to last month*
      </div>
      <div className="mt-3 flex flex-1 items-center gap-4">
        <ul className="space-y-2 text-[12px] text-zinc-700">
          {cats.map((c, i) => (
            <li key={c.name} className="flex items-center gap-2" title={`${c.done}/${c.total} done`}>
              <span className="h-2 w-2 rounded-full" style={{ background: ["#18181B", "#52525B", "#A1A1AA"][i] }} />
              {c.name}
            </li>
          ))}
        </ul>
        <div className="relative ml-auto mr-1 h-[104px] w-[104px]">
          <svg viewBox="0 0 104 104" className="h-full w-full -rotate-90">
            {rings.map((ring) => {
              const c = 2 * Math.PI * ring.r;
              return (
                <g key={ring.r}>
                  <circle cx={52} cy={52} r={ring.r} fill="none" stroke="rgba(0,0,0,0.08)" strokeWidth={6} />
                  <motion.circle cx={52} cy={52} r={ring.r} fill="none" stroke={ring.stroke} strokeWidth={6} strokeLinecap="round" strokeDasharray={c} initial={{ strokeDashoffset: c }} animate={{ strokeDashoffset: c * (1 - Math.max(0.02, Math.min(1, ring.value))) }} transition={{ duration: 1, ease: "easeOut" }} />
                </g>
              );
            })}
          </svg>
          <div className="absolute inset-0 flex items-center justify-center text-[13px] font-bold">{pct}%</div>
        </div>
      </div>
      <div className="mt-3 flex items-center gap-2">
        <button onClick={share} className="flex h-9 w-9 items-center justify-center rounded-full bg-[#18181B] text-white" title="Share report link">
          <Share2 size={14} />
        </button>
        <button onClick={download} className="flex flex-1 items-center justify-center gap-2 rounded-full border border-zinc-300 px-3 py-2 text-[12px] font-medium hover:bg-zinc-50">
          Download Report <Download size={13} />
        </button>
      </div>
    </Card>
  );
}

function WatchTile() {
  const now = useNow(200);
  const { alarms, events } = useZ();
  const nextAlarm = alarms
    .filter((a) => a.enabled)
    .map((a) => ({ a, at: nextOccurrence(a.time, a.days, now) }))
    .filter((x): x is { a: (typeof alarms)[number]; at: Date } => Boolean(x.at))
    .sort((x, y) => x.at.getTime() - y.at.getTime())[0];
  const nextEvent = events
    .filter((e) => new Date(e.endAt).getTime() > now.getTime())
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())[0];
  return (
    <Card className="flex flex-col md:col-span-2">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Local time</h3>
        <span className="text-[10.5px] uppercase tracking-[0.14em] text-zinc-400">12-hour</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-5">
        <AnalogWatch now={now} size={128} />
        <div className="min-w-0 flex-1">
          <div className="text-[30px] font-bold leading-none tracking-tight tabular-nums">{formatClock12(now, false)}</div>
          <div className="mt-1 text-[12px] tabular-nums text-zinc-500">{formatClock12(now, true)}</div>
          <div className="mt-1.5 text-[12.5px] text-zinc-700">{fmtFullDate(now)}</div>
          <div className="mt-0.5 text-[10.5px] text-zinc-400">{greetingFor(now.getHours())} · {partOfDay(now.getHours())}</div>
          <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10.5px]">
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-700">
              {nextAlarm ? `Alarm ${formatAlarmTime(nextAlarm.a.time)} · in ${humanDuration(nextAlarm.at.getTime() - now.getTime())}` : "No alarm armed"}
            </span>
            <span className="rounded-full bg-zinc-100 px-2 py-0.5 text-zinc-700">
              {nextEvent ? `Next · ${nextEvent.title} at ${formatTime12(nextEvent.startAt)}` : "Calendar clear"}
            </span>
          </div>
        </div>
      </div>
    </Card>
  );
}

function GoalsCard() {
  const { goals, update, create, remove } = useZ();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const done = goals.filter((g) => g.done).length;
  const add = async () => {
    if (!draft.trim()) return;
    await create("goals", { title: draft.trim() });
    setDraft("");
  };
  return (
    <Card className="flex h-full flex-col">
      <div className="flex items-center justify-between">
        <h3 className="text-[15px] font-semibold">Month goals:</h3>
        <div className="flex items-center gap-2">
          <Ring value={goals.length ? done / goals.length : 0} size={30} stroke={3} color="#18181B">
            <span className="text-[8px] font-semibold">
              {done}/{goals.length}
            </span>
          </Ring>
          <button onClick={() => setEditing((e) => !e)} className={cn("rounded-full p-1.5 text-zinc-500 hover:bg-zinc-100", editing && "bg-[#18181B] text-white hover:bg-black")} title="Edit goals">
            <Pencil size={14} />
          </button>
        </div>
      </div>
      <ul className="mt-4 space-y-3">
        {goals.map((g) => (
          <li key={g.id} className="flex items-center gap-3">
            <CheckBox checked={g.done} onChange={(v) => update("goals", g.id, { done: v })} />
            <span className={cn("flex-1 text-[13px]", g.done ? "text-zinc-900" : "text-zinc-400")}>{g.title}</span>
            {editing && (
              <button onClick={() => remove("goals", g.id)} className="text-zinc-400 hover:text-rose-500">
                <X size={14} />
              </button>
            )}
          </li>
        ))}
        {goals.length === 0 && <li className="text-[12px] text-zinc-400">No goals this month. Ambition is optional, apparently.</li>}
      </ul>
      {editing && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void add();
          }}
          className="mt-4 flex gap-2"
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} placeholder="New goal…" className={inputCls} autoFocus />
          <button className="rounded-xl bg-[#18181B] px-3 text-white">
            <Plus size={14} />
          </button>
        </form>
      )}
    </Card>
  );
}

function TaskCard({ task }: { task: Task }) {
  const { update, remove, toast } = useZ();
  const [menu, setMenu] = useState(false);
  const [editing, setEditing] = useState(false);
  const [title, setTitle] = useState(task.title);
  const overdue = task.dueAt && new Date(task.dueAt) < new Date();
  const save = async () => {
    setEditing(false);
    if (title.trim() && title !== task.title) await update("tasks", task.id, { title: title.trim() });
  };
  return (
    <motion.div layout initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.94 }} className="relative flex h-[150px] w-[172px] shrink-0 flex-col rounded-3xl bg-white p-4 shadow-[0_10px_30px_-18px_rgba(15,23,42,0.3)] ring-1 ring-black/[0.03]">
      <div className="flex items-start justify-between">
        <span className="flex h-8 w-8 items-center justify-center rounded-full bg-zinc-100 text-zinc-800">{taskIcon(task.icon)}</span>
        <div className="relative">
          <button onClick={() => setMenu((m) => !m)} className="rounded-full p-1 text-zinc-500 hover:bg-zinc-100">
            <MoreHorizontal size={16} />
          </button>
          <AnimatePresence>
            {menu && (
              <motion.div initial={{ opacity: 0, y: -4, scale: 0.96 }} animate={{ opacity: 1, y: 0, scale: 1 }} exit={{ opacity: 0, y: -4, scale: 0.96 }} className="absolute right-0 top-8 z-20 w-[112px] rounded-xl bg-[#18181B] p-1.5 text-[11px] text-white shadow-xl" onMouseLeave={() => setMenu(false)}>
                <button onClick={() => { void update("tasks", task.id, { pinned: !task.pinned }); setMenu(false); toast(task.pinned ? "Unpinned" : "Pinned note", task.title); }} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-white/10">
                  {task.pinned ? "Unpin" : "Pin Note"} <Pin size={11} />
                </button>
                <button onClick={() => { setEditing(true); setMenu(false); }} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 hover:bg-white/10">
                  Edit <Pencil size={11} />
                </button>
                <button onClick={() => { void remove("tasks", task.id); setMenu(false); }} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-rose-300 hover:bg-white/10">
                  Delete <Trash2 size={11} />
                </button>
              </motion.div>
            )}
          </AnimatePresence>
        </div>
      </div>
      {editing ? (
        <input value={title} onChange={(e) => setTitle(e.target.value)} onBlur={save} onKeyDown={(e) => e.key === "Enter" && save()} autoFocus className="mt-3 w-full rounded-lg border border-zinc-200 px-2 py-1 text-[13px] outline-none" />
      ) : (
        <p className={cn("mt-3 line-clamp-2 text-[13.5px] font-medium leading-snug", task.pinned && "underline decoration-zinc-300 underline-offset-4")}>{task.title}</p>
      )}
      <div className="mt-auto flex items-center justify-between">
        <span className={cn("text-[11px]", overdue ? "font-medium text-rose-500" : "text-zinc-400")}>{task.dueAt ? fmtDate(task.dueAt) : "No date"}</span>
        <div className="flex items-center gap-1">
          <button onClick={() => update("tasks", task.id, { status: "done" })} title="Mark complete" className="flex h-7 w-7 items-center justify-center rounded-full text-zinc-400 hover:bg-zinc-100 hover:text-emerald-600">
            <Check size={14} />
          </button>
          <button onClick={() => update("tasks", task.id, { reminder: !task.reminder })} title="Toggle reminder" className={cn("flex h-8 w-8 items-center justify-center rounded-full transition", task.reminder ? "bg-[#18181B] text-white" : "bg-zinc-100 text-zinc-500 hover:bg-zinc-200")}>
            <Bell size={14} />
          </button>
        </div>
      </div>
    </motion.div>
  );
}

function TaskInProcess() {
  const { tasks, openCreate, setView } = useZ();
  const active = useMemo(() => tasks.filter((t) => t.status !== "done" && !t.archived && (t.status === "planned" || t.status === "scheduled" || t.pinned)).sort((a, b) => Number(b.pinned) - Number(a.pinned) || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9")).slice(0, 4), [tasks]);
  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[15px] font-semibold">Task In process ({active.length})</h3>
        <button onClick={() => setView("tasks")} className="text-[11px] text-zinc-500 hover:text-zinc-900">
          Open archive →
        </button>
      </div>
      <div className="scroll-thin mt-3 flex flex-1 items-stretch gap-3 overflow-x-auto pb-1">
        <AnimatePresence>
          {active.map((t) => (
            <TaskCard key={t.id} task={t} />
          ))}
        </AnimatePresence>
        <button onClick={() => openCreate("task")} className="flex h-[150px] min-w-[150px] flex-1 items-center justify-center gap-2 rounded-3xl border-2 border-dashed border-zinc-300 text-[13px] font-medium text-zinc-600 transition hover:border-zinc-500 hover:bg-white/40">
          <Plus size={15} /> Add task
        </button>
      </div>
    </div>
  );
}

function ProjectCard({ p }: { p: Project }) {
  const { update } = useZ();
  const pct = p.stepsTotal ? p.stepsDone / p.stepsTotal : 0;
  const completed = p.status === "completed";
  return (
    <Card dark className="flex min-h-[112px] flex-col">
      <div className="flex items-start justify-between">
        <div>
          <h4 className="text-[14px] font-semibold">{p.name}</h4>
          <div className="mt-1 flex items-center gap-1.5 text-[11px] text-zinc-300">
            <span className={cn("h-1.5 w-1.5 rounded-full", completed ? "bg-white" : p.status === "stopped" ? "bg-zinc-500" : "bg-zinc-400")} />
            {completed ? "Completed" : p.status === "stopped" ? "Stopped" : p.status === "planned" ? "Planned" : "In progress"}
          </div>
        </div>
        <button onClick={() => update("projects", p.id, { stepsDone: Math.min(p.stepsTotal, p.stepsDone + 1), status: p.stepsDone + 1 >= p.stepsTotal ? "completed" : p.status })} title="Advance milestone">
          <Ring value={pct} size={34} stroke={3} track="rgba(255,255,255,0.18)" color="#fff">
            <span className="text-[8px] font-semibold">
              {p.stepsDone}/{p.stepsTotal}
            </span>
          </Ring>
        </button>
      </div>
      {p.doneSummary && (
        <p className="mt-2 line-clamp-2 text-[10.5px] leading-snug text-zinc-400">
          <span className="font-semibold text-zinc-200">Done:</span> {p.doneSummary}
        </p>
      )}
    </Card>
  );
}

function LastProjects() {
  const { projects } = useZ();
  const [sort, setSort] = useState<"recent" | "name" | "progress">("recent");
  const [grid, setGrid] = useState(true);
  const [sortOpen, setSortOpen] = useState(false);
  const list = useMemo(() => {
    const arr = [...projects];
    if (sort === "name") arr.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "progress") arr.sort((a, b) => b.stepsDone / b.stepsTotal - a.stepsDone / a.stepsTotal);
    else arr.sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime());
    return arr.slice(0, grid ? 3 : 6);
  }, [projects, sort, grid]);
  return (
    <div>
      <div className="flex items-center justify-between px-1">
        <h3 className="text-[15px] font-semibold">Last Projects</h3>
        <div className="flex items-center gap-2 text-[11px] text-zinc-500">
          <div className="relative">
            <button onClick={() => setSortOpen((o) => !o)} className="flex items-center gap-1 hover:text-zinc-900">
              Sort by <ChevronDown size={12} />
            </button>
            {sortOpen && (
              <div className="absolute right-0 top-6 z-20 w-28 rounded-xl bg-[#18181B] p-1.5 text-white shadow-xl" onMouseLeave={() => setSortOpen(false)}>
                {(["recent", "name", "progress"] as const).map((s) => (
                  <button key={s} onClick={() => { setSort(s); setSortOpen(false); }} className={cn("block w-full rounded-lg px-2 py-1.5 text-left capitalize hover:bg-white/10", sort === s && "bg-white/10")}>
                    {s}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button onClick={() => setGrid(true)} className={cn("rounded-md p-1", grid ? "bg-[#18181B] text-white" : "hover:bg-zinc-200")}>
            <LayoutGrid size={13} />
          </button>
          <button onClick={() => setGrid(false)} className={cn("rounded-md p-1", !grid ? "bg-[#18181B] text-white" : "hover:bg-zinc-200")}>
            <List size={13} />
          </button>
        </div>
      </div>
      <div className={cn("mt-3 grid gap-3", grid ? "grid-cols-1 md:grid-cols-3" : "grid-cols-1 md:grid-cols-2")}>
        {list.map((p) => (
          <ProjectCard key={p.id} p={p} />
        ))}
      </div>
    </div>
  );
}

export function DashboardView() {
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <OverallCard />
        <WeeklyCard />
        <MonthCard />
      </div>
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        <GoalsCard />
        <WatchTile />
      </div>
      <TaskInProcess />
      <LastProjects />
      <div className="px-1 pb-1 text-[10px] text-zinc-400">
        <Pill className="mr-2 bg-white/60">* completions this month vs last month</Pill>
      </div>
    </div>
  );
}
