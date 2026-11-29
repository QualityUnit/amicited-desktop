import {
  MIN_SCHEDULED_TASK_INTERVAL_MS,
  type AgentRun,
  type AgentSaveInput,
  type ScheduledTaskSchedule,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { toDateTimeLocalValue } from "../components/settings/scheduledTasksSettings.logic";

export const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
export const defaultAgentSchedule = { type: "fixed_time", timeOfDay: "09:00" } as const;
const hourMs = 60 * MIN_SCHEDULED_TASK_INTERVAL_MS;

// Mirrors apps/server/src/scheduledTasks/Schedule.ts so the preview matches the scheduler.
function parseScheduledTimeOfDay(value: string): { hour: number; minute: number } | null {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(value.trim());
  if (!match) return null;
  return { hour: Number(match[1]), minute: Number(match[2]) };
}

function nextScheduledRunAt(
  schedule: ScheduledTaskSchedule,
  from: DateTime.DateTime,
): DateTime.DateTime | null {
  if (schedule.type === "webhook") return null;
  if (schedule.type === "once") {
    const runAt = DateTime.make(schedule.runAt);
    return Option.isSome(runAt) &&
      DateTime.toEpochMillis(runAt.value) > DateTime.toEpochMillis(from)
      ? runAt.value
      : null;
  }
  if (schedule.type === "interval") {
    return DateTime.addDuration(from, Math.max(schedule.everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS));
  }
  const time = parseScheduledTimeOfDay(schedule.timeOfDay);
  if (time === null) return null;
  const days =
    schedule.weekdays && schedule.weekdays.length > 0 ? new Set(schedule.weekdays) : null;
  for (let offset = 0; offset <= 7; offset += 1) {
    const candidate = DateTime.setParts(DateTime.add(from, { days: offset }), {
      hour: time.hour,
      minute: time.minute,
      second: 0,
      millisecond: 0,
    });
    if (DateTime.toEpochMillis(candidate) <= DateTime.toEpochMillis(from)) continue;
    if (days !== null && !days.has(DateTime.toParts(candidate).weekDay)) continue;
    return candidate;
  }
  return null;
}

export type ScheduleDraft = {
  mode: ScheduledTaskSchedule["type"];
  amount: string;
  unit: "minutes" | "hours";
  time: string;
  days: readonly number[];
  catchUp: boolean;
  once: string;
  savedOnce: string | null;
};

export function scheduleDraft(schedule: ScheduledTaskSchedule): ScheduleDraft {
  const everyMs = schedule.type === "interval" ? schedule.everyMs : 0;
  const hours = everyMs > 0 && everyMs % hourMs === 0;
  const savedOnce = schedule.type === "once" ? schedule.runAt : null;
  return {
    mode: schedule.type,
    amount: everyMs ? String(everyMs / (hours ? hourMs : MIN_SCHEDULED_TASK_INTERVAL_MS)) : "6",
    unit: hours || !everyMs ? "hours" : "minutes",
    time: schedule.type === "fixed_time" ? schedule.timeOfDay.padStart(5, "0") : "09:00",
    days: schedule.type === "fixed_time" ? (schedule.weekdays ?? []) : [],
    catchUp: schedule.type === "fixed_time" && schedule.catchUp === true,
    once: savedOnce ? toDateTimeLocalValue(new Date(savedOnce)) : "",
    savedOnce,
  };
}

export function agentScheduleFromDraft(draft: ScheduleDraft): AgentSaveInput["schedule"] | null {
  switch (draft.mode) {
    case "webhook":
      return "keep";
    case "interval": {
      const amount = Number(draft.amount);
      const everyMs = amount * (draft.unit === "hours" ? hourMs : MIN_SCHEDULED_TASK_INTERVAL_MS);
      return Number.isInteger(amount) &&
        Number.isSafeInteger(everyMs) &&
        everyMs >= MIN_SCHEDULED_TASK_INTERVAL_MS
        ? { type: "interval", everyMs }
        : null;
    }
    case "fixed_time":
      return parseScheduledTimeOfDay(draft.time)
        ? {
            type: "fixed_time",
            timeOfDay: draft.time,
            weekdays: draft.days,
            catchUp: draft.catchUp,
          }
        : null;
    case "once": {
      if (!draft.once) return null;
      const date = new Date(draft.once);
      if (!Number.isFinite(date.getTime()) || toDateTimeLocalValue(date) !== draft.once)
        return null;
      if (draft.savedOnce && toDateTimeLocalValue(new Date(draft.savedOnce)) === draft.once)
        return { type: "once", runAt: draft.savedOnce };
      return { type: "once", runAt: date.toISOString() };
    }
  }
}

export function scheduleSummary(schedule: ScheduledTaskSchedule): string {
  switch (schedule.type) {
    case "webhook":
      return "Runs when an external request arrives";
    case "interval": {
      const hours = schedule.everyMs % hourMs === 0;
      const amount =
        Math.max(schedule.everyMs, MIN_SCHEDULED_TASK_INTERVAL_MS) /
        (hours ? hourMs : MIN_SCHEDULED_TASK_INTERVAL_MS);
      return `Every ${amount} ${hours ? "hour" : "minute"}${amount === 1 ? "" : "s"}`;
    }
    case "once":
      return `Once on ${formatRunTime(schedule.runAt)}`;
    case "fixed_time": {
      const days = [...new Set(schedule.weekdays ?? [])].toSorted();
      const period =
        !days.length || days.length === 7
          ? "day"
          : days.join() === "1,2,3,4,5"
            ? "weekday"
            : days.map((day) => weekdays[day]).join(", ");
      return `Every ${period} at ${schedule.timeOfDay.replace(/^0/, "")}`;
    }
  }
}

export function formatRunTime(iso: string) {
  const date = new Date(iso);
  const day = date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  const time = date.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
  return `${day} at ${time}`;
}

export function previewAgentRuns(
  schedule: ScheduledTaskSchedule,
  now: Date,
  first?: string,
  scheduleTimeZone?: string,
) {
  const timeZone =
    scheduleTimeZone === undefined
      ? DateTime.zoneMakeLocal()
      : DateTime.zoneMakeNamedUnsafe(scheduleTimeZone);
  let from = DateTime.makeZonedUnsafe(now, { timeZone });
  const runs: string[] = [];
  if (first) {
    runs.push(first);
    from = DateTime.setZone(DateTime.makeUnsafe(first), from.zone);
  }
  while (runs.length < 3) {
    const next = nextScheduledRunAt(schedule, from);
    if (!next) break;
    runs.push(DateTime.formatIso(next));
    from = DateTime.setZone(next, from.zone);
  }
  return runs;
}

export const runStatus = {
  running: "Running",
  done: "Done",
  failed: "Failed",
  missed: "Missed",
} as const;

export function runTime(run: AgentRun) {
  return run.scheduledAt ?? run.startedAt ?? run.finishedAt;
}

function dayKey(date: Date) {
  return `${date.getFullYear()}-${date.getMonth()}-${date.getDate()}`;
}

export function agentDayStrip(runs: readonly AgentRun[], now: Date) {
  const byDay = new Map<string, { at: string; run: AgentRun }>();
  for (const run of runs) {
    const at = runTime(run);
    if (!at) continue;
    const key = dayKey(new Date(at));
    const previous = byDay.get(key);
    if (!previous || previous.at < at) byDay.set(key, { at, run });
  }
  return Array.from({ length: 14 }, (_, index) => {
    const date = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 13 + index);
    return { date, run: byDay.get(dayKey(date))?.run };
  });
}
