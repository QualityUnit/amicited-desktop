import type { WorkerDiagnostic, WorkerSettings } from "@amicited/cloud-client/workers";
import {
  ActivityIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CoinsIcon,
  HistoryIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
} from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { Link } from "@tanstack/react-router";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";

import { Button, InlineButton } from "~/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "~/components/ui/dialog";
import { Switch } from "~/components/ui/switch";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useSidebar, useSidebarVisibility } from "~/components/ui/sidebar";
import { useNowMinute } from "~/hooks/useNowMinute";
import { useNowSecond } from "~/hooks/useNowSecond";
import { cn } from "~/lib/utils";
import { isElectron } from "~/env";
import { formatElapsedDurationLabel } from "~/timestampFormat";

import { WorkerRewardHistory } from "./WorkerEarnings";
import { WorkerLive } from "./WorkerLive";
import {
  adSearchOutcome,
  communityTerms,
  displayEarnings,
  formatCredits,
  isExecuting,
  latestAdSearch,
  profileNames,
  steps,
  workerAdPlatforms,
  workerKinds,
  workerSlots,
} from "./workerPresentation";
import { useWorkers, type WorkersController } from "./workerRpc";

export function CollapsedWorkerSidebar() {
  const visible = useSidebarVisibility();
  const { isMobile } = useSidebar();
  if (visible || isMobile || !isElectron) return null;
  return <CollapsedWorkerRail />;
}

function CollapsedWorkerRail() {
  const controller = useWorkers();
  if (controller.snapshot?.supported === false) return null;
  return (
    <aside className="flex w-12 shrink-0 items-end justify-center bg-sidebar pb-2.5">
      <WorkerFooter controller={controller} collapsed />
    </aside>
  );
}

export function WorkerSidebar({ collapsed = false }: { collapsed?: boolean }) {
  return isElectron ? <WorkerControl collapsed={collapsed} /> : null;
}

function WorkerControl({ collapsed }: { collapsed: boolean }) {
  return <WorkerFooter controller={useWorkers()} collapsed={collapsed} />;
}

export function WorkerFooter({
  controller,
  collapsed = false,
}: {
  controller: WorkersController;
  collapsed?: boolean;
}) {
  const now = useNowMinute();
  const playButton = useRef<HTMLButtonElement>(null);
  const listButton = useRef<HTMLButtonElement>(null);
  const [dialog, setDialog] = useState<"workers" | "consent" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const { snapshot, offline, canRun, canUpdate } = controller;

  const runningCount = snapshot?.workers.filter(isExecuting).length ?? 0;
  const running = !offline && runningCount > 0;
  const activeAd = offline
    ? undefined
    : snapshot?.workers.find((worker) => isExecuting(worker) && worker.adPlatform)?.adPlatform;
  const recentAd =
    !offline && !running && snapshot ? latestAdSearch(snapshot.history, now) : undefined;
  const adStatus = activeAd
    ? `Searching ${workerAdPlatforms[activeAd]} ads`
    : recentAd
      ? adSearchOutcome(recentAd)
      : null;
  const enabled = snapshot?.running === true && snapshot.status !== "failed";
  const retry = error !== null || snapshot?.status === "failed";
  const status = offline
    ? "Offline"
    : retry
      ? "Failed"
      : snapshot?.status === "blocked"
        ? "Blocked"
        : running
          ? "Workers"
          : snapshot?.status === "waiting"
            ? "Waiting"
            : "Paused";
  const count = `${offline ? "–" : runningCount}/${snapshot?.maxWorkers ?? "–"}`;
  const { notice, hasToday } = displayEarnings(snapshot, offline, now);
  const amount =
    hasToday && snapshot?.earnings ? formatCredits(snapshot.earnings.earnedToday) : "–";
  const action = enabled ? "Pause workers" : retry ? "Retry workers" : "Start workers";
  const detail = error ?? (offline ? "Worker connection unavailable" : snapshot?.reason);
  const ActionIcon = enabled ? PauseIcon : retry ? RotateCwIcon : PlayIcon;

  async function changeRunning(next: boolean) {
    setBusy(true);
    setError(null);
    const ok = await controller.run(next);
    if (!ok)
      setError(
        next ? "Could not start workers. Try again." : "Could not pause workers. Try again.",
      );
    setBusy(false);
  }

  async function consent(settings: WorkerSettings) {
    setBusy(true);
    setError(null);
    const saved = await controller.update(settings);
    if (!saved) {
      setError("Could not save your participation settings. Try again.");
      setBusy(false);
      return;
    }
    setDialog(null);
    await changeRunning(true);
  }

  function toggle() {
    if (!snapshot) return;
    if (!snapshot.settings.personal && !snapshot.settings.community) {
      setError(null);
      setDialog("consent");
    } else {
      void changeRunning(!enabled);
    }
  }

  if (snapshot?.supported === false) return null;
  return (
    <>
      <div
        role="group"
        aria-label="Background workers"
        className={cn(
          "flex rounded-lg border border-sidebar-border bg-sidebar text-sidebar-foreground",
          collapsed
            ? "w-10 flex-col items-center p-0.5 shadow-sm"
            : "items-center gap-0.5 px-0.5 py-0.5",
        )}
      >
        <div className="shrink-0">
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  ref={playButton}
                  variant="ghost"
                  size={collapsed ? "icon-sm" : "icon-xs"}
                  aria-label={action}
                  disabled={
                    busy ||
                    offline ||
                    !snapshot ||
                    !canRun ||
                    (!enabled &&
                      !canUpdate &&
                      !snapshot.settings.personal &&
                      !snapshot.settings.community)
                  }
                  onClick={toggle}
                />
              }
            >
              <ActionIcon aria-hidden="true" />
            </TooltipTrigger>
            <TooltipPopup side="top">{action}</TooltipPopup>
          </Tooltip>
        </div>
        <div className={cn(collapsed ? "w-full" : "min-w-0 flex-1")}>
          <Tooltip>
            <TooltipTrigger
              render={
                <Button
                  ref={listButton}
                  variant="ghost-muted"
                  size={collapsed ? "icon-sm" : "micro"}
                  className={collapsed ? "w-full" : "max-w-full"}
                  aria-label={`Open worker list · ${status} ${count} · ${amount} credits today${retry ? " · Failure details" : ""}`}
                  aria-haspopup="dialog"
                  onClick={() => setDialog("workers")}
                />
              }
            >
              {collapsed ? (
                <ActivityIcon
                  className={cn(running && "text-success-foreground motion-safe:animate-pulse")}
                  aria-hidden="true"
                />
              ) : running ? (
                <span
                  className="size-1.5 shrink-0 rounded-full bg-success-foreground motion-safe:animate-pulse"
                  aria-hidden="true"
                />
              ) : null}
              {collapsed ? (
                <span className="sr-only">{status}</span>
              ) : (
                <>
                  <span className="truncate">{status}</span>
                  <span className="shrink-0 tabular-nums">{count}</span>
                  {retry ? (
                    <ChevronRightIcon className="size-3 shrink-0" aria-hidden="true" />
                  ) : null}
                </>
              )}
            </TooltipTrigger>
            <TooltipPopup side={collapsed ? "right" : "top"}>
              {status} {count} · {amount} credits today
              {notice ? ` · ${notice}` : null}
              {detail ? ` · ${detail}` : null}
              {retry ? " · Failure details" : null}
              {adStatus ? ` · ${adStatus}` : null}
            </TooltipPopup>
          </Tooltip>
          {collapsed ? <p className="text-center text-3xs tabular-nums">{count}</p> : null}
        </div>
        <div
          className={cn(
            "min-w-0 font-medium tabular-nums",
            collapsed ? "w-full pb-1 text-center text-3xs leading-3" : "shrink-0 pe-1 text-2xs",
            notice && "text-muted-foreground",
          )}
        >
          {!collapsed ? (
            <span aria-hidden="true" className="pe-1 text-muted-foreground">
              ·
            </span>
          ) : null}
          {amount}{" "}
          {collapsed ? (
            <>
              <span className="sr-only">credits today</span>
              <CoinsIcon className="mx-auto size-2.5" aria-hidden="true" />
            </>
          ) : (
            "credits today"
          )}
          {notice === "Last synced earnings" ? <span className="sr-only"> · {notice}</span> : null}
        </div>
      </div>
      {!collapsed && adStatus ? (
        <p role="status" className="truncate px-1 text-caption text-muted-foreground">
          {adStatus}
        </p>
      ) : null}
      {!collapsed &&
      detail &&
      (error || snapshot?.status === "blocked" || snapshot?.status === "failed") ? (
        <p
          role={error ? "alert" : "status"}
          className="flex items-start gap-1.5 px-1 text-caption leading-4 text-muted-foreground"
        >
          <CircleAlertIcon className="mt-0.5 size-3 shrink-0" aria-hidden="true" />
          <span>
            {detail}
            {retry ? (
              <>
                {" "}
                <InlineButton onClick={() => setDialog("workers")}>Failure details</InlineButton>
              </>
            ) : null}
            {snapshot?.browserReady === false ? (
              <>
                {" "}
                <InlineButton render={<Link to="/settings/general" hash="background-workers" />}>
                  Set up browser
                </InlineButton>
              </>
            ) : null}
          </span>
        </p>
      ) : null}
      {dialog === "consent" && snapshot ? (
        <WorkerConsent
          settings={snapshot.settings}
          close={() => setDialog(null)}
          busy={busy}
          returnFocus={playButton}
          error={error}
          onConsent={consent}
        />
      ) : dialog === "workers" ? (
        <WorkersDialog
          controller={controller}
          detail={detail}
          close={() => setDialog(null)}
          returnFocus={listButton}
          pause={retry && snapshot?.running && canRun ? () => void changeRunning(false) : undefined}
          busy={busy}
        />
      ) : null}
    </>
  );
}

function WorkerConsent({
  settings,
  close,
  busy,
  error,
  onConsent,
  returnFocus,
}: {
  settings: WorkerSettings;
  close: () => void;
  busy: boolean;
  error: string | null;
  onConsent: (settings: WorkerSettings) => Promise<void>;
  returnFocus: RefObject<HTMLButtonElement | null>;
}) {
  const [personal, setPersonal] = useState(false);
  const [community, setCommunity] = useState(false);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup finalFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle>Enable background workers</DialogTitle>
          <DialogDescription>
            Allow AmICited to use this computer and its network for website processing. You can
            pause workers or withdraw either permission at any time.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="space-y-3">
            <label className="flex items-start justify-between gap-4 rounded-lg border p-3 text-sm">
              <span className="space-y-1">
                <span className="block font-medium">Personal tasks</span>
                <span className="block text-muted-foreground">
                  Process tasks from your own workspace.
                </span>
              </span>
              <Switch
                aria-label="Allow personal tasks"
                checked={personal}
                onCheckedChange={setPersonal}
                disabled={busy}
              />
            </label>
            <label className="flex items-start justify-between gap-4 rounded-lg border p-3 text-sm">
              <span className="space-y-1">
                <span className="block font-medium">Community tasks</span>
                <span className="block text-muted-foreground">{communityTerms}</span>
              </span>
              <Switch
                aria-label="Allow community tasks"
                checked={community}
                onCheckedChange={setCommunity}
                disabled={busy}
              />
            </label>
          </div>
          {error ? (
            <p role="alert" className="text-sm text-destructive-foreground">
              {error}
            </p>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          <DialogClose render={<Button variant="outline" />}>Cancel</DialogClose>
          <Button
            disabled={busy || (!personal && !community)}
            onClick={() => void onConsent({ ...settings, personal, community })}
          >
            {busy ? "Starting…" : "Save consent and start"}
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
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
      className="space-y-1 rounded-lg border p-3 text-sm"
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

function WorkersDialog({
  controller,
  detail,
  close,
  returnFocus,
  pause,
  busy,
}: {
  controller: WorkersController;
  detail: string | null | undefined;
  close: () => void;
  returnFocus: RefObject<HTMLButtonElement | null>;
  pause: (() => void) | undefined;
  busy: boolean;
}) {
  const [selection, setSelection] = useState<{ tab: "live" | "history"; slot: number } | null>(
    null,
  );
  const { snapshot, offline } = controller;
  const now = useNowMinute();
  const earnings = displayEarnings(snapshot, offline, now);
  const slots = snapshot ? workerSlots(snapshot) : [];
  const recentAds = offline
    ? []
    : (snapshot?.history ?? [])
        .flatMap(({ adDiscovery, assignmentId, finishedAt, slot }) =>
          adDiscovery ? [{ adDiscovery, assignmentId, finishedAt, slot }] : [],
        )
        .slice(0, 8);
  const executionStopped =
    snapshot?.status === "paused" ||
    snapshot?.status === "blocked" ||
    snapshot?.status === "failed";
  const selectedWorker = executionStopped
    ? undefined
    : snapshot?.workers.find((worker) => worker.slot === selection?.slot && isExecuting(worker));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogPopup className="max-w-3xl" finalFocus={returnFocus}>
        <DialogHeader>
          <DialogTitle>Background workers</DialogTitle>
          <DialogDescription>
            {detail ?? (snapshot ? profileNames[snapshot.profile] : "Connecting to this device…")}
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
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
              className="max-h-72 divide-y overflow-y-auto rounded-lg border"
              aria-label="Workers"
            >
              {slots.map(({ slot, activity, earnedToday, earnedAllTime }) => {
                const active = !offline && activity !== undefined && isExecuting(activity);
                const step = offline
                  ? "Offline"
                  : !active && slot > snapshot.maxWorkers
                    ? "Inactive"
                    : activity
                      ? steps[activity.step]
                      : "Waiting for a task";
                return (
                  <li
                    key={slot}
                    className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm sm:gap-4"
                  >
                    <div className="min-w-28 flex-1">
                      <Button
                        size="compact"
                        variant="ghost"
                        aria-label={`View worker ${slot} live`}
                        aria-pressed={selection?.tab === "live" && selection.slot === slot}
                        onClick={() => setSelection({ tab: "live", slot })}
                      >
                        Worker {slot} <ChevronRightIcon />
                      </Button>
                      <p className="px-2 text-xs text-muted-foreground">
                        {step}
                        {active && activity.adPlatform
                          ? ` · ${workerAdPlatforms[activity.adPlatform]}`
                          : null}
                        {active && activity.kind ? ` · ${workerKinds[activity.kind]}` : null}
                        {active && activity.startedAt ? (
                          <WorkerElapsed startedAt={activity.startedAt} />
                        ) : null}
                      </p>
                      {active && activity.estimatedRewardCredits !== undefined ? (
                        <p className="px-2 text-xs text-muted-foreground">
                          Estimated reward {formatCredits(activity.estimatedRewardCredits)} credits
                        </p>
                      ) : null}
                    </div>
                    <div className="space-y-0.5 text-end text-caption tabular-nums">
                      <p>
                        {earnings.hasToday ? `${formatCredits(earnedToday)} credits` : "–"} today
                      </p>
                      <p className="text-muted-foreground">
                        {snapshot.earnings ? `${formatCredits(earnedAllTime)} credits` : "–"} all
                        time
                      </p>
                    </div>
                    <Button
                      variant="ghost-muted"
                      size="icon-sm"
                      aria-label={`Worker ${slot} reward history`}
                      aria-pressed={selection?.tab === "history" && selection.slot === slot}
                      onClick={() => setSelection({ tab: "history", slot })}
                    >
                      <HistoryIcon />
                    </Button>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">
              {snapshot
                ? "No workers configured on this connection."
                : "Worker status is unavailable."}
            </p>
          )}
          {selection?.tab === "live" ? (
            <WorkerLive
              slot={selection.slot}
              worker={selectedWorker}
              online={!offline}
              frame={controller.frame}
            />
          ) : selection?.tab === "history" && snapshot ? (
            <section className="space-y-2" aria-label={`Worker ${selection.slot} reward history`}>
              <h3 className="text-sm font-semibold">Worker {selection.slot} reward history</h3>
              <WorkerRewardHistory
                controller={controller}
                snapshot={snapshot}
                slot={selection.slot}
              />
            </section>
          ) : null}
          {recentAds.length ? (
            <details className="rounded-lg border">
              <summary className="cursor-pointer p-2 text-sm font-medium">
                Recent ad searches
              </summary>
              <section aria-label="Recent ad searches">
                <ul className="max-h-56 divide-y overflow-y-auto border-t">
                  {recentAds.map(({ adDiscovery, assignmentId, finishedAt, slot }) => (
                    <li
                      key={assignmentId}
                      className="flex flex-wrap items-center justify-between gap-2 p-2 text-sm"
                    >
                      <div className="min-w-0">
                        <p>{adSearchOutcome(adDiscovery)}</p>
                        <p className="text-xs text-muted-foreground">
                          Worker {slot} ·{" "}
                          <time dateTime={finishedAt}>{formatDateTimeShort(finishedAt)}</time>
                        </p>
                      </div>
                      {adDiscovery.outcome !== "failed" && adDiscovery.searchId ? (
                        <InlineButton
                          render={
                            <Link
                              to="/ad-library"
                              search={{
                                search: adDiscovery.searchId,
                                ...(adDiscovery.domainId ? { domainId: adDiscovery.domainId } : {}),
                              }}
                              onClick={close}
                            />
                          }
                        >
                          View results
                        </InlineButton>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </section>
            </details>
          ) : null}
        </DialogPanel>
        <DialogFooter>
          {pause ? (
            <Button variant="outline" disabled={busy} onClick={pause}>
              <PauseIcon /> Pause workers
            </Button>
          ) : null}
          <Button
            variant="outline"
            render={<Link to="/settings/general" hash="background-workers" onClick={close} />}
          >
            {snapshot?.browserReady === false ? "Set up browser" : "Worker settings"}
          </Button>
          <Button variant="outline" render={<Link to="/usage" onClick={close} />}>
            Usage
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function WorkerElapsed({ startedAt }: { startedAt: string }) {
  const now = useNowSecond();
  return <> · {formatElapsedDurationLabel(startedAt, now)}</>;
}
