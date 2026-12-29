import type { WorkerHistory, WorkerReward, WorkerSnapshot } from "@amicited/cloud-client/workers";
import { useState } from "react";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";

import { Button } from "~/components/ui/button";
import {
  Table,
  TableHeader,
  TableHead,
  TableBody,
  TableCell,
  TableRow,
} from "~/components/ui/table";
import {
  ChevronLeftIcon,
  ChevronRightIcon,
  CircleCheckIcon,
  CircleAlertIcon,
  CircleMinusIcon,
} from "lucide-react";
import { cn } from "~/lib/utils";

import {
  formatCredits,
  formatScanBytes,
  outcomes,
  workerKinds,
  workerAdPlatforms,
} from "./workerPresentation";

import type { WorkersController } from "./workerRpc";

const rewardStatuses = {
  pending_verification: "Pending verification",
  pending_reward: "Pending reward",
  available: "Available",
  under_review: "Under review",
  rejected: "Rejected",
  reversed: "Reversed",
} satisfies Record<WorkerReward["status"], string>;

const pageSize = 50;

export function WorkerRewardHistory({
  snapshot,
  controller,
}: {
  snapshot: WorkerSnapshot;
  controller: WorkersController;
}) {
  const [index, setIndex] = useState(0);
  const taskByAssignment = new Map<string, WorkerHistory>();
  for (const task of snapshot.history) {
    if (!taskByAssignment.has(task.assignmentId)) taskByAssignment.set(task.assignmentId, task);
  }
  const rewardByAssignment = new Map<string, WorkerReward>();
  for (const reward of snapshot.earnings?.history ?? []) {
    if (taskByAssignment.get(reward.assignmentId)?.scan?.communityPeerCheck) continue;
    if (!rewardByAssignment.has(reward.assignmentId))
      rewardByAssignment.set(reward.assignmentId, reward);
  }
  const history = [
    ...Array.from(rewardByAssignment.values(), (reward) => ({
      assignmentId: reward.assignmentId,
      at: taskByAssignment.get(reward.assignmentId)?.finishedAt ?? reward.createdAt,
      task: taskByAssignment.get(reward.assignmentId),
      reward,
    })),
    ...Array.from(taskByAssignment.values())
      .filter((task) => !rewardByAssignment.has(task.assignmentId))
      .map((task) => ({
        assignmentId: task.assignmentId,
        at: task.finishedAt,
        task,
        reward: undefined,
      })),
  ].sort((a, b) => Date.parse(b.at) - Date.parse(a.at));

  const pages = Math.ceil(history.length / pageSize);
  const current = Math.min(index, Math.max(0, pages - 1));
  const start = current * pageSize;
  const visible = history.slice(start, start + pageSize);
  return (
    <section className="min-w-0 space-y-3 pt-2">
      <header className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-2 bg-background py-2">
        <h2 className="text-title font-semibold tracking-tight">Task and reward history</h2>
        {history.length > 0 ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground tabular-nums">
            <span aria-live="polite">
              {start + 1}–{start + visible.length} of {history.length}
            </span>
            {pages > 1 ? (
              <>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Previous history page"
                  disabled={current === 0}
                  onClick={() => setIndex(current - 1)}
                >
                  <ChevronLeftIcon />
                </Button>
                <Button
                  size="icon-sm"
                  variant="outline"
                  aria-label="Next history page"
                  disabled={current + 1 >= pages}
                  onClick={() => setIndex(current + 1)}
                >
                  <ChevronRightIcon />
                </Button>
              </>
            ) : null}
          </div>
        ) : null}
      </header>
      {controller.offline || snapshot.earningsStatus === "stale" ? (
        <p className="text-xs text-muted-foreground">Recent activity may be out of date.</p>
      ) : null}
      <PartnerScanSummary tasks={taskByAssignment} rewards={rewardByAssignment} />
      <div className="overflow-hidden rounded-xl border bg-background px-2 tabular-nums shadow-xs">
        {!visible.length ? (
          <p className="p-6 text-center text-body text-muted-foreground">No tasks recorded yet.</p>
        ) : (
          <Table aria-label="Task and reward history">
            <TableHeader>
              <TableRow>
                <TableHead>Finished</TableHead>
                <TableHead>Worker</TableHead>
                <TableHead>Task</TableHead>
                <TableHead>Result</TableHead>
                <TableHead className="text-end">Duration</TableHead>
                <TableHead className="text-end">Reward</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map(({ assignmentId, at, task, reward }) => (
                <RewardRow
                  key={assignmentId}
                  at={at}
                  task={task}
                  reward={reward}
                  controller={controller}
                />
              ))}
            </TableBody>
          </Table>
        )}
      </div>
    </section>
  );
}

function PartnerScanSummary({
  tasks,
  rewards,
}: {
  tasks: ReadonlyMap<string, WorkerHistory>;
  rewards: ReadonlyMap<string, WorkerReward>;
}) {
  let scans = 0;
  let completed = 0;
  let unchanged = 0;
  let downloads = 0;
  let bytes = 0;
  let verifying = 0;
  let awaitingRelease = 0;
  let paid = 0;
  for (const task of tasks.values()) {
    if (task.kind !== "website.discover_external_links") continue;
    scans++;
    const scan = task.scan;
    if (scan?.downloadedBytes !== undefined) {
      bytes += scan.downloadedBytes;
      downloads++;
    }
    if (
      task.status !== "completed" ||
      (scan?.outcome !== "complete" && scan?.outcome !== "unchanged")
    )
      continue;
    completed++;
    if (scan.outcome === "unchanged") unchanged++;
    const reward = rewards.get(task.assignmentId);
    if (reward?.status === "pending_verification") verifying++;
    if (reward?.status === "pending_reward") awaitingRelease++;
    if (reward?.status === "available") paid++;
  }
  if (!scans) return null;
  const stats = [
    ["Pages processed", completed.toLocaleString()],
    [
      "Unchanged",
      completed
        ? `${unchanged.toLocaleString()} (${Math.round((100 * unchanged) / completed)}%)`
        : "–",
    ],
    [
      downloads < scans ? "Recorded downloads" : "Downloaded",
      downloads ? formatScanBytes(bytes) : "–",
    ],
  ];
  return (
    <section aria-label="Recent partner scans" className="space-y-2 rounded-xl border p-3">
      <header className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <h3 className="text-sm font-semibold">Partner scans</h3>
        <span className="text-xs text-muted-foreground">Recent history on this device</span>
      </header>
      <dl className="grid grid-cols-3 gap-2">
        {stats.map(([label, value]) => (
          <div key={label} className="min-w-0 rounded-lg bg-muted/50 px-3 py-2">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="mt-1 text-body font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      {verifying + awaitingRelease + paid > 0 ? (
        <p className="text-xs text-muted-foreground tabular-nums">
          Community scans · {verifying} awaiting verification · {awaitingRelease} verified, awaiting
          release · {paid} paid
        </p>
      ) : null}
    </section>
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

  const scan = task?.scan;
  const target = scan?.target;
  const label = scan
    ? outcomes[scan.outcome]
    : task
      ? { completed: "Completed", failed: "Failed", cancelled: "Cancelled" }[task.status]
      : null;
  const success = scan
    ? scan.outcome === "complete" || scan.outcome === "unchanged"
    : task?.status === "completed";
  const cancelled = scan ? scan.outcome === "cancelled" : task?.status === "cancelled";
  const Icon = success ? CircleCheckIcon : cancelled ? CircleMinusIcon : CircleAlertIcon;
  const details = [
    scan?.downloadedBytes === undefined ? null : formatScanBytes(scan.downloadedBytes),
    scan?.linkCount === undefined ? null : `${scan.linkCount.toLocaleString()} links`,
    scan?.targetDomainCount === undefined
      ? null
      : `${scan.targetDomainCount.toLocaleString()} domains`,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <TableRow>
      <TableCell>
        <time className="text-muted-foreground" dateTime={at}>
          {formatDateTimeShort(at)}
        </time>
      </TableCell>
      <TableCell>Worker {task?.slot ?? reward?.slot}</TableCell>
      <TableCell className="max-w-64">
        <p className="truncate text-body font-medium">
          {target ? <bdi>{target.domain}</bdi> : task ? workerKinds[task.kind] : "Community task"}
        </p>
        {target ? (
          <p className="truncate text-muted-foreground">
            <bdi>{target.path}</bdi>
          </p>
        ) : task?.adDiscovery ? (
          <p className="text-muted-foreground">{workerAdPlatforms[task.adDiscovery.platform]}</p>
        ) : null}
      </TableCell>
      <TableCell>
        {label ? (
          <span
            className={cn(
              "inline-flex items-center gap-1.5 font-medium",
              success
                ? "text-success-foreground"
                : cancelled
                  ? "text-muted-foreground"
                  : "text-destructive",
            )}
          >
            <Icon className="size-3.5" aria-hidden="true" />
            {label}
          </span>
        ) : (
          "–"
        )}
        {details ? <p className="text-caption text-muted-foreground">{details}</p> : null}
      </TableCell>
      <TableCell className="text-end">
        {task?.durationMs === undefined
          ? "–"
          : task.durationMs < 1000
            ? `${task.durationMs} ms`
            : `${(task.durationMs / 1000).toFixed(1)} s`}
      </TableCell>
      <TableCell className="max-w-60 text-end">
        {reward ? (
          <>
            <p className="font-medium">{formatCredits(reward.credits)} credits</p>
            <p className="text-muted-foreground">{rewardStatuses[reward.status]}</p>
          </>
        ) : scan?.communityPeerCheck ? (
          <span className="text-muted-foreground">Unpaid check</span>
        ) : task?.community && task.status === "completed" && scan?.outcome === "complete" ? (
          <span className="text-muted-foreground">Pending verification</span>
        ) : (
          "–"
        )}
        {reward?.reason ? (
          <p className="whitespace-normal wrap-anywhere text-muted-foreground">
            <bdi>{reward.reason}</bdi>
          </p>
        ) : null}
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
      </TableCell>
    </TableRow>
  );
}
