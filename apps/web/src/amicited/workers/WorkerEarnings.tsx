import type { WorkerHistory, WorkerReward, WorkerSnapshot } from "@amicited/cloud-client/workers";
import { ChevronRightIcon } from "lucide-react";
import { useState } from "react";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { isElectron } from "~/env";

import { displayEarnings, formatCredits, workerKinds, workerSlots } from "./workerPresentation";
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
        <p className="text-xs text-muted-foreground">
          <time dateTime={at}>{formatDateTimeShort(at)}</time>
          {task
            ? ` · ${{ completed: "Completed", failed: "Failed", cancelled: "Cancelled" }[task.status]}`
            : null}
        </p>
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
  const [selected, setSelected] = useState<number | null>(null);
  const now = useNowMinute();
  const { snapshot, offline } = controller;
  if (snapshot?.supported === false) return null;
  if (!snapshot)
    return (
      <section aria-label="Worker earnings" className="space-y-2 rounded-xl border p-4 sm:p-5">
        <h2 className="font-semibold">Worker earnings</h2>
        <p role="status" className="text-sm text-muted-foreground">
          {offline ? "Earnings unavailable" : "Loading earnings…"}
        </p>
      </section>
    );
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
    <section aria-label="Worker earnings" className="space-y-4 rounded-xl border p-4 sm:p-5">
      <header className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="font-semibold">Worker earnings</h2>
        <p className="text-xs text-muted-foreground">
          {notice ?? "Today’s total follows your local time zone."}
        </p>
      </header>
      <dl className="grid gap-3 sm:grid-cols-5">
        {totals.map(([label, total]) => (
          <div key={label} className="rounded-lg bg-muted/50 px-3 py-2.5">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-sm font-medium tabular-nums">
              {total === undefined ? "–" : `${formatCredits(total)} credits`}
            </dd>
          </div>
        ))}
      </dl>
      {slots.length ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full text-start text-sm">
            <thead className="text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="p-2 text-start font-medium">
                  Worker
                </th>
                <th scope="col" className="p-2 text-end font-medium">
                  Earned today
                </th>
                <th scope="col" className="p-2 text-end font-medium">
                  Earned all time
                </th>
                <th scope="col" className="p-2 text-end font-medium">
                  History
                </th>
              </tr>
            </thead>
            <tbody>
              {slots.map(({ slot, earnedToday, earnedAllTime }) => (
                <tr key={slot} className="border-b last:border-b-0">
                  <th scope="row" className="p-2 text-start font-medium">
                    Worker {slot}
                  </th>
                  <td className="p-2 text-end tabular-nums">
                    {hasToday ? formatCredits(earnedToday) : "–"}
                  </td>
                  <td className="p-2 text-end tabular-nums">
                    {earnings ? formatCredits(earnedAllTime) : "–"}
                  </td>
                  <td className="p-2 text-end">
                    <Button
                      variant="ghost"
                      size="compact"
                      aria-label={`Worker ${slot} reward history`}
                      aria-pressed={selected === slot}
                      onClick={() => setSelected(selected === slot ? null : slot)}
                    >
                      History <ChevronRightIcon />
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No workers configured on this connection.</p>
      )}
      <div className="space-y-2 border-t pt-3">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {selected === null ? "Recent activity" : `Worker ${selected} reward history`}
          </h3>
          {selected === null ? null : (
            <Button variant="ghost" size="compact" onClick={() => setSelected(null)}>
              All workers
            </Button>
          )}
        </div>
        <WorkerRewardHistory snapshot={snapshot} controller={controller} slot={selected} />
      </div>
    </section>
  );
}
