import { db } from "@/db";
import { eq } from "drizzle-orm";
import { tasks, projects, goals } from "@/db/schema";

function startOfWeek(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  const day = (x.getDay() + 6) % 7; // Monday = 0
  x.setDate(x.getDate() - day);
  return x;
}

export async function computeStats(userId: number) {
  const [allTasks, allProjects, allGoals] = await Promise.all([
    db.select().from(tasks).where(eq(tasks.userId, userId)),
    db.select().from(projects).where(eq(projects.userId, userId)),
    db.select().from(goals).where(eq(goals.userId, userId)),
  ]);
  const now = new Date();
  const done = allTasks.filter((t) => t.status === "done" && t.completedAt);
  const open = allTasks.filter((t) => t.status !== "done" && !t.archived);

  const thisWeekStart = startOfWeek(now);
  const lastWeekStart = new Date(thisWeekStart.getTime() - 7 * 86400000);
  const weekDays = ["M", "T", "W", "T", "F", "S", "S"];
  const weekly = weekDays.map((label, i) => {
    const dayStart = new Date(thisWeekStart.getTime() + i * 86400000);
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    const prevStart = new Date(lastWeekStart.getTime() + i * 86400000);
    const prevEnd = new Date(prevStart.getTime() + 86400000);
    return {
      day: label,
      index: i,
      thisWeek: done.filter((t) => t.completedAt! >= dayStart && t.completedAt! < dayEnd).length,
      lastWeek: done.filter((t) => t.completedAt! >= prevStart && t.completedAt! < prevEnd).length,
      isToday: now >= dayStart && now < dayEnd,
    };
  });
  const thisWeekTotal = weekly.reduce((s, d) => s + d.thisWeek, 0);
  const lastWeekTotal = weekly.reduce((s, d) => s + d.lastWeek, 0);
  const weeklyChange = lastWeekTotal > 0 ? Math.round(((thisWeekTotal - lastWeekTotal) / lastWeekTotal) * 100) : thisWeekTotal > 0 ? 100 : 0;

  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const thisMonthDone = done.filter((t) => t.completedAt! >= monthStart);
  const lastMonthDone = done.filter((t) => t.completedAt! >= lastMonthStart && t.completedAt! < monthStart);
  const monthProgressPct = lastMonthDone.length > 0 ? Math.round((thisMonthDone.length / lastMonthDone.length) * 100) : thisMonthDone.length > 0 ? 120 : 0;
  const monthChange = monthProgressPct - 100;

  const catOf = (projectId: number | null) => allProjects.find((p) => p.id === projectId)?.category ?? "Project";
  const categories = ["Sport", "Study", "Project"].map((cat) => {
    const relevant = allTasks.filter((t) => catOf(t.projectId) === cat && (t.status !== "done" || (t.completedAt && t.completedAt >= monthStart)));
    const d = relevant.filter((t) => t.status === "done").length;
    return { name: cat, done: d, total: relevant.length, pct: relevant.length ? Math.round((d / relevant.length) * 100) : 0 };
  });

  const last30 = Array.from({ length: 30 }, (_, i) => {
    const dayStart = new Date(now);
    dayStart.setHours(0, 0, 0, 0);
    dayStart.setDate(dayStart.getDate() - (29 - i));
    const dayEnd = new Date(dayStart.getTime() + 86400000);
    return { date: dayStart.toISOString().slice(5, 10), count: done.filter((t) => t.completedAt! >= dayStart && t.completedAt! < dayEnd).length };
  });

  const priorities = ["urgent", "high", "medium", "low"].map((p) => ({ name: p, value: open.filter((t) => t.priority === p).length }));
  const statuses = ["unplanned", "planned", "scheduled", "done"].map((s) => ({ name: s, value: allTasks.filter((t) => t.status === s).length }));
  const projectStatus = ["in_progress", "completed", "stopped", "planned"].map((s) => ({ name: s, value: allProjects.filter((p) => p.status === s).length }));
  const overdue = open.filter((t) => t.dueAt && t.dueAt < now).length;
  const dueToday = open.filter((t) => t.dueAt && t.dueAt.toDateString() === now.toDateString()).length;
  const goalsDone = allGoals.filter((g) => g.done).length;

  return {
    tasksDoneAllTime: done.length,
    openTasks: open.length,
    overdue,
    dueToday,
    projects: {
      total: allProjects.length,
      inProgress: allProjects.filter((p) => p.status === "in_progress").length,
      completed: allProjects.filter((p) => p.status === "completed").length,
      stopped: allProjects.filter((p) => p.status === "stopped").length,
      planned: allProjects.filter((p) => p.status === "planned").length,
    },
    weekly,
    thisWeekTotal,
    lastWeekTotal,
    weeklyChange,
    month: { pct: monthProgressPct, change: monthChange, thisMonth: thisMonthDone.length, lastMonth: lastMonthDone.length, categories },
    goals: { done: goalsDone, total: allGoals.length },
    last30,
    priorities,
    statuses,
    projectStatus,
    generatedAt: now.toISOString(),
  };
}

export type Stats = Awaited<ReturnType<typeof computeStats>>;
