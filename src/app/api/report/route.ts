import { NextRequest } from "next/server";
import { db } from "@/db";
import { eq } from "drizzle-orm";
import { tasks, projects, goals } from "@/db/schema";
import { computeStats } from "@/lib/stats";
import { formatTime12 } from "@/lib/time";
import { badRequest, readString } from "@/lib/http";
import { newRequestId } from "@/lib/log";
import { getSessionUser, unauthorized } from "@/lib/auth";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest) {
  const session = await getSessionUser();
  if (!session) return unauthorized();
  const uid = session.id;
  const requestId = newRequestId();
  const monthParam = req.nextUrl.searchParams.get("month");
  const month = readString({ month: monthParam }, "month", {
    maxLength: 7,
    pattern: /^\d{4}-(0[1-9]|1[0-2])$/,
  });
  if (monthParam !== null && !month) return badRequest("Invalid month", requestId);
  const now = new Date();
  const [y, m] = month ? month.split("-").map(Number) : [now.getFullYear(), now.getMonth() + 1];
  if (y < 1900 || y > 2200) return badRequest("Invalid month", requestId);
  const start = new Date(y, m - 1, 1);
  const end = new Date(y, m, 1);
  const label = start.toLocaleString("en-GB", { month: "long", year: "numeric" });
  const [stats, allTasks, allProjects, allGoals] = await Promise.all([
    computeStats(uid),
    db.select().from(tasks).where(eq(tasks.userId, uid)),
    db.select().from(projects).where(eq(projects.userId, uid)),
    db.select().from(goals).where(eq(goals.userId, uid)),
  ]);
  const completed = allTasks.filter((t) => t.status === "done" && t.completedAt && t.completedAt >= start && t.completedAt < end);
  const created = allTasks.filter((t) => t.createdAt >= start && t.createdAt < end);
  const open = allTasks.filter((t) => t.status !== "done");
  const lines: string[] = [
    `# Unyx Monthly Report — ${label}`,
    ``,
    `_Prepared for you by Unyx on ${now.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })} at ${formatTime12(now)}._`,
    ``,
    `## Executive Summary`,
    `- Tasks completed this month: **${completed.length}** (${stats.month.change >= 0 ? "+" : ""}${stats.month.change}% vs last month)`,
    `- Tasks created this month: **${created.length}**`,
    `- Open tasks: **${open.length}** (${stats.overdue} overdue)`,
    `- Projects: ${stats.projects.total} total · ${stats.projects.inProgress} in progress · ${stats.projects.completed} completed · ${stats.projects.stopped} stopped`,
    `- Monthly goals: ${stats.goals.done}/${stats.goals.total} achieved`,
    `- Weekly efficiency: ${stats.weeklyChange >= 0 ? "+" : ""}${stats.weeklyChange}% (${stats.thisWeekTotal} vs ${stats.lastWeekTotal} last week)`,
    ``,
    `## Category Progress`,
    ...stats.month.categories.map((c) => `- ${c.name}: ${c.done}/${c.total} (${c.pct}%)`),
    ``,
    `## Completed Tasks`,
    ...(completed.length ? completed.map((t) => `- [x] ${t.code} ${t.title} — ${t.completedAt!.toLocaleDateString("en-GB")}${t.projectId ? ` (${allProjects.find((p) => p.id === t.projectId)?.name ?? ""})` : ""}`) : ["- None recorded."]),
    ``,
    `## Open Tasks`,
    ...(open.length ? open.map((t) => `- [ ] ${t.code} ${t.title} · ${t.status} · ${t.priority}${t.dueAt ? ` · due ${t.dueAt.toLocaleDateString("en-GB")}` : ""}`) : ["- Inbox zero. Remarkable."]),
    ``,
    `## Monthly Goals`,
    ...allGoals.map((g) => `- [${g.done ? "x" : " "}] ${g.title}`),
    ``,
    `## Projects`,
    ...allProjects.map((p) => `- ${p.name} — ${p.status.replace("_", " ")} · ${p.stepsDone}/${p.stepsTotal} milestones${p.doneSummary ? ` · Done: ${p.doneSummary}` : ""}`),
    ``,
    `---`,
    `_"Almost impressive." — Unyx_`,
  ];
  const filename = `unyx-report-${y}-${String(m).padStart(2, "0")}.md`;
  return new Response(lines.join("\n"), {
    headers: { "Content-Type": "text/markdown; charset=utf-8", "Content-Disposition": `attachment; filename="${filename}"` },
  });
}
