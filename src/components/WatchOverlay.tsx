"use client";
import { AlarmClock, Sunrise, Timer as TimerIcon, Globe2 } from "lucide-react";
import { useZ } from "@/lib/store";
import { Modal, cn } from "@/components/ui";
import { AnalogWatch } from "@/components/AnalogWatch";
import { useNow } from "@/components/ui";
import { formatAlarmTime, formatClock12, fmtFullDate, greetingFor, humanDuration, nextOccurrence, partOfDay } from "@/lib/time";

/** Full-size analog watch: the same 12-hour dial as the planner and alarms. */
export function WatchOverlay() {
  const { watchOpen, set, alarms, timers, events, theme } = useZ();
  const now = useNow(200);
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const nextAlarm = alarms
    .filter((a) => a.enabled)
    .map((a) => ({ alarm: a, at: nextOccurrence(a.time, a.days, now) }))
    .filter((x): x is { alarm: (typeof alarms)[number]; at: Date } => Boolean(x.at))
    .sort((a, b) => a.at.getTime() - b.at.getTime())[0];
  const nextEvent = events
    .filter((e) => new Date(e.endAt).getTime() > now.getTime())
    .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime())[0];
  const running = timers.filter((t) => t.status === "running" && t.endsAt);

  return (
    <Modal open={watchOpen} onClose={() => set({ watchOpen: false })} width="max-w-md">
      <div className="flex flex-col items-center pt-1">
        <div className={cn("rounded-full p-3", theme === 2 ? "bg-rose-50" : "bg-zinc-50")}>
          <AnalogWatch now={now} size={236} tone="light" />
        </div>
        <div className="mt-4 text-center">
          <div className="text-[34px] font-bold leading-none tracking-tight tabular-nums">{formatClock12(now, false)}</div>
          <div className="mt-1 text-[13px] tabular-nums text-zinc-500">{formatClock12(now, true)}</div>
          <div className="mt-1.5 text-[13px] text-zinc-700">{fmtFullDate(now)}</div>
          <div className="mt-0.5 text-[11.5px] text-zinc-400">
            {greetingFor(now.getHours())} · {partOfDay(now.getHours())}
          </div>
        </div>

        <div className="mt-5 w-full space-y-2">
          <div className="flex items-center gap-3 rounded-2xl bg-zinc-50 px-3.5 py-2.5">
            <Globe2 size={15} className="text-zinc-500" />
            <span className="text-[12.5px] text-zinc-600">Timezone</span>
            <span className="ml-auto text-[12.5px] font-medium tabular-nums">{tz}</span>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-zinc-50 px-3.5 py-2.5">
            <AlarmClock size={15} className="text-zinc-500" />
            <span className="text-[12.5px] text-zinc-600">Next alarm</span>
            <span className="ml-auto text-right text-[12.5px] font-medium">
              {nextAlarm ? `${nextAlarm.alarm.label} · ${formatAlarmTime(nextAlarm.alarm.time)}` : "None armed"}
              {nextAlarm && <span className="block text-[10.5px] font-normal text-zinc-400">in {humanDuration(nextAlarm.at.getTime() - now.getTime())}{nextAlarm.alarm.briefing ? " · briefing" : ""}</span>}
            </span>
          </div>
          <div className="flex items-center gap-3 rounded-2xl bg-zinc-50 px-3.5 py-2.5">
            {nextEvent ? <Sunrise size={15} className="text-zinc-500" /> : <TimerIcon size={15} className="text-zinc-500" />}
            <span className="text-[12.5px] text-zinc-600">{nextEvent ? "Next event" : "Timers"}</span>
            <span className="ml-auto text-right text-[12.5px] font-medium">
              {nextEvent ? `${nextEvent.title} · ${formatClock12(nextEvent.startAt, false)}` : running.length ? `${running.length} running` : "Calendar clear"}
            </span>
          </div>
        </div>
      </div>
    </Modal>
  );
}
