import { DomainName } from "~/amicited/DomainLogo";
import { createContext, use, useState, type ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { engineConnection, engineLabel, recoveryToken } from "@amicited/cloud-client/tracking";
import type { Domain } from "@amicited/cloud-client/domains";
import { MarketingLink } from "@amicited/ui-marketing";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import {
  backgroundCheckNote,
  CheckProgressBar,
  connectorCheckNote,
  CurrentAsk,
  FinishedAsks,
  LiveCheckBrowser,
  LiveNote,
} from "./CheckProgress";
import { useTracking } from "./amicitedTracking";
import { useConnections } from "./amicitedConnections";
import { githubIssueUrl, runHasError } from "./githubReport";
import { APP_DISPLAY_NAME, APP_VERSION } from "../branding";
import { createLocalApi } from "../localApi";

const reportIssueCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.reportIssue",
  label: "tracking:report-issue",
});

/** False while the dialog animates in or out: the native page would land at a scaled position. */
const LiveShown = createContext(false);

/** The run button and its dialog: starts or reopens the website's check and shows it live. */
export function RunCheckButton({
  environmentId,
  domain,
  idleLabel = "Run and watch",
  open: controlledOpen,
  onOpenChange,
  onViewResults,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  idleLabel?: string;
  open?: boolean;
  onOpenChange?(open: boolean): void;
  onViewResults(): void;
}) {
  const tracking = useTracking(environmentId);
  const connections = useConnections(environmentId);
  const reportIssue = useAtomCommand(reportIssueCommand);
  const canReport = useAtomValue(reportIssueCommand.permissionAtom(environmentId));
  const [internalOpen, setInternalOpen] = useState(false);
  const open = controlledOpen ?? internalOpen;
  const setOpen = (next: boolean) => {
    if (controlledOpen === undefined) setInternalOpen(next);
    onOpenChange?.(next);
  };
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
  const finished = !!shown && !shownRunning;
  const paused = new Map(
    shown?.answers
      .filter(
        (a) =>
          (a.status === "needs_sign_in" || a.status === "blocked") &&
          !recoveryToken(a, connections.snapshot.connections),
      )
      .map((a) => [a.engine, a.status]),
  );
  const needsRecovery = paused.size > 0;
  const onlyRecovery = needsRecovery && !shown?.answers.some((a) => a.status === "failed");
  const liveShown = open && settled;
  // Everything above the live page; its slot re-measures when any of it changes.
  const layoutVersion = [
    liveShown,
    shown?.status,
    shown?.current?.promptId,
    shown?.current?.step,
    ...paused.keys(),
    waiting,
    alreadyChecked,
  ].join("|");
  const promptText = (promptId: string, fallback: string) =>
    config?.prompts.find((p) => p.id === promptId)?.text ?? fallback;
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
            className={finished ? "max-w-2xl" : "h-[min(46rem,calc(100dvh-4rem))] max-w-5xl"}
          >
            <DialogHeader>
              <DialogTitle>
                {!shown || shownRunning ? "Checking" : "Checked"}{" "}
                <DomainName hostname={domain.hostname} />
              </DialogTitle>
              {!finished && <CheckProgressBar done={done} total={total} />}
            </DialogHeader>
            <div
              aria-label="Current ask"
              className="mx-6 mb-4 flex h-12 shrink-0 items-center gap-3 rounded-lg border px-3"
            >
              {shownRunning || waiting ? (
                <CurrentAsk
                  current={shownRunning ? shown.current : undefined}
                  promptText={promptText}
                  done={done}
                  total={total}
                  starting={waiting}
                />
              ) : shown ? (
                <>
                  <span role="status" className="min-w-0 flex-1 truncate text-sm font-medium">
                    {answered} of {shown.total} answered
                  </span>
                  {alreadyChecked ? (
                    <Badge variant="outline">Already checked today</Badge>
                  ) : shown.status === "complete" ? (
                    <Badge variant={answered === shown.total ? "success" : "warning"}>
                      {needsRecovery
                        ? "Needs attention"
                        : answered === shown.total
                          ? "Done"
                          : "Partial results"}
                    </Badge>
                  ) : (
                    <Badge variant="warning">Stopped</Badge>
                  )}
                </>
              ) : (
                <span className="text-sm text-muted-foreground">Not started</span>
              )}
            </div>
            {needsRecovery && (
              <div className="mx-6 mb-4 flex flex-wrap items-center gap-2 text-sm">
                {[...paused].map(([engine, status]) =>
                  status === "needs_sign_in" ? (
                    <Button
                      key={engine}
                      size="sm"
                      disabled={!connections.allowed}
                      onClick={() => {
                        setOpen(false);
                        void connections.act("connect", engineConnection(engine));
                      }}
                    >
                      Sign in to {engineLabel(engine)}
                    </Button>
                  ) : (
                    <Button
                      key={engine}
                      size="sm"
                      render={
                        <MarketingLink
                          href={`/visibility?site=${encodeURIComponent(projectId)}&tab=dashboard&engine=${engine}`}
                          onClick={() => setOpen(false)}
                        />
                      }
                    >
                      Verify {engineLabel(engine)}
                    </Button>
                  ),
                )}
                <span className="text-muted-foreground">
                  Desktop retries missing checks after you reconnect.
                </span>
              </div>
            )}
            <div
              className={
                finished
                  ? "flex min-h-0 flex-col px-6 pb-6"
                  : "grid min-h-0 flex-1 grid-rows-[auto_minmax(0,1fr)] gap-4 px-6 pb-6 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] md:grid-rows-1"
              }
            >
              {!finished && (
                <div
                  role="region"
                  aria-label="Live check browser"
                  className="relative aspect-video self-start overflow-hidden rounded-lg border bg-muted/40 md:aspect-auto md:self-stretch"
                >
                  {usesConnector ? (
                    <LiveNote>{connectorCheckNote}</LiveNote>
                  ) : !shownRunning ? (
                    <LiveNote>Waiting for the browser</LiveNote>
                  ) : !shown.watched ? (
                    // Scheduled and catch-up checks ask in hidden windows, so there is no page to show.
                    <LiveNote>{backgroundCheckNote}</LiveNote>
                  ) : (
                    <LiveSlot>
                      <LiveCheckBrowser
                        environmentId={environmentId}
                        projectId={projectId}
                        layoutVersion={layoutVersion}
                        // The fixed webview is outside the dialog and has to stack above its z-[60].
                        zIndex={70}
                      />
                    </LiveSlot>
                  )}
                </div>
              )}
              <FinishedAsks
                answers={shown?.answers ?? []}
                promptText={promptText}
                className="md:order-first"
              />
            </div>
            <DialogFooter className="items-center">
              {(error || shownIssue?.state === "failed") && (
                <p role="alert" className="mr-auto truncate text-sm text-destructive">
                  {error || shownIssue?.message}
                </p>
              )}
              {finished && !onlyRecovery && (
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
              {finished && (!needsRecovery || answered > 0) && (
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
