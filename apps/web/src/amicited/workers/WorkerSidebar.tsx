import type { WorkerSettings } from "@amicited/cloud-client/workers";
import {
  ActivityIcon,
  ChevronRightIcon,
  CircleAlertIcon,
  CoinsIcon,
  PauseIcon,
  PlayIcon,
  RotateCwIcon,
} from "lucide-react";
import { useRef, useState, type RefObject } from "react";
import { Link, useNavigate } from "@tanstack/react-router";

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
import { cn } from "~/lib/utils";
import { isElectron } from "~/env";

import {
  adSearchOutcome,
  communityTerms,
  displayEarnings,
  formatCredits,
  isExecuting,
  latestAdSearch,
  workerAdPlatforms,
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
  const navigate = useNavigate();
  const [dialog, setDialog] = useState<"consent" | null>(null);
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
  const showCredits =
    snapshot?.settings.community || (hasToday && (snapshot?.earnings?.earnedToday ?? 0) > 0);
  const creditsLabel = showCredits ? ` · ${amount} credits today` : "";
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
                  variant="ghost-muted"
                  size={collapsed ? "icon-sm" : "micro"}
                  className={collapsed ? "w-full" : "max-w-full"}
                  aria-label={`Open worker list · ${status} ${count}${creditsLabel}${retry ? " · Failure details" : ""}`}
                  onClick={() => void navigate({ to: "/workers" })}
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
              {status} {count}
              {creditsLabel}
              {showCredits && notice ? ` · ${notice}` : null}
              {detail ? ` · ${detail}` : null}
              {retry ? " · Failure details" : null}
              {adStatus ? ` · ${adStatus}` : null}
            </TooltipPopup>
          </Tooltip>
          {collapsed ? <p className="text-center text-3xs tabular-nums">{count}</p> : null}
        </div>
        {showCredits && (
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
            {notice === "Last synced earnings" ? (
              <span className="sr-only"> · {notice}</span>
            ) : null}
          </div>
        )}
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
                <InlineButton onClick={() => void navigate({ to: "/workers" })}>
                  Failure details
                </InlineButton>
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
