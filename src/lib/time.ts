/**
 * Single source of truth for dates, clocks and time-of-day labelling.
 *
 * Every user-facing time in Unyx is 12-hour (e.g. "4:32 PM", "9 AM", "4pm").
 * Internal scheduling keeps 24-hour values (`HH:MM`) and ISO timestamps, which
 * are converted only at the presentation boundary via the helpers below.
 */

export const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
export const MONTHS = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];
export type Meridiem = "AM" | "PM";

const pad = (n: number) => n.toString().padStart(2, "0");

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

/** 0–23 hour → 1–12 clock hour. */
export function to12Hour(hour24: number): number {
  const h = ((hour24 % 24) + 24) % 24;
  return h % 12 === 0 ? 12 : h % 12;
}

/** 0–23 hour → "AM" | "PM". */
export function meridiemOf(hour24: number): Meridiem {
  return (((hour24 % 24) + 24) % 24) < 12 ? "AM" : "PM";
}

/** "4:32 PM" — the canonical user-facing time format. */
export function formatTime12(input: Date | string | number): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  return `${to12Hour(d.getHours())}:${pad(d.getMinutes())} ${meridiemOf(d.getHours())}`;
}

/** 12-hour label from UTC fields — for offset-shifted "local wall-clock" dates. */
export function formatUtcTime12(input: Date | string | number): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  return `${to12Hour(d.getUTCHours())}:${pad(d.getUTCMinutes())} ${meridiemOf(d.getUTCHours())}`;
}

/** "4:32:07 PM" — clock display with sweep seconds. */
export function formatClock12(input: Date | string | number, withSeconds = true): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  const base = `${to12Hour(d.getHours())}:${pad(d.getMinutes())}`;
  return `${withSeconds ? `${base}:${pad(d.getSeconds())}` : base} ${meridiemOf(d.getHours())}`;
}

/** "4pm" / "4:32pm" — compact label for hero cards. */
export function hourLabel(input: Date | string | number): string {
  const d = new Date(input);
  if (Number.isNaN(d.getTime())) return "";
  const suffix = meridiemOf(d.getHours()).toLowerCase();
  return d.getMinutes() === 0 ? `${to12Hour(d.getHours())}${suffix}` : `${to12Hour(d.getHours())}:${pad(d.getMinutes())}${suffix}`;
}

/** 0–23 hour → "9 AM" / "12 PM". */
export function formatHour12(hour24: number): string {
  return `${to12Hour(hour24)} ${meridiemOf(hour24)}`;
}

/** Calendar gutter label, e.g. "12 AM", "1 PM". */
export function hourGutterLabel(hour24: number): string {
  return formatHour12(hour24);
}

/** "HH:MM" (24h, stored) → editable 12-hour parts. */
export function splitTime24(hhmm: string): { hour: number; minute: number; meridiem: Meridiem } {
  const [hRaw, mRaw] = (hhmm || "00:00").split(":");
  const h24 = Math.min(23, Math.max(0, Number.parseInt(hRaw ?? "0", 10) || 0));
  const minute = Math.min(59, Math.max(0, Number.parseInt(mRaw ?? "0", 10) || 0));
  return { hour: to12Hour(h24), minute, meridiem: meridiemOf(h24) };
}

/** 1–12 + minute + AM/PM → "HH:MM" (24h, stored). */
export function joinTime12(hour12: number, minute: number, meridiem: Meridiem): string {
  const h = Math.min(12, Math.max(1, Math.round(hour12)));
  const m = Math.min(59, Math.max(0, Math.round(minute)));
  const h24 = meridiem === "AM" ? (h === 12 ? 0 : h) : h === 12 ? 12 : h + 12;
  return `${pad(h24)}:${pad(m)}`;
}

/** "HH:MM" (24h, stored) → "7:00 AM" for display. */
export function formatAlarmTime(hhmm: string): string {
  const { hour, minute, meridiem } = splitTime24(hhmm);
  return `${hour}:${pad(minute)} ${meridiem}`;
}

export function sameDay(a: Date, b: Date): boolean {
  return a.toDateString() === b.toDateString();
}

/** "Today", "Tomorrow", "12.03.2026" — plus time when requested. */
export function fmtDate(input: Date | string | null | undefined, opts: { time?: boolean } = {}): string {
  if (!input) return "";
  const x = new Date(input);
  if (Number.isNaN(x.getTime())) return "";
  const now = new Date();
  const tomorrow = new Date(now.getTime() + 86_400_000);
  const yesterday = new Date(now.getTime() - 86_400_000);
  let day: string;
  if (sameDay(x, now)) day = "Today";
  else if (sameDay(x, tomorrow)) day = "Tomorrow";
  else if (sameDay(x, yesterday)) day = "Yesterday";
  else day = `${pad(x.getDate())}.${pad(x.getMonth() + 1)}.${x.getFullYear()}`;
  return opts.time ? `${day}, ${formatTime12(x)}` : day;
}

/** "Mon, 26th Oct". */
export function fmtLongDate(d: Date): string {
  return `${["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()]}, ${ordinal(d.getDate())} ${MONTHS[d.getMonth()].slice(0, 3)}`;
}

/** "Monday, 26 October 2026". */
export function fmtFullDate(d: Date): string {
  return d.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" });
}

/** "2026-03-12" local day key. */
export function dayKey(input: Date | string): string {
  const x = new Date(input);
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}`;
}

/** Date → value for `<input type="datetime-local">` (24h wire format). */
export function toLocalInput(input: Date | string | null): string {
  if (!input) return "";
  const x = new Date(input);
  if (Number.isNaN(x.getTime())) return "";
  return `${x.getFullYear()}-${pad(x.getMonth() + 1)}-${pad(x.getDate())}T${pad(x.getHours())}:${pad(x.getMinutes())}`;
}

/** Countdown "04:32" / "1:04:32" (durations stay numeric). */
export function countdown(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  return h > 0 ? `${h}:${pad(m)}:${pad(r)}` : `${pad(m)}:${pad(r)}`;
}

const PARTS: { label: string; from: number; to: number }[] = [
  { label: "Late Night", from: 0, to: 5 },
  { label: "Early Morning", from: 5, to: 8 },
  { label: "Morning", from: 8, to: 12 },
  { label: "Midday", from: 12, to: 14 },
  { label: "Deep Work Hours", from: 14, to: 18 },
  { label: "Evening Wind-down", from: 18, to: 21 },
  { label: "Late Night", from: 21, to: 24 },
];

export function partOfDay(hour24: number): string {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  return PARTS.find((p) => h >= p.from && h < p.to)?.label ?? "Daytime";
}

export function greetingFor(hour24: number): string {
  const h = ((Math.floor(hour24) % 24) + 24) % 24;
  if (h < 5) return "Still awake";
  if (h < 12) return "Good morning";
  if (h < 18) return "Good afternoon";
  return "Good evening";
}

/** Human-friendly duration for speech: "1 hour 20 minutes". */
export function humanDuration(ms: number): string {
  const minutes = Math.max(0, Math.round(ms / 60_000));
  if (minutes < 1) return "less than a minute";
  const d = Math.floor(minutes / 1440);
  const h = Math.floor((minutes % 1440) / 60);
  const m = minutes % 60;
  const bits: string[] = [];
  if (d) bits.push(`${d} day${d === 1 ? "" : "s"}`);
  if (h) bits.push(`${h} hour${h === 1 ? "" : "s"}`);
  if (m && !d) bits.push(`${m} minute${m === 1 ? "" : "s"}`);
  return bits.join(" ");
}

/** Next occurrence of a clock time from `now`, or null if no repeat day matches in 8 days. */
export function nextOccurrence(time24: string, days: number[], now = new Date()): Date | null {
  const { hour, minute, meridiem } = splitTime24(time24);
  const target = Number(joinTime12(hour, minute, meridiem).split(":")[0]) * 60 + minute;
  const nowMinutes = now.getHours() * 60 + now.getMinutes();
  for (let add = 0; add < 8; add++) {
    const weekday = (now.getDay() + add) % 7;
    if (days.length > 0 && !days.includes(weekday)) continue;
    const delta = add * 1440 + target - nowMinutes;
    if (delta <= 0) continue;
    const d = new Date(now);
    d.setDate(d.getDate() + add);
    d.setHours(Math.floor(target / 60), target % 60, 0, 0);
    return d;
  }
  return null;
}
