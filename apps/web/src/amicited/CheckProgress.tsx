import { DomainName } from "~/amicited/DomainLogo";
import { useId, useState } from "react";
import { Circle, CircleCheck, CircleDot, Hourglass } from "lucide-react";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import {
  trackingBrowserThread,
  type TrackingAnswer,
  type TrackingCurrentAsk,
  type TrackingEngine,
  type TrackingRun,
} from "@amicited/cloud-client/tracking";
import { answerNamesBrand } from "@amicited/cloud-client/visibility";
import { usePreviewSession } from "../components/preview/usePreviewSession";
import { Badge } from "../components/ui/badge";
import { Spinner } from "../components/ui/spinner";
import { isElectron } from "../env";
import { observeIntersection } from "../lib/observeIntersection";
import { cn } from "../lib/utils";
import { useThreadPreviewState } from "../previewStateStore";
import { aiAppIcons } from "./aiAppIcons";
import { ConnectionBrowserPage } from "./amicitedConnections";
import { engineLabel, failureLabels, plainReason } from "./trackingPresentation";

const steps = ["open", "ask", "read"] as const;
const stepLabels = { open: "Open", ask: "Ask", read: "Read" };
const stepIcons = {
  done: <CircleCheck className="size-4 text-success" />,
  current: <CircleDot className="size-4 text-info" />,
  pending: <Circle className="size-4 text-muted-foreground" />,
};
const stepText = { done: "", current: "font-medium", pending: "text-muted-foreground" };

function resultBadge(answer: TrackingAnswer) {
  if (answer.status !== "answered")
    return (
      <Badge
        variant={
          answer.status === "needs_sign_in" || answer.status === "blocked" ? "warning" : "error"
        }
      >
        {failureLabels[answer.status]}
      </Badge>
    );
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

export function CheckProgressBar({ done, total }: { done: number; total: number }) {
  return (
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
  );
}

export function CurrentAsk({
  current,
  promptText,
  done,
  total,
  starting = false,
}: {
  current: TrackingCurrentAsk | undefined;
  promptText(promptId: string, fallback: string): string;
  done: number;
  total: number;
  starting?: boolean;
}) {
  return (
    <>
      {current ? (
        <>
          <AppIcon id={current.engine} />
          <span className="min-w-0 flex-1 truncate text-sm font-medium">
            {promptText(current.promptId, "")}
          </span>
        </>
      ) : (
        <>
          <span className="flex size-7 shrink-0 items-center justify-center rounded-md border">
            <Hourglass className="size-4 text-muted-foreground" />
          </span>
          <span role="status" className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
            {starting ? "Starting" : done >= total ? "Finishing" : "Next ask"}
          </span>
        </>
      )}
      <StepLine current={current} />
    </>
  );
}

export function FinishedAsks({
  answers,
  promptText,
  className,
}: {
  answers: readonly TrackingAnswer[];
  promptText(promptId: string, fallback: string): string;
  className?: string;
}) {
  const finished = answers.map((answer, key) => ({ answer, key })).reverse();
  return (
    <section
      aria-label="Finished asks"
      className={cn("flex min-h-0 flex-col overflow-hidden rounded-lg border", className)}
    >
      <h3 className="flex shrink-0 items-center justify-between border-b px-3 py-2 text-xs font-medium text-muted-foreground">
        Finished
        <span className="tabular-nums">{finished.length}</span>
      </h3>
      {finished.length ? (
        <ol className="min-h-0 flex-1 divide-y overflow-y-auto">
          {finished.map(({ answer, key }) => (
            <li key={key} className="flex items-center gap-3 px-3 py-2">
              <AppIcon id={answer.engine} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm">
                  {promptText(answer.promptId, answer.prompt)}
                </span>
                {answer.status !== "answered" && answer.reason && (
                  // A tooltip could overlap the dialog's native browser page.
                  <span className="line-clamp-2 text-xs text-muted-foreground">
                    {plainReason(answer.reason)}
                  </span>
                )}
              </span>
              {resultBadge(answer)}
            </li>
          ))}
        </ol>
      ) : (
        <p className="p-3 text-sm text-muted-foreground">None yet</p>
      )}
    </section>
  );
}

export const connectorCheckNote =
  "Watch the check in the browser connected through AmICited Connector.";
export const backgroundCheckNote = "Running in the background";

export function LiveCheckBrowser({
  environmentId,
  projectId,
  layoutVersion,
  visible = true,
  zIndex = 30,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  layoutVersion: string;
  visible?: boolean;
  zIndex?: number;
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
      visible={visible}
      zIndex={zIndex}
      layoutVersion={layoutVersion}
    />
  );
}

export function LiveNote({ children }: { children: string }) {
  return (
    <p
      role="status"
      className="flex h-full items-center justify-center p-4 text-center text-sm text-muted-foreground"
    >
      {children}
    </p>
  );
}

export function CheckProgressCard({
  environmentId,
  hostname,
  run,
  prompts,
  usesConnector,
  watching,
}: {
  environmentId: EnvironmentId;
  hostname: string;
  run: TrackingRun;
  prompts: readonly { id: string; text: string }[];
  usesConnector: boolean;
  watching: boolean;
}) {
  const titleId = useId();
  const done = run.answers.length;
  const promptText = (promptId: string, fallback: string) =>
    prompts.find((prompt) => prompt.id === promptId)?.text ?? fallback;
  const note = usesConnector
    ? connectorCheckNote
    : !run.watched
      ? backgroundCheckNote
      : watching
        ? "The live browser is in the check dialog."
        : undefined;

  return (
    <section
      aria-labelledby={titleId}
      className="flex flex-col gap-4 rounded-xl border bg-card p-5"
    >
      <div className="flex items-center gap-2">
        <span className="text-info-foreground">
          <Spinner size="sm" aria-hidden />
        </span>
        <h2 id={titleId} className="font-semibold">
          Checking <DomainName hostname={hostname} />
        </h2>
      </div>
      <CheckProgressBar done={done} total={run.total} />
      <div
        role="group"
        aria-label="Current ask"
        className="flex flex-wrap items-center gap-3 rounded-lg border px-3 py-2 max-sm:[&>ol]:basis-full"
      >
        <CurrentAsk current={run.current} promptText={promptText} done={done} total={run.total} />
      </div>
      {note && <p className="text-sm text-muted-foreground">{note}</p>}
      {(!note || done > 0) && (
        <div
          className={cn(
            "grid gap-4",
            !note && done > 0 && "md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]",
          )}
        >
          {!note && (
            <DashboardCheckBrowser
              key={run.id}
              environmentId={environmentId}
              projectId={run.projectId}
              layoutVersion={[
                run.current && promptText(run.current.promptId, run.current.promptId),
                run.current?.step,
                done,
                ...run.answers.map((answer) => answer.reason),
              ].join("|")}
            />
          )}
          {done > 0 && (
            <FinishedAsks
              answers={run.answers}
              promptText={promptText}
              className="max-h-64 min-w-0 md:order-first"
            />
          )}
        </div>
      )}
    </section>
  );
}

function DashboardCheckBrowser({
  environmentId,
  projectId,
  layoutVersion,
}: Pick<Parameters<typeof LiveCheckBrowser>[0], "environmentId" | "projectId" | "layoutVersion">) {
  const [visible, setVisible] = useState(false);
  const observeSlot = (element: HTMLDivElement | null) => {
    if (!element || !isElectron) return;
    return observeIntersection(
      element,
      // Fractional layout can keep a fully shown slot just under a ratio of 1.
      (entry) => setVisible(entry.isIntersecting && entry.intersectionRatio >= 0.99),
      { root: element.closest(".am-chat-main"), threshold: 0.99 },
    );
  };

  return (
    <div
      ref={observeSlot}
      role="region"
      aria-label="Live check browser"
      className="relative aspect-video w-full max-w-xl self-start overflow-hidden rounded-lg border bg-muted/40"
    >
      <LiveCheckBrowser
        environmentId={environmentId}
        projectId={projectId}
        layoutVersion={layoutVersion}
        visible={visible}
      />
    </div>
  );
}
