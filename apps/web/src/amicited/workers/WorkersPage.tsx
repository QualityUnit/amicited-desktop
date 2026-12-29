import type { WorkerDiagnostic } from "@amicited/cloud-client/workers";
import { Link } from "@tanstack/react-router";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";
import {
  ChartNoAxesColumnIcon,
  ActivityIcon,
  CircleAlertIcon,
  MinusIcon,
  PlusIcon,
  PauseIcon,
  PlayIcon,
  Settings2Icon,
} from "lucide-react";
import { useRef } from "react";

import { Button } from "~/components/ui/button";
import { useNowMinute } from "~/hooks/useNowMinute";
import { cn } from "~/lib/utils";

import { WorkerRewardHistory } from "./WorkerRewardHistory";
import { WorkerConsent } from "./WorkerSidebar";
import { WorkerRow } from "./WorkerRow";
import {
  displayEarnings,
  isExecuting,
  profileNames,
  workerKinds,
  workerSlots,
} from "./workerPresentation";
import { useWorkerActivation } from "./useWorkerActivation";
import { useWorkers, type WorkersController } from "./workerRpc";

export function WorkersPage() {
  return <WorkersPanel controller={useWorkers()} />;
}

export function WorkersPanel({ controller }: { controller: WorkersController }) {
  const { snapshot, offline } = controller;
  const playButton = useRef<HTMLButtonElement>(null);
  const { busy, installing, error, confirming, close, consent, toggle, setError, setBusy } =
    useWorkerActivation(controller);
  const earnings = displayEarnings(snapshot, offline, useNowMinute());
  const running = snapshot?.running === true;
  const slots = snapshot
    ? workerSlots(snapshot).filter(
        ({ slot, activity }) =>
          slot <= snapshot.maxWorkers || (running && activity && isExecuting(activity)),
      )
    : [];
  const lastScans = new Map(offline ? [] : snapshot?.lastScans?.map((scan) => [scan.slot, scan]));

  const active =
    !offline && running && snapshot.status !== "blocked" && snapshot.status !== "failed"
      ? snapshot.workers.filter(isExecuting)
      : [];
  const detail = error ?? (offline ? "Worker connection unavailable" : snapshot?.reason);
  const limits =
    snapshot && snapshot.profile !== "unknown"
      ? snapshot.settings.profiles[snapshot.profile]
      : undefined;
  const canAdjust = !offline && controller.canUpdate && !busy;
  async function adjust(delta: number) {
    if (!snapshot || !limits || !canAdjust) return;
    const workers = limits.workers + delta;
    if (workers < 1 || workers > 64) return;
    setBusy(true);
    setError(null);
    const { settings, profile } = snapshot;
    if (
      !(await controller.update({
        ...settings,
        profiles: { ...settings.profiles, [profile]: { ...limits, workers } },
      }))
    )
      setError("Could not save the worker count. Try again.");
    setBusy(false);
  }
  return (
    <section
      aria-label="Background workers"
      className="@container scrollbar-gutter-both h-full min-h-0 flex-1 overflow-y-auto"
    >
      <div className="mx-auto max-w-5xl space-y-5 px-4 py-5 @xl:px-7 @xl:py-7">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl leading-7 font-semibold tracking-tight @2xl:text-2xl">
              Background workers
            </h1>
            <p className="mt-1.5 flex items-center gap-2 text-xs leading-5 text-muted-foreground tabular-nums">
              {snapshot ? (
                <>
                  <span
                    className={cn(
                      "inline-flex items-center gap-1.5 font-medium",
                      active.length > 0 && "text-success-foreground",
                    )}
                  >
                    <ActivityIcon aria-hidden="true" className="size-3.5" />
                    {offline
                      ? "Offline"
                      : snapshot.status === "failed"
                        ? "Failed"
                        : snapshot.status === "blocked" || snapshot.status === "waiting"
                          ? "Waiting"
                          : running
                            ? `${active.length} of ${snapshot.maxWorkers} active`
                            : "Paused"}
                  </span>
                  <span className="h-3 w-px bg-border" aria-hidden="true" />
                  {profileNames[snapshot.profile]}
                </>
              ) : (
                "Connecting to this device…"
              )}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {limits && (
              <div
                role="group"
                aria-label="Parallel workers"
                className="flex items-center rounded-lg border bg-background p-0.5"
              >
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Remove worker"
                  disabled={!canAdjust || limits.workers <= 1}
                  onClick={() => void adjust(-1)}
                >
                  <MinusIcon />
                </Button>
                <span
                  aria-live="polite"
                  className="min-w-6 text-center text-sm font-medium tabular-nums"
                >
                  {limits.workers}
                </span>
                <Button
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Add worker"
                  disabled={!canAdjust || limits.workers >= 64}
                  onClick={() => void adjust(1)}
                >
                  <PlusIcon />
                </Button>
              </div>
            )}
            <Button variant="outline" render={<Link to="/usage" search={{ tab: "workers" }} />}>
              <ChartNoAxesColumnIcon />
              Usage
            </Button>
            <Button
              variant="outline"
              render={<Link to="/settings/general" hash="background-workers" />}
            >
              <Settings2Icon />
              {snapshot?.browserReady === false ? "Set up browser" : "Worker settings"}
            </Button>
            {snapshot && (running || snapshot.settings.personal || snapshot.settings.community) ? (
              <Button
                ref={playButton}
                disabled={!controller.canRun || busy}
                onClick={() => toggle(!running)}
              >
                {running ? <PauseIcon /> : <PlayIcon />}
                {installing ? "Installing browser…" : running ? "Pause workers" : "Start workers"}
              </Button>
            ) : null}
          </div>
        </header>
        {confirming && snapshot ? (
          <WorkerConsent
            settings={snapshot.settings}
            close={close}
            busy={busy}
            returnFocus={playButton}
            error={error}
            onConsent={consent}
          />
        ) : null}
        {detail ? (
          <p role="status" className="text-sm text-muted-foreground">
            {detail}
          </p>
        ) : null}
        {!offline && snapshot?.lastFailure ? (
          <WorkerFailureDetails
            diagnostic={snapshot.lastFailure}
            retryAt={snapshot.retryAt}
            failed={snapshot.status === "failed" || Boolean(snapshot.retryAt)}
          />
        ) : null}
        {earnings.notice ? (
          <p className="text-xs text-muted-foreground">{earnings.notice}</p>
        ) : null}
        {snapshot && slots.length ? (
          <ul
            className="min-w-0 divide-y divide-border/70 overflow-hidden rounded-xl border bg-background shadow-xs"
            aria-label="Workers"
          >
            {slots.map((row) => (
              <WorkerRow
                key={row.slot}
                row={row}
                frame={controller.canFrame ? controller.frame : undefined}
                snapshot={snapshot}
                offline={offline}
                lastScan={lastScans.get(row.slot)}
                hasToday={earnings.hasToday}
              />
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            {snapshot
              ? "No workers configured on this connection."
              : "Worker status is unavailable."}
          </p>
        )}
        {snapshot ? <WorkerRewardHistory controller={controller} snapshot={snapshot} /> : null}
      </div>
    </section>
  );
}

function WorkerFailureDetails({
  diagnostic,
  retryAt,
  failed,
}: {
  diagnostic: WorkerDiagnostic;
  retryAt: string | undefined;
  failed: boolean;
}) {
  const title = diagnostic.category === "queue" ? "Worker queue failed" : "Worker task failed";
  return (
    <section
      aria-label="Worker failure details"
      className="space-y-1 rounded-lg border border-warning/25 bg-warning/5 px-4 py-3 text-body"
    >
      <h3 className="flex items-center gap-2 font-semibold">
        <CircleAlertIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        {failed ? title : `Last failure · ${title}`}
      </h3>
      <p className="text-muted-foreground">
        {diagnostic.category === "queue" && diagnostic.httpStatus
          ? `HTTP ${diagnostic.httpStatus} · `
          : null}
        {diagnostic.category === "task" && diagnostic.slot ? `Worker ${diagnostic.slot} · ` : null}
        {diagnostic.category === "task" && diagnostic.taskKind
          ? `${workerKinds[diagnostic.taskKind]} · `
          : null}
        <time dateTime={diagnostic.failedAt}>{formatDateTimeShort(diagnostic.failedAt)}</time>
      </p>
      {retryAt ? (
        <p>
          Queue retries automatically at{" "}
          <time dateTime={retryAt}>{formatDateTimeShort(retryAt)}</time>.
        </p>
      ) : null}
    </section>
  );
}
