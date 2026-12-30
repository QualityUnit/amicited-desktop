import { useState, type ReactNode } from "react";
import { ChevronRightIcon, Cloud, Monitor, SparklesIcon } from "lucide-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { TrackingRun } from "@amicited/cloud-client/tracking";
import { answerNamesBrand } from "@amicited/cloud-client/visibility";
import { analyzeVisibilityPrompt } from "@amicited/cloud-client/issues";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { Button } from "../components/ui/button";
import { DashboardButton } from "./CloudDashboard";
import { SetupMascot } from "./SetupMascot";

export function AiVisibilityDashboard({
  cloud,
  apps,
  progress,
  usage,
  onManagePrompts,
  ...local
}: {
  environmentId: EnvironmentId;
  projectId: string;
  hostname: string;
  /** This website's checks, newest first. */
  runs: readonly TrackingRun[];
  trackedPromptIds: readonly string[];
  running: boolean;
  usage: { used: number; limit: number };
  onManagePrompts(): void;
  onAddPrompts(): void;
  onOpenRun(runId: string): void;
  /** The website's AmICited dashboard; missing until the website is in a workspace. */
  cloud?: { url: string; status?: ReactNode } | undefined;
  apps?: ReactNode;
  progress?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-5">
      {cloud && (
        <section
          aria-label="AmICited dashboard"
          className="@container overflow-hidden rounded-xl border bg-card"
        >
          <div className="grid items-center gap-4 p-4 @2xl:grid-cols-[0.9fr_10%_1.1fr] @2xl:gap-0 @2xl:p-5">
            <div className="flex flex-col gap-3 rounded-xl border border-primary/25 bg-linear-to-br from-primary/15 to-info/5 p-4 @2xl:order-last">
              <div className="flex items-center gap-3">
                <SetupMascot pose="chart" />
                <div>
                  <h2 className="text-lg font-semibold">Local and cloud results</h2>
                  <p className="text-sm text-muted-foreground">
                    See mentions, trends and sources in one place.
                  </p>
                </div>
              </div>
              <DashboardButton url={cloud.url} action="Open AmICited dashboard" prominent />
            </div>
            <div className="grid gap-4 text-sm">
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-primary/10 p-2 text-primary">
                  <Monitor aria-hidden className="size-5" />
                </span>
                <div>
                  <h3 className="font-medium">
                    This computer · {usage.used} of {usage.limit} free prompts
                  </h3>
                  <p className="text-muted-foreground">
                    Keep Desktop open for daily checks and uploads.
                  </p>
                  <Button
                    variant="link"
                    size="sm"
                    onClick={local.trackedPromptIds.length ? onManagePrompts : local.onAddPrompts}
                  >
                    {local.trackedPromptIds.length ? "Manage local prompts" : "Add prompts"}
                  </Button>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <span className="rounded-lg bg-info/10 p-2 text-info">
                  <Cloud aria-hidden className="size-5" />
                </span>
                <div>
                  <h3 className="font-medium">AmICited Cloud</h3>
                  <p className="text-muted-foreground">
                    Checks other prompts and countries while you’re offline.
                  </p>
                </div>
              </div>
            </div>
            <svg
              aria-hidden
              viewBox="0 0 100 120"
              preserveAspectRatio="none"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              className="hidden h-28 w-full text-primary/60 @2xl:block"
            >
              <path d="M5 8H23C57 8 38 60 68 60H95M5 112H23C57 112 38 60 68 60M87 52L95 60L87 68" />
              <circle cx="5" cy="8" r="3" fill="currentColor" />
              <circle cx="5" cy="112" r="3" fill="currentColor" />
            </svg>
          </div>
          {cloud.status && <div className="border-t px-5 py-3 text-sm">{cloud.status}</div>}
        </section>
      )}
      {apps}
      {progress}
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
}: Omit<
  Parameters<typeof AiVisibilityDashboard>[0],
  "cloud" | "apps" | "progress" | "running" | "usage" | "onManagePrompts"
> & {
  linked: boolean;
}) {
  if (trackedPromptIds.length === 0)
    return linked ? null : (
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
