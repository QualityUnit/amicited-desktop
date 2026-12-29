import { useState, type ReactNode } from "react";
import { ChevronRightIcon, SparklesIcon } from "lucide-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { TrackingRun } from "@amicited/cloud-client/tracking";
import { answerNamesBrand } from "@amicited/cloud-client/visibility";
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
  projectId: string;
  hostname: string;
  /** This website's checks, newest first. */
  runs: readonly TrackingRun[];
  trackedPromptIds: readonly string[];
  running: boolean;
  onAddPrompts(): void;
  onOpenRun(runId: string): void;
  /** The website's AmICited dashboard; missing until the website is in a workspace. */
  cloud?: { url: string; status?: ReactNode } | undefined;
  progress?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      {progress}
      {cloud && (
        <CloudDashboard
          url={cloud.url}
          title="AI answers and sources"
          description={cloud.status ?? "Desktop uploads results here after each check."}
          action="View in AmICited dashboard"
        />
      )}
      {(!local.running || local.runs.some((r) => r.status !== "running")) && (
        <LocalSummary {...local} linked={!!cloud} />
      )}
    </div>
  );
}

/** How this computer's checks went; the answers, numbers and charts are AmICited's dashboard. */
function LocalSummary({
  environmentId,
  projectId,
  hostname,
  linked,
  runs,
  trackedPromptIds,
  onAddPrompts,
  onOpenRun,
}: Omit<Parameters<typeof AiVisibilityDashboard>[0], "cloud" | "progress" | "running"> & {
  linked: boolean;
}) {
  if (trackedPromptIds.length === 0)
    return (
      <EmptyState>
        <span>No prompts yet</span>
        <Button size="sm" onClick={onAddPrompts}>
          Add prompts
        </Button>
      </EmptyState>
    );
  const latest = runs.find((run) => run.status !== "running" && run.status !== "missed");
  if (!latest)
    return (
      <div className="flex flex-col gap-3">
        <EmptyState>
          <span>No answers yet</span>
        </EmptyState>
        <CheckHistory runs={runs} onOpenRun={onOpenRun} />
      </div>
    );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Coverage run={latest} />
        {linked && latest.answers.some((a) => a.status === "answered") && (
          <AnalyzeButton environmentId={environmentId} projectId={projectId} hostname={hostname} />
        )}
      </div>
      <CheckHistory runs={runs} onOpenRun={onOpenRun} />
    </div>
  );
}

/** The latest check this computer ran, so a gap is not read as "not named". */
function Coverage({ run }: { run: TrackingRun }) {
  const answered = run.answers.filter((a) => a.status === "answered");
  if (!answered.length)
    return <span className="text-sm">No answers collected · {dayLabel(run.day)}</span>;
  return (
    <span className="text-sm text-muted-foreground">
      Brand named in {answered.filter(answerNamesBrand).length} of {answered.length} answers ·{" "}
      {answered.length} of {run.total} checks returned an answer · last check {dayLabel(run.day)}
    </span>
  );
}

/** Each check this computer ran, opening how its asks ended in the Prompts tab. */
function CheckHistory({
  runs,
  onOpenRun,
}: {
  runs: readonly TrackingRun[];
  onOpenRun(runId: string): void;
}) {
  if (runs.length === 0) return null;
  return (
    <details className="group text-sm">
      <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
        <ChevronRightIcon aria-hidden className="size-4 group-open:rotate-90" />
        Checks on this computer
      </summary>
      <ul className="mt-2 flex max-h-52 flex-col gap-1 overflow-auto">
        {runs.map((run) => (
          <li key={run.id}>
            <Button size="xs" variant="ghost" onClick={() => onOpenRun(run.id)}>
              {dayLabel(run.day)} ·{" "}
              {run.answered ?? run.answers.filter((a) => a.status === "answered").length} of{" "}
              {run.total} answered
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
      <Button
        size="sm"
        variant="outline"
        disabled={state === "starting"}
        onClick={() => void analyze()}
      >
        <SparklesIcon />
        {state === "starting" ? "Starting…" : "Analyze with agent"}
      </Button>
    </div>
  );
}

export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
