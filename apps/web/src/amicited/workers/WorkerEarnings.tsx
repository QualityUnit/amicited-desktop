import type { WorkerHistory, WorkerReward, WorkerSnapshot } from "@amicited/cloud-client/workers";
import { useState } from "react";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";

import { Button } from "~/components/ui/button";
import { WorkerUsageTimeline } from "~/components/usage/WorkerUsageTimeline";
import { useNowMinute } from "~/hooks/useNowMinute";
import { isElectron } from "~/env";

import { displayEarnings, formatCredits, workerKinds, workerSlots } from "./workerPresentation";
import { WorkerScanDetails } from "./WorkerScanDetails";
import { useWorkers, type WorkersController } from "./workerRpc";

const rewardStatuses = {
  pending_verification: "Pending verification",
  pending_reward: "Pending reward",
  available: "Available",
  under_review: "Under review",
  rejected: "Rejected",
  reversed: "Reversed",
} satisfies Record<WorkerReward["status"], string>;

export function WorkerRewardHistory({
  snapshot,
  controller,
  slot,
}: {
  snapshot: WorkerSnapshot;
  controller: WorkersController;
  slot: number | null;
}) {
  const localTasks = snapshot.history.filter((task) => slot === null || task.slot === slot);
  const rewards = (snapshot.earnings?.history ?? []).filter(
    (reward) => slot === null || reward.slot === slot,
  );
  const taskByAssignment = new Map(snapshot.history.map((task) => [task.assignmentId, task]));
  const rewarded = new Set(rewards.map((reward) => reward.assignmentId));
  const history = [
    ...rewards.map((reward) => ({
      assignmentId: reward.assignmentId,
      at: taskByAssignment.get(reward.assignmentId)?.finishedAt ?? reward.createdAt,
      task: taskByAssignment.get(reward.assignmentId),
      reward,
    })),
    ...localTasks
      .filter((task) => !rewarded.has(task.assignmentId))
      .map((task) => ({
        assignmentId: task.assignmentId,
        at: task.finishedAt,
        task,
        reward: undefined,
      })),
  ].sort((a, b) => b.at.localeCompare(a.at));

  if (!history.length) {
    return (
      <p className="text-sm text-muted-foreground">
        {controller.offline || snapshot.earningsStatus === "stale"
          ? "Recent activity may be out of date."
          : "No tasks recorded yet."}
      </p>
    );
  }
  return (
    <ul className="divide-y rounded-lg border" aria-label="Task and reward history">
      {history.map(({ assignmentId, at, task, reward }) => (
        <RewardRow key={assignmentId} at={at} task={task} reward={reward} controller={controller} />
      ))}
    </ul>
  );
}

function RewardRow({
  at,
  task,
  reward,
  controller,
}: {
  at: string;
  task: WorkerHistory | undefined;
  reward: WorkerReward | undefined;
  controller: WorkersController;
}) {
  const [request, setRequest] = useState<"sending" | "sent" | "error" | null>(null);
  const eligible = reward?.status === "under_review" || reward?.status === "rejected";

  async function requestReview() {
    if (!reward) return;
    setRequest("sending");
    setRequest((await controller.review(reward.assignmentId)) ? "sent" : "error");
  }

  return (
    <li className="flex flex-wrap items-start justify-between gap-3 p-3 text-sm">
      <div className="space-y-0.5">
        <p className="font-medium">
          {task ? workerKinds[task.kind] : "Community task"} · Worker {task?.slot ?? reward?.slot}
        </p>
        {task?.scan ? (
          <WorkerScanDetails scan={task.scan} finishedAt={at} />
        ) : (
          <p className="text-xs text-muted-foreground">
            <time dateTime={at}>{formatDateTimeShort(at)}</time>
            {task
              ? ` · ${{ completed: "Completed", failed: "Failed", cancelled: "Cancelled" }[task.status]}`
              : null}
          </p>
        )}
        {reward?.reason ? <p className="text-xs text-muted-foreground">{reward.reason}</p> : null}
        {reward?.releaseAt && reward.status === "pending_reward" ? (
          <p className="text-xs text-muted-foreground">
            Expected release{" "}
            <time dateTime={reward.releaseAt}>{formatDateTimeShort(reward.releaseAt)}</time>
          </p>
        ) : null}
        {eligible && request !== "sent" ? (
          <Button
            variant="outline"
            size="compact"
            disabled={!controller.canReview || request === "sending"}
            onClick={() => void requestReview()}
          >
            {request === "sending" ? "Requesting review…" : "Request review"}
          </Button>
        ) : null}
        {request === "error" ? <p role="alert">Could not request review. Try again.</p> : null}
        {request === "sent" ? <p role="status">Review requested</p> : null}
      </div>
      {reward ? (
        <div className="text-end">
          <p className="font-medium tabular-nums">{formatCredits(reward.credits)} credits</p>
          <p className="text-xs text-muted-foreground">{rewardStatuses[reward.status]}</p>
        </div>
      ) : task?.community && task.status === "completed" && task.scan?.outcome === "complete" ? (
        <span className="text-xs text-muted-foreground">Pending verification</span>
      ) : (
        <span className="text-xs text-muted-foreground">No reward recorded</span>
      )}
    </li>
  );
}

export function WorkerEarningsSection() {
  return isElectron ? <WorkerEarningsConnection /> : null;
}

function WorkerEarningsConnection() {
  return <WorkerEarningsPanel controller={useWorkers()} />;
}

export function WorkerEarningsPanel({ controller }: { controller: WorkersController }) {
  const now = useNowMinute();
  const { snapshot, offline } = controller;
  if (!snapshot || !snapshot.supported) {
    return (
      <section aria-label="Worker usage" className="space-y-2 rounded-xl border p-4 sm:p-5">
        <h2 className="font-semibold">Worker usage</h2>
        <p role="status" className="text-sm text-muted-foreground">
          {snapshot?.supported === false
            ? "Background workers are unavailable in this environment."
            : offline
              ? "Worker usage is unavailable while this device is disconnected."
              : "Loading worker usage…"}
        </p>
      </section>
    );
  }
  const earnings = snapshot.earnings;
  const { hasToday, notice } = displayEarnings(snapshot, offline, now);
  const slots = workerSlots(snapshot);
  const totals = [
    ["Earned today", hasToday ? earnings?.earnedToday : undefined],
    ["Earned all time", earnings?.earnedAllTime],
    ["Available", earnings?.available],
    ["Pending", earnings?.pending],
    ["Under review", earnings?.held],
  ] as const;

  return (
    <section aria-label="Worker usage" className="space-y-5">
      <div className="space-y-4 rounded-xl border p-4 sm:p-5">
        <header className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className="font-semibold">Worker earnings</h2>
            <p className="text-xs text-muted-foreground">
              {notice ?? "Today follows your local time zone."}
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Only eligible community tasks earn credits. Personal tasks, including your own Ad
            Library searches, count toward activity.
          </p>
        </header>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
          {totals.map(([label, total], index) => (
            <div key={label} className="min-w-0 rounded-lg bg-muted/50 px-3 py-2.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-words text-base font-semibold tabular-nums">
                <span>{total === undefined ? "–" : `${formatCredits(total)} credits`}</span>
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                  {index < 2 ? "This device" : "Account balance"}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <WorkerUsageTimeline
        communityEnabled={snapshot.settings.community}
        hourly={snapshot.hourly ?? []}
        daily={snapshot.daily ?? []}
        now={now}
        offline={offline}
      />
      <WorkerCreditTotals slots={slots} hasToday={hasToday} hasEarnings={earnings !== null} />
    </section>
  );
}

function WorkerCreditTotals({
  slots,
  hasToday,
  hasEarnings,
}: {
  slots: ReturnType<typeof workerSlots>;
  hasToday: boolean;
  hasEarnings: boolean;
}) {
  return (
    <section
      aria-label="Credits by worker"
      className="min-w-0 space-y-3 rounded-xl border p-4 sm:p-5"
    >
      <header className="space-y-1">
        <h3 className="text-sm font-semibold">Credits by worker</h3>
      </header>
      {slots.length ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full table-fixed text-start text-sm">
            <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-2 pe-2 text-start font-medium">
                  Worker
                </th>
                <th scope="col" className="px-2 py-2 text-end font-medium">
                  Earned today
                </th>
                <th scope="col" className="ps-2 py-2 text-end font-medium">
                  Earned all time
                </th>
              </tr>
            </thead>
            <tbody>
              {slots.map(({ slot, earnedToday, earnedAllTime }) => (
                <tr key={slot} className="border-b last:border-b-0">
                  <th scope="row" className="py-2 pe-2 text-start font-medium">
                    Worker {slot}
                  </th>
                  <td className="px-2 py-2 text-end tabular-nums">
                    {hasToday ? formatCredits(earnedToday) : "–"}
                  </td>
                  <td className="ps-2 py-2 text-end tabular-nums">
                    {hasEarnings ? formatCredits(earnedAllTime) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No workers configured on this connection.</p>
      )}
    </section>
  );
}
