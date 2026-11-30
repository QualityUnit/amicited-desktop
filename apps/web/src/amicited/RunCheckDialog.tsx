import { createContext, use, useState, type ReactNode } from "react";
import { Circle, CircleCheck, CircleDot, Hourglass } from "lucide-react";
import { useAtomValue } from "@effect/atom-react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import {
  trackingBrowserThread,
  type TrackingAnswer,
  type TrackingCurrentAsk,
  type TrackingEngine,
} from "@amicited/cloud-client/tracking";
import type { Domain } from "@amicited/cloud-client/domains";
import { answerNamesBrand } from "@amicited/cloud-client/visibility";
import { MarketingLink } from "@amicited/ui-marketing";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { usePreviewSession } from "../components/preview/usePreviewSession";
import { useThreadPreviewState } from "../previewStateStore";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { aiAppIcons } from "./aiAppIcons";
import { useTracking } from "./amicitedTracking";
import { ConnectionBrowserPage, useConnections } from "./amicitedConnections";
import { engineLabel, failureLabels, plainReason } from "./trackingPresentation";
import { githubIssueUrl, runHasError } from "./githubReport";
import { APP_DISPLAY_NAME, APP_VERSION } from "../branding";
import { createLocalApi } from "../localApi";

const reportIssueCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.reportIssue",
  label: "tracking:report-issue",
});

const steps = ["open", "ask", "read"] as const;
const stepLabels = { open: "Open", ask: "Ask", read: "Read" };
const stepIcons = {
  done: <CircleCheck className="size-4 text-success" />,
  current: <CircleDot className="size-4 text-info" />,
  pending: <Circle className="size-4 text-muted-foreground" />,
};
const stepText = { done: "", current: "font-medium", pending: "text-muted-foreground" };

/** False while the dialog animates in or out: the native page would land at a scaled position. */
const LiveShown = createContext(false);

function resultBadge(answer: TrackingAnswer) {
  if (answer.status !== "answered")
    return <Badge variant="error">{failureLabels[answer.status]}</Badge>;
  if (!answerNamesBrand(answer)) return <Badge variant="outline">Not named</Badge>;
  return (
    <Badge variant="success">{answer.position === null ? "Named" : `#${answer.position}`}</Badge>
  );
}

function AppIcon({ id }: { id: TrackingEngine }) {
  const Icon = aiAppIcons[id];
  return (
    <span
      role="img"
      aria-label={engineLabel(id)}
      className="flex size-7 shrink-0 items-center justify-center rounded-md border"
    >
      <Icon className="size-4" />
    </span>
  );
}

function StepLine({ current }: { current: TrackingCurrentAsk | undefined }) {
  const at = current ? steps.indexOf(current.step) : -1;
  return (
    <ol aria-label="Steps" className="flex shrink-0 items-center gap-x-4 text-sm">
      {steps.map((step, index) => {
        const state = at < 0 || index > at ? "pending" : index < at ? "done" : "current";
        return (
          <li
            key={step}
            data-state={state}
            className={`flex items-center gap-1.5 ${stepText[state]}`}
          >
            {stepIcons[state]}
            {stepLabels[step]}
          </li>
        );
      })}
    </ol>
  );
}

function LiveCheckBrowser({
  environmentId,
  projectId,
  layoutVersion,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  layoutVersion: string;
}) {
  const threadId = ThreadId.make(trackingBrowserThread(projectId));
  const threadRef = scopeThreadRef(environmentId, threadId);
  usePreviewSession(threadRef);
  const preview = useThreadPreviewState(threadRef);
  const tab = Object.values(preview.sessions)[0];
  if (!tab) return <LiveNote>Waiting for the browser</LiveNote>;
  return (
    <ConnectionBrowserPage
      key={tab.tabId}
      environmentId={environmentId}
      threadId={threadId}
      tabId={tab.tabId}
      // The page is a fixed `<webview>` outside the dialog; it must stack above the dialog's z-[60].
      zIndex={70}
      layoutVersion={layoutVersion}
    />
  );
}

function LiveNote({ children }: { children: string }) {
  return (
    <p
      role="status"
      className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground"
    >
      {children}
    </p>
  );
}

/** The run button and its dialog: starts or reopens the website's check and shows it live. */
export function RunCheckButton({
  environmentId,
  domain,
  idleLabel = "Run and watch",
  onViewResults,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  idleLabel?: string;
  onViewResults(): void;
}) {
  const tracking = useTracking(environmentId);
  const connections = useConnections(environmentId);
  const reportIssue = useAtomCommand(reportIssueCommand);
  const canReport = useAtomValue(reportIssueCommand.permissionAtom(environmentId));
  const [open, setOpen] = useState(false);
  const [settled, setSettled] = useState(false);
  const [runId, setRunId] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [error, setError] = useState("");
  const [alreadyChecked, setAlreadyChecked] = useState(false);
  const [issue, setIssue] = useState<{
    runId: string;
    state: "filing" | "filed" | "failed";
    message?: string;
  }>();

  const projectId = domain.projectId;
  const config = tracking.snapshot.configs.find((c) => c.projectId === projectId);
  const ready = !!config && config.engines.length > 0 && config.prompts.some((p) => p.enabled);
  const latest = tracking.snapshot.runs.find(
    (r) => r.projectId === projectId && r.status !== "missed",
  );
  const running = latest?.status === "running";
  const shown = runId ? tracking.snapshot.runs.find((r) => r.id === runId) : undefined;
  const shownRunning = shown?.status === "running";
  const usesConnector = connections.snapshot.browser?.use === "connector";
  const shownIssue = shown && issue?.runId === shown.id ? issue : undefined;
  // The started run reaches the subscription a moment after the start call returns.
  const waiting = starting || (!!runId && !shown);

  const start = async () => {
    setError("");
    setAlreadyChecked(false);
    setOpen(true);
    // A check that is already running, from here, another button or the schedule, is only watched.
    if (running) {
      setRunId(latest.id);
      return;
    }
    setRunId(null);
    setStarting(true);
    const response = await tracking.run({ environmentId, input: { projectId, watch: true } });
    setStarting(false);
    if (response._tag === "Failure") {
      const failure = squashAtomCommandFailure(response);
      setError(failure instanceof Error ? failure.message : "Could not start the check.");
      return;
    }
    setRunId(response.value);
    if (latest?.outcome === "ok" && latest.id === response.value) setAlreadyChecked(true);
  };
  const stop = async () => {
    setError("");
    setStopping(true);
    const response = await tracking.run({ environmentId, input: { projectId, stop: true } });
    setStopping(false);
    if (response._tag === "Failure") {
      const failure = squashAtomCommandFailure(response);
      setError(failure instanceof Error ? failure.message : "Could not stop the check.");
    }
  };
  const reportOnGithub = (run: NonNullable<typeof shown>) => {
    setError("");
    const bridge = window.desktopBridge;
    let platform = navigator.platform;
    try {
      platform = bridge?.getClientPlatform() ?? platform;
    } catch {
      /* The browser's platform is close enough for a report. */
    }
    const url = githubIssueUrl(
      run,
      {
        version: `${APP_DISPLAY_NAME} ${APP_VERSION}`,
        surface: bridge ? "desktop" : "web",
        platform,
      },
      [
        domain.hostname,
        domain.brand,
        ...(config?.prompts.map((p) => p.text) ?? []),
        ...run.answers.map((a) => a.prompt),
      ],
    );
    createLocalApi()
      .shell.openExternal(url)
      .catch(() => setError("Could not open GitHub."));
  };
  const fileIssue = async (id: string) => {
    setIssue({ runId: id, state: "filing" });
    const response = await reportIssue({ environmentId, input: { runId: id } });
    if (response._tag === "Success") {
      setIssue({ runId: id, state: "filed" });
      return;
    }
    const failure = squashAtomCommandFailure(response);
    setIssue({
      runId: id,
      state: "failed",
      message: failure instanceof Error ? failure.message : "Could not file the issue.",
    });
  };

  const done = shown?.answers.length ?? 0;
  const total = shown?.total ?? 0;
  const liveShown = open && settled;
  // Everything above the live page; its slot re-measures when any of it changes.
  const layoutVersion = [
    liveShown,
    shown?.status,
    shown?.current?.promptId,
    shown?.current?.step,
    waiting,
    alreadyChecked,
  ].join("|");
  const promptText = (promptId: string, fallback: string) =>
    config?.prompts.find((p) => p.id === promptId)?.text ?? fallback;
  // Newest first, so the latest result sits at the top without scrolling.
  const finished = shown ? shown.answers.map((a, i) => ({ a, key: i })).reverse() : [];
  const answered = shown?.answers.filter((a) => a.status === "answered").length ?? 0;

  return (
    <>
      <Button
        variant="outline"
        disabled={!running && (!tracking.canRun || !ready || starting)}
        onClick={() => void start()}
      >
        {running
          ? `Checking ${latest.answers.length} of ${latest.total}`
          : starting
            ? "Starting…"
            : idleLabel}
      </Button>
      <LiveShown value={liveShown}>
        <Dialog open={open} onOpenChange={setOpen} onOpenChangeComplete={setSettled}>
          <DialogPopup
            showCloseButton={false}
            className="h-[min(46rem,calc(100dvh-4rem))] max-w-5xl"
          >
            <DialogHeader>
              <DialogTitle>
                {!shown || shownRunning
                  ? `Checking ${domain.hostname}`
                  : `Checked ${domain.hostname}`}
              </DialogTitle>
              <div className="flex items-center gap-3">
                <div
                  role="progressbar"
                  aria-label="Progress"
                  aria-valuemin={0}
                  aria-valuemax={total}
                  aria-valuenow={done}
                  className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted"
                >
                  <div
                    className="h-full rounded-full bg-primary"
                    style={{ width: `${total ? (done / total) * 100 : 0}%` }}
                  />
                </div>
                <span className="shrink-0 text-sm tabular-nums text-muted-foreground">
                  {done} of {total}
                </span>
              </div>
            </DialogHeader>
            <div
              aria-label="Current ask"
              className="mx-6 mb-4 flex h-12 shrink-0 items-center gap-3 rounded-lg border px-3"
            >
              {shownRunning && shown.current ? (
                <>
                  <AppIcon id={shown.current.engine} />
                  <span className="min-w-0 flex-1 truncate text-sm font-medium">
                    {promptText(shown.current.promptId, "")}
                  </span>
                  <StepLine current={shown.current} />
                </>
              ) : shownRunning || waiting ? (
                <>
                  <span className="flex size-7 shrink-0 items-center justify-center rounded-md border">
                    <Hourglass className="size-4 text-muted-foreground" />
                  </span>
                  <span
                    role="status"
                    className="min-w-0 flex-1 truncate text-sm text-muted-foreground"
                  >
                    {waiting ? "Starting" : done >= total ? "Finishing" : "Next ask"}
                  </span>
                  <StepLine current={undefined} />
                </>
              ) : shown ? (
                <>
                  <span role="status" className="min-w-0 flex-1 truncate text-sm font-medium">
                    {answered} of {shown.total} answered
                  </span>
                  {alreadyChecked ? (
                    <Badge variant="outline">Already checked today</Badge>
                  ) : shown.status === "complete" ? (
                    <Badge variant={answered === shown.total ? "success" : "warning"}>Done</Badge>
                  ) : (
                    <Badge variant="warning">Stopped</Badge>
                  )}
                </>
              ) : (
                <span className="text-sm text-muted-foreground">Not started</span>
              )}
            </div>
            <div className="grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-4 px-6 pb-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-1">
              <div
                role="region"
                aria-label="Live check browser"
                className="relative aspect-video self-start overflow-hidden rounded-lg border bg-muted/40"
              >
                {usesConnector ? (
                  <LiveNote>
                    Watch the check in the browser connected through AmICited Connector.
                  </LiveNote>
                ) : !shownRunning ? (
                  <LiveNote>{waiting ? "Waiting for the browser" : "Browser closed"}</LiveNote>
                ) : !shown.watched ? (
                  // Scheduled and catch-up checks ask in hidden windows, so there is no page to show.
                  <LiveNote>Running in the background</LiveNote>
                ) : (
                  <LiveSlot>
                    <LiveCheckBrowser
                      environmentId={environmentId}
                      projectId={projectId}
                      layoutVersion={layoutVersion}
                    />
                  </LiveSlot>
                )}
              </div>
              <section
                aria-label="Finished asks"
                className="flex min-h-0 flex-col overflow-hidden rounded-lg border md:order-first"
              >
                <h3 className="flex shrink-0 items-center justify-between border-b px-3 py-2 text-xs font-medium text-muted-foreground">
                  Finished
                  <span className="tabular-nums">{finished.length}</span>
                </h3>
                {finished.length ? (
                  <ol className="min-h-0 flex-1 divide-y overflow-y-auto">
                    {finished.map(({ a, key }) => (
                      <li key={key} className="flex items-center gap-3 px-3 py-2">
                        <AppIcon id={a.engine} />
                        <span className="flex min-w-0 flex-1 flex-col">
                          <span className="truncate text-sm">
                            {promptText(a.promptId, a.prompt)}
                          </span>
                          {a.status !== "answered" && a.reason && (
                            // Two lines, not a tooltip: a popup here could land on the native page.
                            <span className="line-clamp-2 text-xs text-muted-foreground">
                              {plainReason(a.reason)}
                            </span>
                          )}
                        </span>
                        {resultBadge(a)}
                      </li>
                    ))}
                  </ol>
                ) : (
                  <p className="p-3 text-sm text-muted-foreground">None yet</p>
                )}
              </section>
            </div>
            <DialogFooter className="items-center">
              {(error || shownIssue?.state === "failed") && (
                <p role="alert" className="mr-auto truncate text-sm text-destructive">
                  {error || shownIssue?.message}
                </p>
              )}
              {shown && (
                // One row for both reports, so a narrow dialog stacks one line less.
                <div className="flex gap-2 *:flex-1 sm:*:flex-none">
                  {shownIssue?.state === "filed" ? (
                    <Button
                      variant="outline"
                      render={<MarketingLink href="/issues" onClick={() => setOpen(false)} />}
                    >
                      Issue filed
                    </Button>
                  ) : (
                    <Button
                      variant="outline"
                      disabled={!canReport || shownIssue?.state === "filing"}
                      onClick={() => void fileIssue(shown.id)}
                    >
                      {shownIssue?.state === "filing" ? "Filing…" : "File an issue"}
                    </Button>
                  )}
                  {runHasError(shown) && (
                    <Button variant="outline" onClick={() => reportOnGithub(shown)}>
                      Report on GitHub
                    </Button>
                  )}
                </div>
              )}
              {shownRunning && (
                <Button
                  variant="outline"
                  disabled={!tracking.canRun || stopping}
                  onClick={() => void stop()}
                >
                  {stopping ? "Stopping…" : "Stop check"}
                </Button>
              )}
              {shown && !shownRunning && (
                <Button
                  onClick={() => {
                    setOpen(false);
                    onViewResults();
                  }}
                >
                  View results
                </Button>
              )}
              <Button variant="ghost" onClick={() => setOpen(false)}>
                Hide
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      </LiveShown>
    </>
  );
}

/** Mounts the native page only once the dialog stands still, and drops it as soon as it closes. */
function LiveSlot({ children }: { children: ReactNode }) {
  return use(LiveShown) ? children : <LiveNote>Waiting for the browser</LiveNote>;
}
