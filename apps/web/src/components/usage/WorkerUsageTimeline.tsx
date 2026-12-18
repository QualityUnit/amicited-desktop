import type { WorkerHistory, WorkerReward } from "@amicited/cloud-client/workers";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import { formatCount } from "@t3tools/shared/usageFormat";
import { useState } from "react";

import {
  formatCredits,
  workerAdPlatforms,
  workerKinds,
} from "~/amicited/workers/workerPresentation";
import { cn } from "~/lib/utils";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const outcomes = {
  completed: { label: "Completed", color: "bg-success-foreground" },
  failed: { label: "Failed", color: "bg-destructive-foreground" },
  unavailable: { label: "Source unavailable", color: "bg-warning-foreground" },
  cancelled: { label: "Cancelled", color: "bg-muted-foreground" },
} as const;

const rewardStates = {
  available: { label: "Released", color: "bg-success-foreground" },
  pending_verification: { label: "Pending verification", color: "bg-info-foreground" },
  pending_reward: { label: "Pending reward", color: "bg-info-foreground" },
  under_review: { label: "Under review", color: "bg-warning-foreground" },
  rejected: { label: "Rejected", color: "bg-destructive-foreground" },
  reversed: { label: "Reversed", color: "bg-destructive-foreground" },
  personal: { label: "Personal task", color: "bg-muted-foreground" },
} as const;

type Outcome = keyof typeof outcomes;
type TimelineReward = Pick<WorkerReward, "credits"> & {
  readonly status: keyof typeof rewardStates;
};

interface TimelineTask {
  readonly task: WorkerHistory;
  readonly time: number;
  readonly outcome: Outcome;
  readonly reward?: TimelineReward | undefined;
}

const outcomeOrder = ["completed", "failed", "unavailable", "cancelled"] as const;
const rewardOrder = [
  "available",
  "pending_verification",
  "pending_reward",
  "under_review",
  "rejected",
  "reversed",
  "personal",
] as const;

const detailTime = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "medium",
});
const days = new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" });
const minutes = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });
const seconds = new Intl.DateTimeFormat(undefined, {
  hour: "numeric",
  minute: "2-digit",
  second: "2-digit",
});
const formatProcessingTime = (ms: number) => (ms === 0 ? "0ms" : formatDuration(ms));
const creditAmount = (value: number) => `${formatCredits(value)} credits`;

function timelineTasks(history: readonly WorkerHistory[], rewards: readonly WorkerReward[]) {
  const rewardByAssignment = new Map(rewards.map((reward) => [reward.assignmentId, reward]));
  return history
    .flatMap((task): TimelineTask[] => {
      const time = Date.parse(task.finishedAt);
      if (!Number.isFinite(time)) return [];
      const ad = task.adDiscovery?.outcome;
      const outcome =
        task.status === "completed" && (ad === "access_denied" || ad === "unavailable")
          ? "unavailable"
          : task.status;
      const personal =
        task.community === false ||
        task.kind === "ads.discover" ||
        task.kind === "website.discover_external_links";
      const reward: TimelineReward | undefined =
        rewardByAssignment.get(task.assignmentId) ??
        (personal ? { credits: 0, status: "personal" } : undefined);
      return [{ task, time, outcome, reward }];
    })
    .sort((left, right) => left.time - right.time);
}

function amountAxis(values: readonly number[], format: (value: number) => string) {
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const at = (value: number) => (max === min ? 88 : 12 + (76 * (max - value)) / (max - min));
  const middle = (max + min) / 2;
  const valuesToLabel =
    max === min
      ? [0]
      : [
          max,
          ...(format(middle) !== format(max) && format(middle) !== format(min) ? [middle] : []),
          min,
        ];
  const guides = valuesToLabel.map((value) => ({ position: at(value), label: format(value) }));
  return { at, guides };
}

function detailFor(entry: TimelineTask) {
  const { task, time, outcome, reward } = entry;
  const outcomeLabel =
    task.adDiscovery?.outcome === "access_denied" ? "Access denied" : outcomes[outcome].label;
  const platform = task.adDiscovery ? workerAdPlatforms[task.adDiscovery.platform] : null;
  return [
    detailTime.format(time),
    [`Worker ${task.slot}`, workerKinds[task.kind], platform, outcomeLabel]
      .filter(Boolean)
      .join(" · "),
    task.durationMs === undefined
      ? "Processing time not recorded"
      : `${formatProcessingTime(task.durationMs)} processing time`,
    reward
      ? `${creditAmount(reward.credits)} · ${rewardStates[reward.status].label}`
      : "No credit record",
  ];
}

interface Point {
  readonly id: string;
  readonly x: number;
  readonly y: number;
  readonly color: string;
  readonly details: readonly string[];
}

interface Guide {
  readonly label: string;
  readonly position: number;
}

function TimelinePlot({
  name,
  points,
  guides,
  axis,
}: {
  name: string;
  points: readonly Point[];
  guides: readonly Guide[];
  axis: readonly { time: number; label: string; date?: string | undefined }[];
}) {
  const [active, setActive] = useState<string>();
  const tabStop = points.find((point) => point.id === active)?.id ?? points[0]?.id;
  return (
    <div className="grid grid-cols-[5.5rem_minmax(0,1fr)] gap-x-2 gap-y-1 sm:grid-cols-[7rem_minmax(0,1fr)]">
      <div className="relative my-2 text-end" aria-hidden>
        {guides.map(({ label, position }) => (
          <span
            key={position}
            className="absolute inset-x-0 -translate-y-1/2 text-xs leading-tight text-muted-foreground"
            style={{ top: `${position}%` }}
          >
            {label}
          </span>
        ))}
      </div>
      <div
        role="group"
        aria-label={`${name} timeline. Use the arrow keys to explore task points.`}
        className="relative mx-2 my-2 h-32"
        onKeyDown={(event) => {
          if (!["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) return;
          const index = points.findIndex((point) => point.id === tabStop);
          const next =
            event.key === "Home"
              ? 0
              : event.key === "End"
                ? points.length - 1
                : index + (event.key === "ArrowRight" ? 1 : -1);
          const button = event.currentTarget.querySelectorAll("button")[next];
          if (!button) return;
          event.preventDefault();
          event.stopPropagation();
          button.focus();
        }}
      >
        {guides.map(({ position }) => (
          <div
            key={position}
            aria-hidden
            className="absolute inset-x-0 border-t border-border"
            style={{ top: `${position}%` }}
          />
        ))}
        {[0, 50, 100].map((position) => (
          <div
            key={position}
            aria-hidden
            className="absolute inset-y-0 border-s border-border/70"
            style={{ insetInlineStart: `${position}%` }}
          />
        ))}
        {points.map(({ id, x, y, color, details }) => (
          <Tooltip key={id}>
            <TooltipTrigger
              render={
                <button
                  type="button"
                  tabIndex={tabStop === id ? 0 : -1}
                  onFocus={() => setActive(id)}
                  aria-label={details.join(". ")}
                  className="absolute grid size-6 -translate-x-1/2 -translate-y-1/2 cursor-help place-items-center rounded-full focus-visible:z-10 focus-visible:outline-2 focus-visible:outline-ring rtl:translate-x-1/2"
                  style={{ insetInlineStart: `${x}%`, top: `${y}%` }}
                />
              }
            >
              <span className={cn("size-2.5 rounded-full ring-1 ring-background", color)} />
            </TooltipTrigger>
            <TooltipPopup>
              {details.map((line) => (
                <p key={line}>{line}</p>
              ))}
            </TooltipPopup>
          </Tooltip>
        ))}
      </div>
      <div
        aria-hidden
        className="col-start-2 flex justify-between gap-1 px-2 text-3xs tabular-nums text-muted-foreground"
      >
        {axis.map(({ time, label, date }) => (
          <span key={time} className="text-center">
            {date && <span className="block">{date}</span>}
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function WorkerUsageTimeline({
  history,
  rewards,
  offline,
}: {
  history: readonly WorkerHistory[];
  rewards: readonly WorkerReward[];
  offline: boolean;
}) {
  const tasks = timelineTasks(history, rewards);
  const first = tasks[0]?.time;
  const last = tasks.at(-1)?.time;
  if (first === undefined || last === undefined) {
    return (
      <section aria-label="Task activity" className="space-y-2 rounded-xl border p-4 sm:p-5">
        <h3 className="text-sm font-semibold">Task activity</h3>
        <p className="text-sm text-muted-foreground">
          No tasks recorded on this device for the selected workspace.
        </p>
      </section>
    );
  }
  const span = Math.max(last - first, 20_000);
  const start = (first + last - span) / 2;
  const axisFormat = span < 120_000 ? seconds : span > 3 * 86_400_000 ? days : minutes;
  const axis = [start, start + span / 2, start + span].map((time) => ({
    time,
    label: axisFormat.format(time),
    date: span >= 86_400_000 && axisFormat !== days ? days.format(time) : undefined,
  }));
  const counts = { completed: 0, failed: 0, unavailable: 0, cancelled: 0 };
  for (const { outcome } of tasks) counts[outcome] += 1;
  const usedOutcomes = outcomeOrder.filter(
    (outcome) => outcome === "completed" || outcome === "failed" || counts[outcome] > 0,
  );
  const outcomeY = new Map(
    usedOutcomes.map((outcome, index) => [outcome, ((index + 0.5) / usedOutcomes.length) * 100]),
  );
  const durations = tasks.flatMap((entry) =>
    entry.task.durationMs === undefined ? [] : [{ entry, amount: entry.task.durationMs }],
  );
  const credits = tasks.flatMap((entry) => (entry.reward ? [{ entry, reward: entry.reward }] : []));
  const durationAxis = amountAxis(
    durations.map(({ amount }) => amount),
    formatProcessingTime,
  );
  const creditAxis = amountAxis(
    credits.map(({ reward }) => reward.credits),
    formatCredits,
  );
  const rewardLegend = rewardOrder.filter((status) =>
    credits.some(({ reward }) => reward.status === status),
  );
  const point = (entry: TimelineTask, y: number, color: string): Point => ({
    id: entry.task.assignmentId,
    x: ((entry.time - start) / span) * 100,
    y,
    color,
    details: detailFor(entry),
  });

  return (
    <div className="space-y-4">
      <section aria-label="Task activity" className="space-y-3 rounded-xl border p-4 sm:p-5">
        <header className="space-y-1">
          <h3 className="text-sm font-semibold">Task activity</h3>
          <p className="text-xs text-muted-foreground">
            Latest {formatCount(tasks.length)} recorded {tasks.length === 1 ? "task" : "tasks"} on
            this device for the selected workspace.{" "}
            {offline ? "Showing last reported activity." : null}
          </p>
          <p className="text-xs text-muted-foreground">
            Hover over a point for details, or focus the chart and use the arrow keys to step
            through tasks, including overlapping points.
          </p>
        </header>
        <dl className="flex flex-wrap gap-x-5 gap-y-2">
          {usedOutcomes.map((outcome) => (
            <div key={outcome}>
              <dt className="text-xs text-muted-foreground">{outcomes[outcome].label}</dt>
              <dd className="font-semibold tabular-nums">{formatCount(counts[outcome])}</dd>
            </div>
          ))}
        </dl>
        <TimelinePlot
          name="Task activity"
          axis={axis}
          guides={usedOutcomes.map((outcome) => ({
            label: outcomes[outcome].label,
            position: outcomeY.get(outcome)!,
          }))}
          points={tasks.map((entry) =>
            point(entry, outcomeY.get(entry.outcome)!, outcomes[entry.outcome].color),
          )}
        />
      </section>
      <section aria-label="Processing time" className="space-y-3 rounded-xl border p-4 sm:p-5">
        <header className="space-y-1">
          <h3 className="text-sm font-semibold">Processing time</h3>
          <p className="text-xs text-muted-foreground">
            {durations.length
              ? `${formatCount(durations.length)} of ${formatCount(tasks.length)} tasks measured. Queue and submission wait are excluded.`
              : "No processing times recorded for these tasks yet."}
          </p>
        </header>
        {durations.length ? (
          <TimelinePlot
            name="Processing time"
            axis={axis}
            guides={durationAxis.guides}
            points={durations.map(({ entry, amount }) =>
              point(entry, durationAxis.at(amount), outcomes[entry.outcome].color),
            )}
          />
        ) : null}
      </section>
      <section aria-label="Credits per task" className="space-y-3 rounded-xl border p-4 sm:p-5">
        <header className="space-y-1">
          <h3 className="text-sm font-semibold">Credits per task</h3>
          <p className="text-xs text-muted-foreground">
            {credits.length
              ? `${formatCount(credits.length)} of ${formatCount(tasks.length)} tasks have known credit amounts. Only released rewards count toward earnings.`
              : "No credit amounts recorded for these tasks yet."}
          </p>
        </header>
        {credits.length ? (
          <>
            <ul
              aria-label="Credit status"
              className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-muted-foreground"
            >
              {rewardLegend.map((status) => (
                <li key={status} className="flex items-center gap-1.5">
                  <span
                    className={cn("size-2 rounded-full", rewardStates[status].color)}
                    aria-hidden
                  />
                  {rewardStates[status].label}
                </li>
              ))}
            </ul>
            <TimelinePlot
              name="Credits per task"
              axis={axis}
              guides={creditAxis.guides}
              points={credits.map(({ entry, reward }) =>
                point(entry, creditAxis.at(reward.credits), rewardStates[reward.status].color),
              )}
            />
          </>
        ) : null}
      </section>
    </div>
  );
}
