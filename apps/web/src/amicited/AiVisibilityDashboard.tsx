import { useState, type ReactNode } from "react";
import { ChevronRightIcon, SparklesIcon } from "lucide-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { DomainVisibility } from "@amicited/cloud-client/visibility";
import { analyzeVisibilityPrompt } from "@amicited/cloud-client/issues";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { Button } from "../components/ui/button";
import { CloudDashboard } from "./CloudDashboard";

export function AiVisibilityDashboard({
  cloud,
  progress,
  ...local
}: {
  environmentId: EnvironmentId;
  hostname: string;
  visibility: DomainVisibility | null;
  /** No result has arrived for this website and period yet. */
  loading: boolean;
  failed: boolean;
  onRetry(): void;
  /** Answers of deleted prompts still count in the totals, but only tracked prompts are listed. */
  trackedPromptIds: readonly string[];
  running: boolean;
  onAddPrompts(): void;
  onOpenRun(runId: string): void;
  /** The website's AmICited dashboard; missing until the website is in a workspace. */
  cloud?: { url: string } | undefined;
  /** The running check, between the cloud link and what this computer already checked. */
  progress?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      {cloud && (
        <CloudDashboard
          url={cloud.url}
          title={`See how ${local.hostname} shows up in AI answers`}
          description="Share of voice over time, competitors, cited domains and every answer, including the ones this computer checked and synced."
          action="Open dashboard"
        />
      )}
      {progress}
      {(!local.running || !!local.visibility?.answers) && <LocalSummary {...local} />}
    </div>
  );
}

/** What this computer checked; the numbers and charts are AmICited's dashboard. */
function LocalSummary({
  environmentId,
  hostname,
  visibility,
  loading,
  failed,
  onRetry,
  trackedPromptIds,
  onAddPrompts,
  onOpenRun,
}: Omit<Parameters<typeof AiVisibilityDashboard>[0], "cloud" | "progress">) {
  if (trackedPromptIds.length === 0)
    return (
      <EmptyState>
        <span>No prompts yet</span>
        <Button size="sm" onClick={onAddPrompts}>
          Add prompts
        </Button>
      </EmptyState>
    );
  if (failed && !visibility)
    return (
      <EmptyState>
        <span role="alert">Could not load results</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </EmptyState>
    );
  if (loading)
    return (
      <EmptyState>
        <span role="status">Loading results…</span>
      </EmptyState>
    );
  if (!visibility || visibility.answers === 0)
    return (
      <div className="flex flex-col gap-3">
        <EmptyState>
          <span>No answers yet</span>
          {visibility?.lastCheckDay && <Coverage visibility={visibility} />}
        </EmptyState>
        {visibility && <CheckHistory visibility={visibility} onOpenRun={onOpenRun} />}
      </div>
    );
  return (
    <DashboardResults
      environmentId={environmentId}
      hostname={hostname}
      visibility={visibility}
      failed={failed}
      onRetry={onRetry}
      onOpenRun={onOpenRun}
    />
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How many planned checks this computer ran and answered, so a gap is not read as "not named". */
function Coverage({ visibility }: { visibility: DomainVisibility }) {
  const { answers, namedAnswers, planned, checked, lastCheckDay } = visibility;
  return (
    <span className="text-xs text-muted-foreground">
      {namedAnswers !== undefined && answers > 0
        ? `Brand named in ${namedAnswers} of ${answers} collected answers`
        : `${answers} collected answers`}
      {planned !== undefined && ` · ${answers} of ${planned} planned checks returned an answer`}
      {checked !== undefined && planned !== undefined && checked < planned
        ? ` · ${plural(planned - checked, "check")} missing`
        : ""}
      {lastCheckDay && ` · last check ${dayLabel(lastCheckDay)}`}
    </span>
  );
}

/** Each check in the period, opening its answers in the Prompts tab. */
function CheckHistory({
  visibility,
  onOpenRun,
}: {
  visibility: DomainVisibility;
  onOpenRun(runId: string): void;
}) {
  if (!visibility.history?.length) return null;
  return (
    <details className="group text-sm">
      <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
        <ChevronRightIcon aria-hidden className="size-4 group-open:rotate-90" />
        Answers by check
      </summary>
      <ul className="mt-2 flex max-h-52 flex-col gap-1 overflow-auto">
        {visibility.history.map((run) => (
          <li key={run.id}>
            <Button size="xs" variant="ghost" onClick={() => onOpenRun(run.id)}>
              {dayLabel(run.day)} · {run.answers} of {run.total} answered
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-5 text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** Starts a chat that reads this website's answers and files Issues, then opens it. */
function AnalyzeButton({
  environmentId,
  projectId,
  hostname,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  hostname: string;
}) {
  const newThread = useNewThreadHandler();
  const [state, setState] = useState<"idle" | "starting" | "failed">("idle");
  const analyze = async () => {
    setState("starting");
    const opened = await newThread(scopeProjectRef(environmentId, ProjectId.make(projectId)), {
      prompt: analyzeVisibilityPrompt(hostname),
      sendImmediately: true,
    }).catch(() => null);
    setState(opened ? "idle" : "failed");
  };
  return (
    <div className="ml-auto flex min-w-0 items-center gap-3">
      {state === "failed" && (
        <span role="alert" className="truncate text-destructive">
          Could not start the chat
        </span>
      )}
      <Button size="sm" disabled={state === "starting"} onClick={() => void analyze()}>
        <SparklesIcon />
        {state === "starting" ? "Starting…" : "Analyze with agent"}
      </Button>
    </div>
  );
}

function DashboardResults({
  environmentId,
  hostname,
  visibility,
  failed,
  onRetry,
  onOpenRun,
}: {
  environmentId: EnvironmentId;
  hostname: string;
  visibility: DomainVisibility;
  failed: boolean;
  onRetry(): void;
  onOpenRun(runId: string): void;
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Coverage visibility={visibility} />
        {failed && (
          <>
            <span role="alert">Could not refresh results</span>
            <Button variant="outline" size="xs" onClick={onRetry}>
              Retry
            </Button>
          </>
        )}
        <AnalyzeButton
          environmentId={environmentId}
          projectId={visibility.projectId}
          hostname={hostname}
        />
      </div>
      <CheckHistory visibility={visibility} onOpenRun={onOpenRun} />
    </div>
  );
}

export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
