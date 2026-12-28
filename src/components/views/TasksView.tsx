"use client";
import { useMemo, useState } from "react";
import { Archive, ArchiveRestore, Trash2, Search, Pin, Bell, Sparkles, Zap, BatteryLow, BatteryMedium, BatteryFull, Repeat, Layers, CheckCheck, CalendarClock, Loader2, ChevronDown, ChevronUp, X, Bot, Mic, Brain } from "lucide-react";
import { useZ, api, type Task } from "@/lib/store";
import { Check, cn, inputCls, btnLight } from "@/components/ui";
import { fmtDate, toLocalInput } from "@/lib/nlp";

type Tab = "all" | "unplanned" | "planned" | "scheduled" | "done" | "archived";
const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export function TasksView() {
  const { tasks, projects, update, remove, openCreate, toast } = useZ();
  const [tab, setTab] = useState<Tab>("all");
  const [q, setQ] = useState("");
  const [projectId, setProjectId] = useState<number | "all">("all");
  const [editingId, setEditingId] = useState<number | null>(null);
  const [draft, setDraft] = useState("");
  const [energy, setEnergy] = useState<"all" | "low" | "medium" | "high">("all");
  const [priorityFilter, setPriorityFilter] = useState<string>("all");
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState<number[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [generating, setGenerating] = useState<number | null>(null);
  const [batchBusy, setBatchBusy] = useState(false);

  const list = useMemo(() => {
    let arr = tasks.filter((t) => (tab === "archived" ? t.archived : !t.archived));
    if (tab !== "all" && tab !== "archived") arr = arr.filter((t) => t.status === tab);
    if (projectId !== "all") arr = arr.filter((t) => t.projectId === projectId);
    if (energy !== "all") arr = arr.filter((t) => t.energy === energy);
    if (priorityFilter !== "all") arr = arr.filter((t) => t.priority === priorityFilter);
    if (q.trim()) arr = arr.filter((t) => `${t.code} ${t.title} ${t.notes}`.toLowerCase().includes(q.toLowerCase()));
    return arr.sort((a, b) => Number(b.pinned) - Number(a.pinned) || Number(a.status === "done") - Number(b.status === "done") || (a.dueAt ?? "9").localeCompare(b.dueAt ?? "9") || b.id - a.id);
  }, [tasks, tab, q, projectId, energy, priorityFilter]);

  const counts: Record<Tab, number> = {
    all: tasks.filter((t) => !t.archived).length,
    unplanned: tasks.filter((t) => !t.archived && t.status === "unplanned").length,
    planned: tasks.filter((t) => !t.archived && t.status === "planned").length,
    scheduled: tasks.filter((t) => !t.archived && t.status === "scheduled").length,
    done: tasks.filter((t) => !t.archived && t.status === "done").length,
    archived: tasks.filter((t) => t.archived).length,
  };

  const cyclePriority = (t: Task) => update("tasks", t.id, { priority: PRIORITIES[(PRIORITIES.indexOf(t.priority as (typeof PRIORITIES)[number]) + 1) % PRIORITIES.length] });
  const archiveDone = async () => {
    const done = tasks.filter((t) => t.status === "done" && !t.archived);
    await Promise.all(done.map((t) => update("tasks", t.id, { archived: true })));
    toast("Archived", `${done.length} completed task${done.length === 1 ? "" : "s"} moved to the archive.`, "success");
  };
  const commitEdit = async (t: Task) => {
    setEditingId(null);
    if (draft.trim() && draft.trim() !== t.title) await update("tasks", t.id, { title: draft.trim() });
  };

  const toggleSelect = (id: number) => setSelectedIds((ids) => (ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id]));

  const runBatch = async (action: string, value?: string) => {
    if (!selectedIds.length) return;
    setBatchBusy(true);
    try {
      const res = await api<{ affected: number }>("/api/tasks/batch", { method: "POST", body: JSON.stringify({ ids: selectedIds, action, value }) });
      await useZ.getState().load();
      toast("Batch applied", `${res.affected} task${res.affected === 1 ? "" : "s"} · ${action}${value ? ` ${value}` : ""}`, "success");
      setSelectedIds([]);
    } catch (e) {
      toast("Batch failed", e instanceof Error ? e.message : "", "error");
    } finally {
      setBatchBusy(false);
    }
  };

  const generateSubtasks = async (task: Task) => {
    setGenerating(task.id);
    try {
      const res = await api<{ subtasks: Task["subtasks"]; engine: string }>("/api/ai/subtasks", { method: "POST", body: JSON.stringify({ taskId: task.id }) });
      await useZ.getState().load();
      setExpanded(task.id);
      toast(res.engine === "ai" ? "Sub-tasks generated" : "Sub-tasks drafted", `${res.subtasks.length} checklist items on “${task.title}”.`, "success");
    } catch (e) {
      toast("Could not generate sub-tasks", e instanceof Error ? e.message : "", "error");
    } finally {
      setGenerating(null);
    }
  };

  const toggleSubtask = (task: Task, subId: string) => {
    const next = task.subtasks.map((st) => (st.id === subId ? { ...st, done: !st.done } : st));
    void update("tasks", task.id, { subtasks: next });
  };

  const delegateToAgent = async (task: Task) => {
    toast("Unyx Background Agent", `Initiating autonomous execution for “${task.title}”…`, "info");
    try {
      const res = await api<{ ok: boolean; summary: string }>("/api/kernel/agent", {
        method: "POST",
        body: JSON.stringify({ taskId: task.id }),
      });
      await useZ.getState().load();
      if (res.ok) {
        toast("Agent Completed Task", res.summary, "success");
      } else {
        toast("Agent Execution Failed", res.summary, "error");
      }
    } catch (err: unknown) {
      await useZ.getState().load().catch(() => undefined);
      toast("Agent Error", err instanceof Error ? err.message : "Failed", "error");
    }
  };

  const voiceBatch = () => {
    const W = window as unknown as { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const Ctor = W.SpeechRecognition ?? W.webkitSpeechRecognition;
    if (!Ctor) {
      toast("Voice Unavailable", "Browser does not support voice recognition.", "error");
      return;
    }
    const rec = new Ctor();
    rec.lang = "en-GB";
    rec.onresult = (e: any) => {
      const text = e.results[0][0].transcript.toLowerCase();
      if (text.includes("archive done") || text.includes("archive completed")) {
        void archiveDone();
      } else if (text.includes("complete all") || text.includes("mark all done")) {
        void runBatch("complete");
      } else if (text.includes("tomorrow")) {
        void runBatch("schedule-tomorrow");
      } else if (text.includes("high energy") || text.includes("high priority")) {
        void runBatch("priority", "high");
      } else {
        toast("Voice Batch Command", `Recognized “${text}”. Say "archive done", "complete all", or "schedule tomorrow".`);
      }
    };
    try {
      rec.start();
      toast("Listening for Batch Command", "Say 'archive completed', 'complete all', or 'schedule tomorrow'…");
    } catch {
      // already started
    }
  };

  return (
    <div className="rounded-3xl bg-white p-5 ring-1 ring-black/[0.03]">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1 rounded-full bg-zinc-100 p-1 text-[12px]">
          {(["all", "unplanned", "planned", "scheduled", "done", "archived"] as Tab[]).map((t) => (
            <button key={t} onClick={() => setTab(t)} className={cn("rounded-full px-3 py-1 capitalize transition", tab === t ? "bg-[#18181B] text-white" : "text-zinc-600 hover:text-zinc-900")}>
              {t} <span className="opacity-60">{counts[t]}</span>
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <div className="relative">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search tasks…" className={cn(inputCls, "w-52 pl-8")} />
          </div>
          <select value={projectId} onChange={(e) => setProjectId(e.target.value === "all" ? "all" : Number(e.target.value))} className={cn(inputCls, "w-44")}>
            <option value="all">All projects</option>
            {projects.map((p) => (
              <option key={p.id} value={p.id}>{p.name}</option>
            ))}
          </select>
          <select value={energy} onChange={(e) => setEnergy(e.target.value as typeof energy)} className={cn(inputCls, "w-32")} title="Energy level">
            <option value="all">Any energy</option>
            <option value="high">High energy</option>
            <option value="medium">Medium</option>
            <option value="low">Low energy</option>
          </select>
          <select value={priorityFilter} onChange={(e) => setPriorityFilter(e.target.value)} className={cn(inputCls, "w-32")} title="Priority">
            <option value="all">Any priority</option>
            {["urgent", "high", "medium", "low"].map((p) => <option key={p} value={p}>{p}</option>)}
          </select>
          <button onClick={() => { setSelectMode((v) => !v); setSelectedIds([]); }} className={cn(selectMode ? "rounded-full bg-[#18181B] px-3 py-2 text-sm font-medium text-white" : btnLight)} title="Batch select">
            <Layers size={14} /> Select
          </button>
          <button onClick={voiceBatch} className={btnLight} title="One-breath voice batch actions">
            <Mic size={14} className="text-[#1f6f5c]" /> Voice Batch
          </button>
          <button onClick={() => void archiveDone()} className={btnLight} title="Archive completed"><Archive size={14} /> Archive done</button>
          <button onClick={() => openCreate("task")} className="rounded-full bg-[#18181B] px-4 py-2 text-sm font-medium text-white">+ Task</button>
        </div>
      </div>

      {selectMode && (
        <div className="mt-3 flex flex-wrap items-center gap-2 rounded-2xl bg-zinc-50 p-2.5 ring-1 ring-black/[0.05]">
          <span className="px-1 text-[11.5px] font-medium text-zinc-600">{selectedIds.length} selected</span>
          <button onClick={() => setSelectedIds(list.map((t) => t.id))} className={btnLight}><CheckCheck size={13} /> All</button>
          <button onClick={() => setSelectedIds([])} className={btnLight}><X size={13} /> None</button>
          <div className="mx-1 h-5 w-px bg-zinc-200" />
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("complete")} className={btnLight}>Complete</button>
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("schedule-tomorrow")} className={btnLight}><CalendarClock size={13} /> Tomorrow 10 AM</button>
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("archive")} className={btnLight}>Archive</button>
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("energy", "high")} className={btnLight}><BatteryFull size={13} /> High energy</button>
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("recurrence", "weekly")} className={btnLight}><Repeat size={13} /> Weekly</button>
          <button disabled={!selectedIds.length || batchBusy} onClick={() => void runBatch("delete")} className="inline-flex items-center gap-1.5 rounded-full bg-rose-50 px-3 py-2 text-sm font-medium text-rose-600"><Trash2 size={13} /> Delete</button>
          {batchBusy && <Loader2 size={13} className="animate-spin text-zinc-400" />}
        </div>
      )}

      <div className="mt-4 overflow-x-auto">
        <table className="w-full text-left text-[13px]">
          <thead className="text-[11px] uppercase tracking-wide text-zinc-400">
            <tr>
              <th className="w-10 py-2" />
              <th className="py-2">Code</th>
              <th className="py-2">Task</th>
              <th className="py-2">Project</th>
              <th className="py-2">Priority</th>
              <th className="py-2">Due</th>
              <th className="py-2">Status</th>
              <th className="py-2 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {list.map((t) => {
              const project = projects.find((p) => p.id === t.projectId);
              const overdue = t.status !== "done" && t.dueAt && new Date(t.dueAt) < new Date();
              return (
                <tr key={t.id} className="border-t border-zinc-100 hover:bg-zinc-50/70">
                  <td className="py-2.5 pl-1">
                    {selectMode ? (
                      <button onClick={() => toggleSelect(t.id)} className={cn("flex h-5 w-5 items-center justify-center rounded-md border", selectedIds.includes(t.id) ? "border-[#18181B] bg-[#18181B] text-white" : "border-zinc-300")}>
                        {selectedIds.includes(t.id) && <CheckCheck size={11} />}
                      </button>
                    ) : (
                      <Check checked={t.status === "done"} onChange={(v) => update("tasks", t.id, { status: v ? "done" : "planned" })} />
                    )}
                  </td>
                  <td className="py-2.5 text-[11.5px] font-medium text-zinc-500">{t.code}</td>
                  <td className="py-2.5 pr-3" onDoubleClick={() => { setEditingId(t.id); setDraft(t.title); }}>
                    {editingId === t.id ? (
                      <input autoFocus value={draft} onChange={(e) => setDraft(e.target.value)} onBlur={() => void commitEdit(t)} onKeyDown={(e) => e.key === "Enter" && void commitEdit(t)} className="w-full rounded-lg border border-zinc-200 px-2 py-1 outline-none" />
                    ) : (
                      <div>
                        <span className={cn("flex items-center gap-1.5", t.status === "done" && "text-zinc-400 line-through")}>
                          {t.pinned && <Pin size={11} className="text-zinc-500" />}
                          {t.reminder && <Bell size={11} className="text-zinc-500" />}
                          {t.recurrence !== "none" && <span title={`Repeats ${t.recurrence}`}><Repeat size={11} className="text-zinc-500" /></span>}
                          {t.dependsOn.length > 0 && <span title={`Blocked by ${t.dependsOn.length} task(s)`}><Zap size={11} className="text-amber-500" /></span>}
                          {t.title}
                          {t.assignedTo === "unyx" && (
                            <span className={cn("ml-1.5 inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-semibold", t.agentStatus === "running" ? "bg-amber-100 text-amber-800 animate-pulse" : t.agentStatus === "completed" ? "bg-emerald-100 text-emerald-800" : "bg-purple-100 text-purple-800")}>
                              <Bot size={10} /> Agent {t.agentStatus}
                            </span>
                          )}
                        </span>
                        {t.subtasks.length > 0 && (
                          <button onClick={() => setExpanded(expanded === t.id ? null : t.id)} className="mt-0.5 flex items-center gap-1 text-[10.5px] text-zinc-500 hover:text-zinc-800">
                            {expanded === t.id ? <ChevronUp size={10} /> : <ChevronDown size={10} />}
                            {t.subtasks.filter((st) => st.done).length}/{t.subtasks.length} sub-tasks
                          </button>
                        )}
                        {expanded === t.id && (
                          <div className="mt-1 space-y-1 rounded-xl bg-zinc-50 p-2">
                            {t.subtasks.map((st) => (
                              <label key={st.id} className="flex items-center gap-2 text-[11.5px]">
                                <Check checked={st.done} onChange={() => toggleSubtask(t, st.id)} />
                                <span className={cn(st.done && "text-zinc-400 line-through")}>{st.title}</span>
                              </label>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="py-2.5">
                    <select value={t.projectId ?? ""} onChange={(e) => update("tasks", t.id, { projectId: e.target.value ? Number(e.target.value) : null })} className="max-w-[160px] truncate rounded-full bg-zinc-100 px-2 py-1 text-[11.5px] outline-none">
                      <option value="">—</option>
                      {projects.map((p) => (
                        <option key={p.id} value={p.id}>{p.name}</option>
                      ))}
                    </select>
                    {project && project.status === "completed" && <span className="sr-only">completed</span>}
                  </td>
                  <td className="py-2.5">
                    <button onClick={() => update("tasks", t.id, { energy: t.energy === "high" ? "low" : t.energy === "low" ? "medium" : "high" })} className={cn("mb-1 flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px]", t.energy === "high" ? "bg-amber-100 text-amber-800" : t.energy === "low" ? "bg-sky-100 text-sky-800" : "bg-zinc-100 text-zinc-600")} title="Cycle energy level">
                      {t.energy === "high" ? <BatteryFull size={10} /> : t.energy === "low" ? <BatteryLow size={10} /> : <BatteryMedium size={10} />} {t.energy}
                    </button>
                    <button onClick={() => void cyclePriority(t)} className={cn("rounded-full px-2.5 py-1 text-[11px] font-medium capitalize", t.priority === "urgent" ? "bg-rose-100 text-rose-700" : t.priority === "high" ? "bg-[#18181B] text-white" : t.priority === "low" ? "bg-zinc-100 text-zinc-500" : "bg-zinc-200 text-zinc-700")}>
                      {t.priority}
                    </button>
                  </td>
                  <td className="py-2.5">
                    <input type="datetime-local" value={toLocalInput(t.dueAt)} onChange={(e) => update("tasks", t.id, { dueAt: e.target.value ? new Date(e.target.value).toISOString() : null, status: e.target.value && t.status === "unplanned" ? "planned" : t.status })} className={cn("rounded-lg bg-transparent px-1 py-0.5 text-[11.5px] outline-none hover:bg-zinc-100", overdue && "text-rose-600")} />
                    {t.dueAt && <div className={cn("text-[10px]", overdue ? "text-rose-500" : "text-zinc-400")}>{fmtDate(t.dueAt)}</div>}
                  </td>
                  <td className="py-2.5">
                    <select value={t.status} onChange={(e) => update("tasks", t.id, { status: e.target.value })} className="rounded-full bg-zinc-100 px-2 py-1 text-[11.5px] capitalize outline-none">
                      {["unplanned", "planned", "scheduled", "done"].map((s) => (
                        <option key={s} value={s}>{s}</option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 text-right">
                    <div className="flex justify-end gap-1 text-zinc-400">
                      <button onClick={() => void delegateToAgent(t)} className={cn("rounded-full p-1.5 hover:bg-zinc-100 hover:text-zinc-900", t.assignedTo === "unyx" && "text-emerald-600")} title="Delegate to Unyx"><Bot size={13} /></button>
                      <button onClick={() => void generateSubtasks(t)} className="rounded-full p-1.5 hover:bg-zinc-100 hover:text-zinc-900" title="Generate sub-tasks">{generating === t.id ? <Loader2 size={13} className="animate-spin" /> : <Sparkles size={13} />}</button>
                      <button onClick={() => update("tasks", t.id, { recurrence: t.recurrence === "none" ? "weekly" : t.recurrence === "weekly" ? "daily" : t.recurrence === "daily" ? "weekdays" : "none" })} className={cn("rounded-full p-1.5 hover:bg-zinc-100 hover:text-zinc-900", t.recurrence !== "none" && "text-zinc-900")} title={`Recurrence: ${t.recurrence}`}><Repeat size={13} /></button>
                      <button onClick={() => update("tasks", t.id, { pinned: !t.pinned })} className="rounded-full p-1.5 hover:bg-zinc-100 hover:text-zinc-900" title="Pin"><Pin size={13} /></button>
                      <button onClick={() => update("tasks", t.id, { archived: !t.archived })} className="rounded-full p-1.5 hover:bg-zinc-100 hover:text-zinc-900" title={t.archived ? "Restore" : "Archive"}>{t.archived ? <ArchiveRestore size={13} /> : <Archive size={13} />}</button>
                      <button onClick={() => remove("tasks", t.id)} className="rounded-full p-1.5 hover:bg-rose-50 hover:text-rose-500" title="Delete"><Trash2 size={13} /></button>
                    </div>
                  </td>
                </tr>
              );
            })}
            {list.length === 0 && (
              <tr>
                <td colSpan={8} className="py-10 text-center text-[13px] text-zinc-400">Nothing matches. Either you&apos;re efficient or filtering aggressively.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
