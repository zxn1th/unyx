"use client";
import * as chrono from "chrono-node";

/**
 * Natural-language capture parser ("Call Susan tomorrow 3pm !high #marathon").
 * Date/time formatting lives in `@/lib/time` and is re-exported here so capture
 * and display can never drift apart.
 */
export {
  WEEKDAYS,
  MONTHS,
  ordinal,
  to12Hour,
  meridiemOf,
  formatTime12 as fmtTime,
  formatClock12,
  hourLabel,
  formatHour12,
  hourGutterLabel,
  splitTime24,
  joinTime12,
  formatAlarmTime,
  fmtDate,
  fmtLongDate,
  fmtFullDate,
  dayKey,
  toLocalInput,
  countdown,
  partOfDay,
  greetingFor,
  humanDuration,
  nextOccurrence,
} from "@/lib/time";
export type { Meridiem } from "@/lib/time";

export interface ParsedCapture {
  title: string;
  dueAt: string | null;
  priority: "low" | "medium" | "high" | "urgent";
  projectName: string | null;
  reminder: boolean;
}

const PRIORITY_TOKENS = /(!!!|!!|!high|!low|!urgent|\bp[1-4]\b|\burgent\b|\basap\b|\bhigh\b|\blow\b)/gi;

export function parseCapture(input: string): ParsedCapture {
  let text = input.trim();
  let priority: ParsedCapture["priority"] = "medium";
  if (/(!!!|\bp1\b|\burgent\b|\basap\b|!urgent)/i.test(text)) priority = "urgent";
  else if (/(!!|\bp2\b|\bhigh\b|!high)/i.test(text)) priority = "high";
  else if (/(\bp4\b|\blow\b|!low)/i.test(text)) priority = "low";

  const hadPriorityToken = PRIORITY_TOKENS.test(text);
  PRIORITY_TOKENS.lastIndex = 0;
  if (hadPriorityToken) text = text.replace(PRIORITY_TOKENS, " ").trim();

  let projectName: string | null = null;
  const proj = text.match(/#([\w-]+)/);
  if (proj) {
    projectName = proj[1].replace(/-/g, " ");
    text = text.replace(proj[0], "").trim();
  }

  const reminder = /\b(remind me|with reminder|bell)\b/i.test(text);
  text = text.replace(/\b(remind me|with reminder)\b/gi, "").trim();

  const results = chrono.parse(text, new Date(), { forwardDate: true });
  let dueAt: string | null = null;
  if (results.length) {
    const r = results[0];
    const d = r.start.date();
    if (!r.start.isCertain("hour")) d.setHours(9, 0, 0, 0);
    dueAt = d.toISOString();
    text = (text.slice(0, r.index) + text.slice(r.index + r.text.length))
      .replace(/\s+/g, " ")
      .replace(/\b(on|at|by|due|for)\s*$/i, "")
      .trim();
  }

  const title =
    text
      .replace(/\s+/g, " ")
      .replace(/^[-–—:,\s]+|[-–—:,\s]+$/g, "")
      .trim() || input.trim();

  return { title, dueAt, priority, projectName, reminder };
}
