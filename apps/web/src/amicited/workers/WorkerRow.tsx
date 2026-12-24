import type { WorkerScanHistory, WorkerSnapshot } from "@amicited/cloud-client/workers";
import {
  CircleAlertIcon,
  CircleCheckIcon,
  CirclePauseIcon,
  Clock3Icon,
  CoinsIcon,
  DownloadIcon,
  GlobeIcon,
  Link2Icon,
  MonitorIcon,
  ScanSearchIcon,
  UploadIcon,
  WifiOffIcon,
} from "lucide-react";

import { Tooltip, TooltipTrigger, TooltipPopup } from "~/components/ui/tooltip";
import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { formatElapsedDurationLabel } from "~/timestampFormat";

import {
  formatCredits,
  outcomes,
  formatScanBytes,
  isExecuting,
  workerAdPlatforms,
  workerKinds,
  type workerSlots,
} from "./workerPresentation";

import { WorkerBrowserButton } from "./WorkerBrowserButton";
import type { WorkersController } from "./workerRpc";

const states = {
  loading: [DownloadIcon, "Downloading", "bg-info/10 text-info-foreground"],
  rendering: [MonitorIcon, "Rendering", "bg-info/10 text-info-foreground"],
  extracting: [ScanSearchIcon, "Analyzing", "bg-success/10 text-success-foreground"],
  submitting: [UploadIcon, "Submitting", "bg-info/10 text-info-foreground"],
  finished: [CircleCheckIcon, "Finished", "bg-success/10 text-success-foreground"],
  failed: [CircleAlertIcon, "Failed", "bg-destructive/10 text-destructive"],
  waiting: [Clock3Icon, "Waiting", "bg-muted text-muted-foreground"],
  paused: [CirclePauseIcon, "Paused", "bg-muted text-muted-foreground"],
  inactive: [CirclePauseIcon, "Inactive", "bg-muted text-muted-foreground"],
  offline: [WifiOffIcon, "Offline", "bg-muted text-muted-foreground"],
} as const;

function Elapsed({ startedAt }: { startedAt: string }) {
  const now = useNowSecond();
  return (
    <span className="ml-auto hidden text-xs tabular-nums text-muted-foreground @xs/row:inline">
      {formatElapsedDurationLabel(startedAt, now)}
    </span>
  );
}

export function WorkerRow({
  row,
  snapshot,
  offline,
  lastScan,
  hasToday,
  frame,
}: {
  row: ReturnType<typeof workerSlots>[number];
  snapshot: WorkerSnapshot;
  offline: boolean;
  lastScan: WorkerScanHistory | undefined;
  hasToday: boolean;
  frame: WorkersController["frame"] | undefined;
}) {
  const { slot, activity, earnedToday, earnedAllTime } = row;
  const stopped = ["failed", "paused", "blocked"].includes(snapshot.status);
  const active = !offline && !stopped && activity && isExecuting(activity) ? activity : undefined;
  const state = offline
    ? "offline"
    : !active && slot > snapshot.maxWorkers
      ? "inactive"
      : snapshot.status === "blocked" || (snapshot.status === "waiting" && snapshot.reason)
        ? "waiting"
        : snapshot.status === "paused" || snapshot.status === "failed"
          ? snapshot.status
          : (activity?.step ?? "waiting");
  const [Icon, label, tone] = states[state];
  const previous = active || offline ? undefined : lastScan;
  const scan = active?.scan ?? previous;
  const target = scan?.target;
  const subject = target
    ? target.domain + target.path
    : active?.adPlatform
      ? workerAdPlatforms[active.adPlatform] + " ads"
      : active?.kind
        ? workerKinds[active.kind]
        : null;
  const reward = active?.estimatedRewardCredits;
  const showCredits = snapshot.settings.community || earnedAllTime > 0 || earnedToday > 0;
  const metrics = [
    { icon: DownloadIcon, value: scan?.downloadedBytes, unit: "bytes downloaded" },
    { icon: Link2Icon, value: scan?.linkCount, unit: "external links" },
    { icon: GlobeIcon, value: scan?.targetDomainCount, unit: "target domains" },
  ];
  const description = [
    label,
    previous && outcomes[previous.outcome],
    subject,
    ...metrics.map(({ value, unit }) =>
      value === undefined ? null : `${value.toLocaleString()} ${unit}`,
    ),
    reward && reward > 0 ? `Estimated reward ${formatCredits(reward)} credits` : null,
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <li
      className="@container/row flex min-h-14 items-center gap-1 px-2 py-1 text-body"
      aria-description={description}
    >
      <Tooltip>
        <TooltipTrigger
          render={<span className="flex min-w-0 flex-1 items-center gap-3 px-1.5 py-1.5" />}
        >
          <span className={cn("grid size-8 shrink-0 place-items-center rounded-lg", tone)}>
            <Icon aria-hidden="true" className="size-4" />
          </span>
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="flex items-center gap-2 whitespace-nowrap leading-5">
              <span className="shrink-0 font-semibold tracking-tight tabular-nums">
                Worker {slot}
              </span>
              <span
                className={cn(
                  "truncate rounded-full px-2 text-caption font-medium leading-4",
                  tone,
                )}
              >
                {label}
              </span>
              {active?.startedAt ? <Elapsed startedAt={active.startedAt} /> : null}
            </span>
            {subject || previous || scan ? (
              <span className="flex items-center gap-2 overflow-hidden whitespace-nowrap text-xs leading-4 text-muted-foreground tabular-nums">
                {previous ? (
                  <span
                    className={cn(
                      "shrink-0",
                      previous.outcome === "complete" || previous.outcome === "unchanged"
                        ? "text-success-foreground"
                        : previous.outcome === "cancelled"
                          ? "text-muted-foreground"
                          : "text-destructive",
                    )}
                  >
                    Last · {outcomes[previous.outcome]}
                  </span>
                ) : null}
                {subject ? <span className="min-w-0 flex-1 truncate">{subject}</span> : null}
                {metrics.map(({ icon: Metric, value, unit }) =>
                  value === undefined ? null : (
                    <span
                      key={unit}
                      className={cn(
                        "shrink-0 items-center gap-1",
                        Metric === DownloadIcon ? "inline-flex" : "hidden @md/row:inline-flex",
                      )}
                    >
                      <Metric aria-hidden="true" className="size-3" />
                      {Metric === DownloadIcon ? formatScanBytes(value) : value.toLocaleString()}
                    </span>
                  ),
                )}
                {reward !== undefined && reward > 0 ? (
                  <span className="inline-flex shrink-0 items-center gap-1 text-warning-foreground">
                    <CoinsIcon className="size-3" />~{formatCredits(reward)}
                  </span>
                ) : null}
              </span>
            ) : null}
          </span>
        </TooltipTrigger>
        <TooltipPopup>{description}</TooltipPopup>
      </Tooltip>
      {frame &&
      snapshot.running &&
      active?.viewerAllowed &&
      active.assignmentId &&
      active.step !== "submitting" ? (
        <WorkerBrowserButton
          key={active.assignmentId}
          slot={slot}
          assignmentId={active.assignmentId}
          frame={frame}
        />
      ) : null}
      {showCredits ? (
        <span className="hidden shrink-0 border-l px-3 text-end text-xs leading-5 tabular-nums @lg/row:block">
          <span className="flex items-center justify-end gap-1 font-medium">
            <CoinsIcon className="size-3 text-muted-foreground" />
            {hasToday ? formatCredits(earnedToday) : "–"} today
          </span>
          <span className="text-muted-foreground">
            {snapshot.earnings ? formatCredits(earnedAllTime) : "–"} all time
          </span>
        </span>
      ) : null}
    </li>
  );
}
