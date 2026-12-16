import { DomainName } from "~/amicited/DomainLogo";
import {
  compareIssues,
  issuePrompt,
  withInstructions,
  type Issue,
  type IssueAudit,
} from "@amicited/cloud-client/issues";
import { ProjectId, ThreadId, EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";
import { scopeProjectRef, scopeThreadRef } from "@t3tools/client-runtime/environment";
import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  createEnvironmentRpcCommand,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import { isThreadWorking } from "@t3tools/client-runtime/state/thread-inbox";
import { useNavigate } from "@tanstack/react-router";
import { MarketingIcon, marketingNavigate, marketingStarters } from "@amicited/ui-marketing";
import {
  Check,
  ChevronDown,
  ChevronRight,
  Circle,
  CircleCheck,
  Clock,
  Ellipsis,
  Globe,
  Kanban,
  List,
  ListChecks,
  MessageSquare,
  Loader,
  Plug,
  X,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import ChatMarkdown from "./components/ChatMarkdown";
import { Badge } from "./components/ui/badge";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuTrigger,
} from "./components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "./components/ui/popover";
import { SidebarMenuButton } from "./components/ui/sidebar";
import { Spinner } from "./components/ui/spinner";
import { Switch } from "./components/ui/switch";
import { Textarea } from "./components/ui/textarea";
import { toastManager } from "./components/ui/toast";
import { Toggle, ToggleGroup } from "./components/ui/toggle-group";
import { connectionAtomRuntime } from "./connection/runtime";
import { isElectron } from "./env";
import { useMediaQuery } from "./hooks/useMediaQuery";
import { useNewThreadHandler } from "./hooks/useHandleNewThread";
import { cn } from "./lib/utils";
import {
  DomainConnection,
  NewDomainDialog,
  useDomainConnection,
  useDomainLinks,
  useDomains,
} from "./marketingDomains";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "./state/environments";
import { SiteChangeReview } from "./amicited/SiteChangeReview";
import {
  useThreadProjection,
  useThreadCheckpointSummaries,
  useThreadShells,
} from "./state/entities";
import { useAtomCommand } from "./state/use-atom-command";

import { domainByProject } from "@amicited/cloud-client/domainModel";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { useIssues } from "./amicited/siteAuditState";
import { useComposerDraftStore } from "./composerDraftStore";
import { hasReadyMarketingAssistant } from "./marketingContext";
import { sanitizeLinkedPrompt } from "@t3tools/shared/promptLinks";
import { createLocalApi } from "./localApi";

const updateCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.update",
  label: "issues:update",
});
const configureCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.configureAudit",
  label: "issues:configure-audit",
});
const runAuditCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.runAudit",
  label: "issues:run-audit",
});

type IssueStage =
  | "todo"
  | "working"
  | "approval"
  | "input"
  | "failed"
  | "review"
  | "done"
  | "dismissed";
function issueStage(issue: Issue, thread: EnvironmentThreadShell | undefined): IssueStage {
  if (issue.status !== "open") return issue.status;
  if (!thread) return "todo";
  if (thread.hasPendingApprovals) return "approval";
  if (thread.hasPendingUserInput) return "input";
  if (isThreadWorking(thread)) return "working";
  if (thread.latestRun?.status === "completed") return "review";
  return thread.latestRun ? "failed" : "todo";
}

function isLocalIssue(issue: Issue) {
  return issue.fingerprint.startsWith("local-audit:") || issue.fingerprint.startsWith("tracking:");
}

/** Signing in to an AI app is fixed locally; every other connect issue is a report set up in AmICited. */
function findingPrompt(issue: Issue) {
  return issuePrompt({
    kind: issue.kind,
    title: sanitizeLinkedPrompt(issue.title).text,
    report: sanitizeLinkedPrompt(issue.report).text,
    body: sanitizeLinkedPrompt(issue.body).text,
  });
}

function isCloudConnect(issue: Issue) {
  return issue.kind === "connect" && !issue.fingerprint.startsWith("tracking:connection:");
}

function openThreadRoute(environmentId: EnvironmentId, threadId: string) {
  return {
    to: "/$environmentId/$threadId" as const,
    params: { environmentId, threadId },
  };
}

function useIssueActions(
  environmentId: EnvironmentId | null,
  domains: ReturnType<typeof useDomains>["rows"] = [],
) {
  const newThread = useNewThreadHandler();
  const navigate = useNavigate();
  const update = useAtomCommand(updateCommand);
  const shells = useThreadShells();
  const threads = new Map(
    shells
      .filter((thread) => thread.environmentId === environmentId)
      .map((thread) => [thread.id as string, thread]),
  );
  const providers = useEnvironmentProviders();
  const draftFor = (issue: Issue) =>
    environmentId && issue.threadId
      ? useComposerDraftStore
          .getState()
          .getDraftIdByRef(scopeThreadRef(environmentId, ThreadId.make(issue.threadId)))
      : null;
  const label = (issue: Issue, stage: IssueStage, long: boolean): string | null => {
    if (stage === "todo") {
      if (isCloudConnect(issue)) {
        if ((issue.threadId && threads.has(issue.threadId)) || draftFor(issue)) return "Open chat";
        return long ? "Open domain settings" : "Domain settings";
      }
      return issue.kind === "connect" ? "Connect" : long ? "Start fix" : "Start";
    }
    if (stage === "working" || stage === "input") return "Open chat";
    if (stage === "approval") return "Review approval";
    if (stage === "failed") return "Open run";
    if (stage === "review") return "Open chat";
    return null;
  };
  const setStatus = async (issue: Issue, status: Issue["status"]) => {
    if (!environmentId) return;
    const result = await update({ environmentId, input: { id: issue.id, status } });
    if (result._tag !== "Success")
      toastManager.add({ type: "error", title: "Could not update this issue. Please try again." });
  };
  const start = async (issue: Issue, instructions = "") => {
    if (!environmentId) return;
    if (issue.fingerprint.startsWith("tracking:connection:")) {
      await navigate({
        to: "/marketing-settings",
        search: { connect: issue.fingerprint.slice("tracking:connection:".length) },
      });
      return;
    }
    if (issue.threadId && threads.has(issue.threadId)) {
      await navigate(openThreadRoute(environmentId, issue.threadId));
      return;
    }
    const existingDraftId = draftFor(issue);
    if (existingDraftId) {
      if (instructions.trim()) {
        const drafts = useComposerDraftStore.getState();
        const prompt = drafts.getComposerDraft(existingDraftId)?.prompt || findingPrompt(issue);
        drafts.setPrompt(existingDraftId, withInstructions(prompt, instructions));
      }
      await navigate({ to: "/draft/$draftId", params: { draftId: existingDraftId } });
      return;
    }
    if (isCloudConnect(issue)) {
      const domain = domainByProject(domains, issue.projectId);
      await createLocalApi()
        .shell.openExternal(cloudPageUrl("data-sources", domain))
        .catch(() =>
          toastManager.add({ type: "error", title: "Could not open AmICited in your browser." }),
        );
      return;
    }
    const draft = await newThread(scopeProjectRef(environmentId, ProjectId.make(issue.projectId)), {
      prompt: withInstructions(findingPrompt(issue), instructions),
      sendImmediately: false,
    });
    if (!draft) {
      toastManager.add({ type: "error", title: "Could not open a thread for this issue." });
      return;
    }
    const result = await update({
      environmentId,
      input: { id: issue.id, threadId: draft.threadId },
    });
    if (result._tag !== "Success")
      toastManager.add({ type: "error", title: "Could not link this chat to the issue." });
    if (!hasReadyMarketingAssistant(providers.get(environmentId) ?? []))
      toastManager.add({ type: "info", title: "Choose an assistant to start this fix." });
  };
  return { start, setStatus, label, threads, domains };
}

function priorityBadge(issue: Issue): ReactNode {
  if (issue.kind === "connect") return <Badge variant="info">Connect next</Badge>;
  if (issue.priority === "high") return <Badge variant="error">High</Badge>;
  if (issue.priority === "medium") return <Badge variant="warning">Medium</Badge>;
  return <Badge variant="secondary">Low</Badge>;
}

const stageLabel: Record<IssueStage, string> = {
  todo: "To do",
  working: "In progress",
  approval: "Needs approval",
  input: "Needs your reply",
  failed: "Run did not finish",
  review: "Assistant replied",
  done: "Done",
  dismissed: "Dismissed",
};

const effortLabel = { small: "about 10 min", medium: "about 30 min", large: "an hour or more" };

const priorityLabel = { high: "High", medium: "Medium", low: "Low" };

const barHeights = ["h-1", "h-1.5", "h-2.5"];

function PriorityBars({ priority }: { priority: Issue["priority"] }) {
  const lit = priority === "high" ? 3 : priority === "medium" ? 2 : 1;
  const tone =
    priority === "high"
      ? "bg-destructive-foreground"
      : priority === "medium"
        ? "bg-warning-foreground"
        : "bg-muted-foreground";
  return (
    <span aria-hidden="true" className="inline-flex h-2.5 shrink-0 items-end gap-0.5">
      {barHeights.map((height, index) => (
        <span
          key={height}
          className={cn("w-0.75 rounded-xs", height, index < lit ? tone : "bg-foreground/15")}
        />
      ))}
    </span>
  );
}

function StageIcon({ stage }: { stage: IssueStage }) {
  if (stage === "review")
    return <CircleCheck className="size-4 shrink-0 text-success-foreground" aria-hidden="true" />;
  if (stage === "working")
    return <Loader className="size-4 shrink-0 text-info-foreground" aria-hidden="true" />;
  if (stage === "done")
    return <Check className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
  if (stage === "dismissed")
    return <X className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
  return <Circle className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />;
}

function issueProgress(issue: Issue, stage: IssueStage): string | null {
  if (stage === "working") return "agent working";
  if (stage === "approval") return "waiting for approval";
  if (stage === "input") return "waiting for your reply";
  if (stage === "failed") return "run did not finish";
  if (stage === "review") return "assistant replied";
  if (stage === "done") {
    if (issue.resolution === "audit") return "verified by the audit";
    if (issue.resolution === "settled") return "chat settled · unverified";
    if (issue.resolution === "agent") return "assistant marked done · unverified";
    return "marked done · unverified";
  }
  if (stage === "dismissed") return "dismissed";
  return issue.effort ? effortLabel[issue.effort] : null;
}

function IssueMeta({
  issue,
  hostname,
  progress,
}: {
  issue: Issue;
  hostname?: string | undefined;
  progress?: string | null | undefined;
}) {
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {issue.kind === "connect" ? (
        <Plug className="size-3 shrink-0" aria-hidden="true" />
      ) : (
        <PriorityBars priority={issue.priority} />
      )}
      <span className="truncate">
        <span className="text-foreground/85">
          {issue.kind === "connect" ? "Connection" : priorityLabel[issue.priority]}
        </span>
        {issue.report && ` · ${issue.report}`}
        {hostname && (
          <>
            {" "}
            · <DomainName hostname={hostname} />
          </>
        )}
        {progress && ` · ${progress}`}
      </span>
    </span>
  );
}

type StagedIssue = { issue: Issue; stage: IssueStage };

function FixWithInstructions({
  issue,
  actions,
}: {
  issue: Issue;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const [open, setOpen] = useState(false);
  const [instructions, setInstructions] = useState("");
  const submit = () => {
    if (!instructions.trim()) return;
    setOpen(false);
    void actions.start(issue, instructions);
  };
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger render={<Button variant="outline" />}>Fix with instructions</PopoverTrigger>
      <PopoverPopup align="start" width="md" aria-label="Fix with instructions">
        <form
          className="flex flex-col gap-3"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <Textarea
            autoFocus
            aria-label="Instructions for the assistant"
            placeholder="Only change the product page"
            value={instructions}
            onChange={(event) => setInstructions(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
                event.preventDefault();
                submit();
              }
            }}
          />
          <Button type="submit" size="sm" className="self-end" disabled={!instructions.trim()}>
            Start fix
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}

function IssueResult({
  thread,
  actions,
  issue,
}: {
  thread: EnvironmentThreadShell;
  actions: ReturnType<typeof useIssueActions>;
  issue: Issue;
}) {
  const ref = scopeThreadRef(thread.environmentId, thread.id);
  const detail = useThreadProjection(ref);
  const checkpoints = useThreadCheckpointSummaries(ref);
  const runId = thread.latestRun?.runId;
  if (!runId) return null;
  const reply = detail?.projection.messages.findLast(
    (message) => message.role === "assistant" && message.runId === runId && message.text.trim(),
  )?.text;
  const changed = checkpoints.some(
    (entry) => entry.runId === runId && entry.status === "ready" && entry.files.length > 0,
  );
  if (changed)
    return (
      <p className="text-xs text-muted-foreground">
        Local file changes are ready to review in chat.
      </p>
    );
  return (
    <SiteChangeReview
      key={runId}
      threadRef={ref}
      domain={domainByProject(actions.domains, issue.projectId)}
      reply={reply}
      changedRun={undefined}
      canOpenPreview={false}
    />
  );
}

function IssueDetail({
  issue,
  stage,
  hostname,
  embedded,
  actions,
}: StagedIssue & {
  hostname?: string | undefined;
  embedded?: boolean;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const day = (value: string) =>
    new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
  const primary = actions.label(issue, stage, true);
  const thread = issue.threadId ? actions.threads.get(issue.threadId) : undefined;
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {embedded ? null : (
        <header className="flex flex-col gap-2.5">
          <p className="text-xs text-muted-foreground">
            {hostname && (
              <>
                <DomainName hostname={hostname} /> ·{" "}
              </>
            )}
            {[
              issue.report,
              `First seen ${day(issue.firstSeenAt)}`,
              `Last seen ${day(issue.lastSeenAt)}`,
            ]
              .filter(Boolean)
              .join(" · ")}
          </p>
          <h2 className="text-2xl font-bold tracking-tight">{issue.title}</h2>
          <div className="flex flex-wrap gap-1.5">
            {priorityBadge(issue)}
            {issue.effort ? <Badge variant="secondary">{effortLabel[issue.effort]}</Badge> : null}
            <Badge variant="outline">{stageLabel[stage]}</Badge>
          </div>
        </header>
      )}
      <div className="text-sm">
        <ChatMarkdown text={issue.body} cwd={undefined} />
      </div>
      {issue.kind === "fix" && issue.evidence?.destination.startsWith("/prompts") ? (
        <div>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              const destination = issue.evidence!.destination;
              marketingNavigate(
                issue.fingerprint.startsWith("tracking:")
                  ? `${destination}&issue=${encodeURIComponent(issue.id)}`
                  : destination,
              );
            }}
          >
            Open answers
          </Button>
        </div>
      ) : null}
      {stage === "review" && issue.kind === "fix" && thread ? (
        <IssueResult thread={thread} actions={actions} issue={issue} />
      ) : (
        <p className="text-xs text-muted-foreground">{issueProgress(issue, stage)}</p>
      )}
      {issue.status === "open" ? (
        <div className="flex flex-wrap items-center gap-2 border-t pt-4">
          {!embedded && primary ? (
            <Button onClick={() => void actions.start(issue)}>{primary}</Button>
          ) : null}
          {stage === "todo" &&
          issue.kind === "fix" &&
          !(issue.threadId && actions.threads.has(issue.threadId)) ? (
            <FixWithInstructions issue={issue} actions={actions} />
          ) : null}
          <Button variant="outline" onClick={() => void actions.setStatus(issue, "done")}>
            Mark as done
          </Button>
          <span className="flex-1" />
          <Button variant="ghost-muted" onClick={() => void actions.setStatus(issue, "dismissed")}>
            Dismiss
          </Button>
        </div>
      ) : embedded ? null : (
        <div className="flex border-t pt-4">
          <Button variant="outline" onClick={() => void actions.setStatus(issue, "open")}>
            {issue.status === "done" ? "Reopen" : "Restore"}
          </Button>
        </div>
      )}
    </div>
  );
}

function IssueRow({
  issue,
  stage,
  rank,
  hostname,
  selected,
  split,
  onSelect,
  actions,
}: StagedIssue & {
  rank?: number | undefined;
  hostname?: string | undefined;
  selected: boolean;
  /** In the split layout the detail pane carries the actions, so the row stays compact. */
  split: boolean;
  onSelect: () => void;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const primary = actions.label(issue, stage, false);
  return (
    <li
      className={cn(
        "border-b last:border-b-0",
        split && selected && "bg-accent inset-ring-2 inset-ring-primary",
      )}
    >
      <div className="flex items-center gap-3 px-4 py-4">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-start gap-3 text-left"
          aria-expanded={split ? undefined : selected}
          aria-current={split && selected ? "true" : undefined}
          onClick={onSelect}
        >
          <span className="flex size-5 shrink-0 items-center justify-center text-xs text-muted-foreground tabular-nums">
            {rank ?? <StageIcon stage={stage} />}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className={cn("text-sm font-medium", split ? "line-clamp-2" : "truncate")}>
              {issue.title}
            </span>
            <IssueMeta issue={issue} hostname={hostname} progress={issueProgress(issue, stage)} />
          </span>
        </button>
        {split ? null : primary ? (
          <Button
            size="sm"
            variant={stage === "review" ? "default" : "outline"}
            onClick={() => void actions.start(issue)}
          >
            {primary}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => void actions.setStatus(issue, "open")}>
            {issue.status === "done" ? "Reopen" : "Restore"}
          </Button>
        )}
      </div>
      {!split && selected ? (
        <div className="pr-3 pb-3 pl-11">
          <IssueDetail issue={issue} stage={stage} embedded actions={actions} />
        </div>
      ) : null}
    </li>
  );
}

// The task's own status only covers dispatch; the agent's turn runs in the audit thread.
function auditRunning(audit: IssueAudit, threads: ReadonlyMap<string, EnvironmentThreadShell>) {
  const thread = audit.threadId ? threads.get(audit.threadId) : undefined;
  return audit.lastRunStatus === "running" || (thread !== undefined && isThreadWorking(thread));
}

function auditSummary(audit: IssueAudit): string {
  const when = audit.lastRunAt
    ? `last ran ${new Date(audit.lastRunAt).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" })}`
    : "has not run yet";
  return audit.enabled
    ? `Daily AmICited audit at ${audit.timeOfDay} · ${when}`
    : `Daily AmICited audit is off · ${when}`;
}

function AuditSettingsDialog({
  audit,
  environmentId,
  hostname,
  open,
  onOpenChange,
}: {
  audit: IssueAudit;
  environmentId: EnvironmentId;
  hostname: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const configure = useAtomCommand(configureCommand);
  const [enabled, setEnabled] = useState(audit.enabled);
  const [timeOfDay, setTimeOfDay] = useState(audit.timeOfDay);
  const [instructions, setInstructions] = useState(audit.instructions);
  const [saving, setSaving] = useState(false);
  const save = async () => {
    setSaving(true);
    const result = await configure({
      environmentId,
      input: { projectId: audit.projectId, enabled, timeOfDay, instructions },
    });
    setSaving(false);
    if (result._tag === "Success") onOpenChange(false);
    else toastManager.add({ type: "error", title: "Could not save the daily audit." });
  };
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>
            Daily audit · <DomainName hostname={hostname} />
          </DialogTitle>
          <DialogDescription>
            An agent reads every AmICited report and keeps your issues up to date. A run missed
            while the computer was off happens as soon as the app is open again.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <div className="flex flex-col gap-4">
            <label className="flex items-center justify-between gap-4 text-sm">
              Run the audit every day
              <Switch
                checked={enabled}
                onCheckedChange={setEnabled}
                aria-label="Run the audit every day"
              />
            </label>
            <label className="flex items-center justify-between gap-4 text-sm">
              Time
              <Input
                nativeInput
                size="sm"
                type="time"
                value={timeOfDay}
                onChange={(event) => setTimeOfDay(event.target.value)}
                className="w-28"
              />
            </label>
            {isElectron ? <OpenAtLoginRow /> : null}
            <label className="flex flex-col gap-1.5 text-sm">
              Extra instructions
              <Textarea
                value={instructions}
                placeholder="For example: focus on product pages, ignore the /careers section."
                onChange={(event) => setInstructions(event.target.value)}
              />
            </label>
          </div>
        </DialogPanel>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={saving || !timeOfDay} onClick={() => void save()}>
            Save
          </Button>
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}

function OpenAtLoginRow() {
  const bridge = window.desktopBridge;
  const [value, setValue] = useState<boolean | null>(() => bridge?.getOpenAtLogin?.() ?? null);
  if (value === null) return null;
  return (
    <label className="flex items-center justify-between gap-4 text-sm">
      <span>
        Open AmICited when the computer starts
        <span className="block text-xs text-muted-foreground">
          So a missed audit runs right away.
        </span>
      </span>
      <Switch
        checked={value}
        aria-label="Open AmICited when the computer starts"
        onCheckedChange={(next) => {
          setValue(next);
          void bridge?.setOpenAtLogin?.(next).then(setValue);
        }}
      />
    </label>
  );
}

function DomainAuditSetup({
  environmentId,
  domain,
  audit,
}: {
  environmentId: EnvironmentId;
  domain: { projectId: string; hostname: string; brand: string; connectionRef: string };
  audit: IssueAudit | undefined;
}) {
  const { connection } = useDomainConnection(environmentId, domain.projectId);
  const configure = useAtomCommand(configureCommand);
  const connected = connection?.state === "connected";
  return (
    <section className="rounded-lg border bg-card p-4">
      <h2 className="text-sm font-semibold">
        Daily AmICited audit for <DomainName hostname={domain.hostname} />
      </h2>
      <p className="mt-1 text-sm text-muted-foreground">
        {connected
          ? "An assistant reviews connected AmICited reports and ranks what to fix each morning."
          : "Connect AmICited to let an assistant find issues in your cloud reports."}
      </p>
      <div className="mt-3">
        {connected ? (
          <Button
            onClick={() =>
              void configure({
                environmentId,
                input: { projectId: domain.projectId, enabled: true },
              }).then((result) => {
                if (result._tag !== "Success")
                  toastManager.add({ type: "error", title: "Could not turn on the daily audit." });
              })
            }
          >
            {audit ? "Turn on daily audit" : "Start the daily audit"}
          </Button>
        ) : (
          <DomainConnection domain={domain} destination={environmentId} />
        )}
      </div>
    </section>
  );
}

function AuditBar({
  environmentId,
  audit,
  hostname,
  showHost,
  running,
  thread,
  settingUp,
}: {
  environmentId: EnvironmentId;
  audit: IssueAudit;
  hostname: string;
  showHost: boolean;
  running: boolean;
  thread: EnvironmentThreadShell | undefined;
  /** Matches the audit prompt: a domain with no issues yet gets the account setup run. */
  settingUp: boolean;
}) {
  const navigate = useNavigate();
  const run = useAtomCommand(runAuditCommand);
  const [starting, setStarting] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const threadId = audit.threadId;
  const status = thread?.latestRun?.status;
  const unfinished =
    audit.lastRunStatus === "failed" ||
    status === "interrupted" ||
    status === "cancelled" ||
    status === "failed";
  return (
    <div
      data-spotlight="audit"
      className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-lg bg-muted py-1.5 pr-1.5 pl-3 text-sm"
    >
      {running || starting ? (
        <Spinner size="sm" role="presentation" aria-hidden />
      ) : (
        <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
      <p role={running ? "status" : undefined} className="min-w-0 flex-1">
        {showHost ? (
          <span className="font-medium">
            <DomainName hostname={hostname} /> ·{" "}
          </span>
        ) : null}
        {running && settingUp ? (
          <>
            <span className="font-medium">Setting up your account.</span>{" "}
            <span className="text-muted-foreground">
              An agent is running a site audit and AI visibility checks. Issues appear here as they
              are found.
            </span>
          </>
        ) : running ? (
          <>
            <span className="font-medium">Audit running.</span>{" "}
            <span className="text-muted-foreground">Issues appear here as they are found.</span>
          </>
        ) : (
          <span className="text-muted-foreground">
            {unfinished && (
              <strong className="text-warning-foreground">Run did not finish. </strong>
            )}
            {auditSummary(audit)}
            {audit.lastRunStatus === "failed" && audit.lastRunError
              ? ` · ${audit.lastRunError}`
              : ""}
          </span>
        )}
      </p>
      {running ? (
        threadId ? (
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void navigate(openThreadRoute(environmentId, threadId))}
          >
            Watch the audit
          </Button>
        ) : null
      ) : (
        <Button
          size="xs"
          variant="ghost"
          disabled={starting}
          onClick={() => {
            setStarting(true);
            void run({ environmentId, input: { projectId: audit.projectId } }).then((result) => {
              setStarting(false);
              if (result._tag !== "Failure") return;
              const error = squashAtomCommandFailure(result);
              toastManager.add({
                type: "error",
                title: "Could not start the audit.",
                ...(error instanceof Error ? { description: error.message } : {}),
              });
            });
          }}
        >
          {starting ? "Starting audit…" : "Run audit now"}
        </Button>
      )}
      <Menu>
        <MenuTrigger render={<Button size="icon-xs" variant="ghost" aria-label="Audit options" />}>
          <Ellipsis />
        </MenuTrigger>
        <MenuPopup align="end">
          {threadId && !running ? (
            <MenuItem onClick={() => void navigate(openThreadRoute(environmentId, threadId))}>
              Audit thread
            </MenuItem>
          ) : null}
          <MenuItem onClick={() => setSettingsOpen(true)}>Settings</MenuItem>
        </MenuPopup>
      </Menu>
      {settingsOpen ? (
        <AuditSettingsDialog
          audit={audit}
          environmentId={environmentId}
          hostname={hostname}
          open={settingsOpen}
          onOpenChange={setSettingsOpen}
        />
      ) : null}
    </div>
  );
}

const listStages = ["approval", "input", "review", "failed", "working", "todo"] as const;
const boardColumns = ["todo", "working", "approval", "input", "failed", "review", "done"] as const;
const emptyLane: Record<(typeof boardColumns)[number], string> = {
  todo: "Nothing to do. The next audit checks again.",
  working: "Issues you start move here while an agent works on them.",
  approval: "No approvals pending.",
  input: "No replies needed.",
  failed: "No unfinished runs.",
  review: "Open the chat to see what the assistant did or suggested.",
  done: "Fixed issues land here.",
};
const doneLanePreview = 4;

function IssuesHeading() {
  return (
    <div data-am-hero="issues" data-spotlight="issues-page">
      <div>
        <p data-am-eyebrow="">Website audit</p>
        <h1>
          Website <span className="text-primary">issues</span>
        </h1>
      </div>
    </div>
  );
}

export function IssuesPage({
  destination,
  site,
  issueId,
}: {
  destination?: string | undefined;
  site?: string | undefined;
  issueId?: string | undefined;
}) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ? EnvironmentId.make(destination) : primary;
  const domains = useDomains(environmentId);
  const snapshot = useIssues(environmentId);
  const actions = useIssueActions(environmentId, domains.rows);
  const links = useDomainLinks(
    environmentId,
    domains.rows.map((domain) => domain.projectId),
  );
  const wide = useMediaQuery("xl");
  const [domainFilter, setDomainFilter] = useState<string | null>(site ?? null);
  const [view, setView] = useState<"list" | "board">("list");
  const [selectedId, setSelectedId] = useState<string | null>(issueId ?? null);
  const [filter, setFilter] = useState<"open" | "working" | "done" | "dismissed" | null>(null);
  const [doneOpen, setDoneOpen] = useState(false);
  const [newDomainOpen, setNewDomainOpen] = useState(false);
  if (!environmentId) return <p role="status">Connecting…</p>;
  if (domains.loaded && domains.rows.length === 0)
    return (
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-2">
        <NewDomainDialog open={newDomainOpen} onOpenChange={setNewDomainOpen} />
        <IssuesHeading />
        <p className="text-sm text-muted-foreground">
          Add a website so an agent can audit it and list what needs attention.
        </p>
        <Button className="mt-3" onClick={() => setNewDomainOpen(true)}>
          New domain
        </Button>
      </div>
    );
  const shown = domains.rows.filter(
    (row) => domainFilter === null || row.projectId === domainFilter,
  );
  const hostnames = new Map(domains.rows.map((row) => [row.projectId, row.hostname]));
  const auditFor = new Map(snapshot.audits.map((audit) => [audit.projectId, audit]));
  const linked = shown.filter((domain) => links.get(domain.projectId) === "linked");
  const shownIds = new Set(shown.map((domain) => domain.projectId));
  const linkedIds = new Set(linked.map((domain) => domain.projectId));
  const staged: ReadonlyArray<StagedIssue> = snapshot.issues
    .filter((issue) =>
      isLocalIssue(issue) ? shownIds.has(issue.projectId) : linkedIds.has(issue.projectId),
    )
    .toSorted(compareIssues)
    .map((issue) => ({
      issue,
      stage: issueStage(issue, issue.threadId ? actions.threads.get(issue.threadId) : undefined),
    }));
  const current =
    filter ?? staged.find(({ issue }) => issue.id === issueId)?.issue.status ?? "open";
  const matches = ({ issue, stage }: StagedIssue, key: typeof current) =>
    key === "working" ? issue.status === "open" && stage !== "todo" : issue.status === key;
  const filteredIssues = staged.filter((entry) => matches(entry, current));
  const groups = [...listStages, "done", "dismissed"] as const;
  const sections = groups
    .map((stage) => ({ stage, rows: filteredIssues.filter((row) => row.stage === stage) }))
    .filter((group) => group.rows.length > 0);
  const needsSetup = shown.filter((domain) => {
    const link = links.get(domain.projectId);
    return link === "locked" || (link === "linked" && !auditFor.get(domain.projectId)?.enabled);
  });
  const audited = linked.flatMap((row) => {
    const audit = auditFor.get(row.projectId);
    return audit
      ? [{ audit, hostname: row.hostname, running: auditRunning(audit, actions.threads) }]
      : [];
  });
  const showHost = domainFilter === null && domains.rows.length > 1;
  const hostOf = (issue: Issue) => (showHost ? hostnames.get(issue.projectId) : undefined);
  const anyRunning = audited.some(({ running }) => running);
  // A wide window always shows one issue in full, so the page never opens onto empty space.
  const picked =
    filteredIssues.find(({ issue }) => issue.id === selectedId) ??
    (wide ? sections[0]?.rows[0] : undefined);
  const detail = view === "list" && wide ? picked : undefined;
  const split = detail !== undefined;
  const row = ({ issue, stage }: StagedIssue, rank?: number) => (
    <IssueRow
      key={issue.id}
      issue={issue}
      stage={stage}
      rank={rank}
      hostname={hostOf(issue)}
      selected={picked?.issue.id === issue.id}
      split={split}
      onSelect={() => setSelectedId(!split && selectedId === issue.id ? null : issue.id)}
      actions={actions}
    />
  );
  const list = (
    <div className="flex min-w-0 flex-col gap-4">
      {sections.map(({ stage, rows }) => (
        <section key={stage} aria-label={stageLabel[stage]} className="flex flex-col gap-1.5">
          <h2 className="px-0.5 text-xs font-semibold text-muted-foreground">
            {stageLabel[stage]} <span className="font-normal">{rows.length}</span>
          </h2>
          <ol className="overflow-hidden rounded-2xl border bg-card shadow-sm">
            {rows.map((entry, index) => row(entry, stage === "todo" ? index + 1 : undefined))}
          </ol>
        </section>
      ))}
      {filteredIssues.length === 0 && (staged.length > 0 || (audited.length > 0 && !anyRunning)) ? (
        <p className="text-sm text-muted-foreground" role="status">
          {current === "open"
            ? "No open issues. The next audit checks again."
            : "No issues with this status."}
        </p>
      ) : null}
    </div>
  );
  return (
    <div
      className={cn(
        "mx-auto flex w-full flex-col gap-4",
        view === "board" ? "max-w-screen-2xl" : split ? "max-w-7xl" : "max-w-4xl",
      )}
    >
      <IssuesHeading />
      <div className="flex flex-wrap items-center gap-2">
        {view === "list" && staged.length > 0 && (
          <div className="flex flex-wrap gap-2" role="group" aria-label="Issue status">
            {(["open", "working", "done", "dismissed"] as const).map((key) => (
              <Button
                key={key}
                aria-pressed={current === key}
                variant={current === key ? "default" : "outline"}
                onClick={() => {
                  setFilter(key);
                  setSelectedId(null);
                }}
              >
                {key === "open" ? "All open" : stageLabel[key]}{" "}
                {staged.filter((entry) => matches(entry, key)).length}
              </Button>
            ))}
          </div>
        )}
        <span className="flex-1" />
        {domains.rows.length > 1 ? (
          <Menu>
            <MenuTrigger render={<Button size="sm" variant="outline" aria-label="Domain" />}>
              {domainFilter && hostnames.has(domainFilter) ? (
                <DomainName hostname={hostnames.get(domainFilter)!} />
              ) : (
                <>
                  <Globe />
                  All domains
                </>
              )}
              <ChevronDown />
            </MenuTrigger>
            <MenuPopup align="end">
              <MenuRadioGroup
                value={domainFilter ?? ""}
                onValueChange={(value) => setDomainFilter(value === "" ? null : String(value))}
              >
                <MenuRadioItem value="" closeOnClick>
                  All domains
                </MenuRadioItem>
                {domains.rows.map((domain) => (
                  <MenuRadioItem key={domain.projectId} value={domain.projectId} closeOnClick>
                    <DomainName hostname={domain.hostname} />
                  </MenuRadioItem>
                ))}
              </MenuRadioGroup>
            </MenuPopup>
          </Menu>
        ) : null}
        {linked.length > 0 || staged.length > 0 ? (
          <ToggleGroup
            aria-label="View"
            value={[view]}
            onValueChange={(values) => {
              if (values[0] === "list" || values[0] === "board") setView(values[0]);
            }}
          >
            <Toggle value="list" aria-label="List" title="List">
              <List />
            </Toggle>
            <Toggle value="board" aria-label="Board" title="Board">
              <Kanban />
            </Toggle>
          </ToggleGroup>
        ) : null}
      </div>
      {audited.map(({ audit, hostname, running }) => (
        <AuditBar
          key={audit.projectId}
          running={running}
          thread={audit.threadId ? actions.threads.get(audit.threadId) : undefined}
          settingUp={
            !snapshot.issues.some(
              (issue) => issue.projectId === audit.projectId && !isLocalIssue(issue),
            )
          }
          environmentId={environmentId}
          audit={audit}
          hostname={hostname}
          showHost={shown.length > 1}
        />
      ))}
      {needsSetup.map((domain) => (
        <DomainAuditSetup
          key={domain.projectId}
          environmentId={environmentId}
          domain={domain}
          audit={auditFor.get(domain.projectId)}
        />
      ))}
      {linked.length === 0 && staged.length === 0 ? null : view === "board" ? (
        <div className="grid grid-cols-1 gap-x-4 gap-y-6 md:grid-cols-2 xl:grid-cols-4">
          {boardColumns.map((column) => {
            const cards = staged.filter(({ stage }) => stage === column);
            const ordered =
              column === "done"
                ? cards.toSorted((a, b) =>
                    (b.issue.resolvedAt ?? "").localeCompare(a.issue.resolvedAt ?? ""),
                  )
                : cards;
            const visible =
              column === "done" && !doneOpen ? ordered.slice(0, doneLanePreview) : ordered;
            return (
              <section
                key={column}
                aria-label={stageLabel[column]}
                className="flex min-w-0 flex-col gap-2"
              >
                <h2 className="flex items-center gap-1.5 px-0.5 text-sm font-semibold">
                  <StageIcon stage={column} />
                  {stageLabel[column]}
                  <span className="font-normal text-muted-foreground">{cards.length}</span>
                </h2>
                {cards.length === 0 ? (
                  <p className="rounded-xl border border-dashed p-3 text-xs text-muted-foreground">
                    {emptyLane[column]}
                  </p>
                ) : (
                  <ul className="flex flex-col gap-2">
                    {visible.map(({ issue, stage }) => (
                      <BoardCard
                        key={issue.id}
                        issue={issue}
                        stage={stage}
                        hostname={hostOf(issue)}
                        actions={actions}
                      />
                    ))}
                  </ul>
                )}
                {visible.length < ordered.length ? (
                  <div>
                    <Button size="xs" variant="ghost-muted" onClick={() => setDoneOpen(true)}>
                      Show {ordered.length - visible.length} more
                    </Button>
                  </div>
                ) : null}
              </section>
            );
          })}
        </div>
      ) : detail ? (
        <div className="grid grid-cols-[minmax(0,26rem)_minmax(0,1fr)] items-start gap-6">
          {list}
          <section
            aria-label="Issue details"
            className="sticky top-4 max-h-[calc(100dvh-7rem)] overflow-y-auto rounded-2xl border bg-card p-6 shadow-sm"
          >
            <IssueDetail
              key={detail.issue.id}
              issue={detail.issue}
              stage={detail.stage}
              hostname={hostOf(detail.issue)}
              actions={actions}
            />
          </section>
        </div>
      ) : (
        list
      )}
    </div>
  );
}

function BoardCard({
  issue,
  stage,
  hostname,
  actions,
}: StagedIssue & {
  hostname?: string | undefined;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const primary = actions.label(issue, stage, false);
  return (
    <li
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border p-3.5",
        stage === "done" ? "text-muted-foreground" : "bg-card",
      )}
    >
      <span className="text-sm font-medium">{issue.title}</span>
      <IssueMeta issue={issue} hostname={hostname} />
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground first-letter:uppercase">
          {issueProgress(issue, stage)}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {stage === "review" ? (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => void actions.setStatus(issue, "done")}
            >
              Mark as done
            </Button>
          ) : null}
          {primary ? (
            <Button
              size="xs"
              variant={stage === "review" ? "default" : "outline"}
              onClick={() => void actions.start(issue)}
            >
              {primary}
            </Button>
          ) : (
            <Button
              size="xs"
              variant="ghost-muted"
              onClick={() => void actions.setStatus(issue, "open")}
            >
              Reopen
            </Button>
          )}
        </div>
      </div>
    </li>
  );
}

/** Sits above the chat list so issues are the first destination. */
export function IssuesSidebarRow({ active, onOpen }: { active: boolean; onOpen: () => void }) {
  const environmentId = usePrimaryEnvironmentId();
  const snapshot = useIssues(environmentId);
  const domains = useDomains(environmentId);
  const links = useDomainLinks(
    environmentId,
    domains.rows.map((domain) => domain.projectId),
  );
  const linked = (projectId: string) => links.get(projectId) === "linked";
  const open = snapshot.issues.filter(
    (issue) =>
      issue.status === "open" &&
      (linked(issue.projectId) ||
        (isLocalIssue(issue) &&
          domains.rows.some((domain) => domain.projectId === issue.projectId))),
  ).length;
  const audited = snapshot.audits.some((audit) => audit.enabled && linked(audit.projectId));
  const known = [...links.values()].every((link) => link !== "unknown");
  return (
    <div className="px-2 pb-1">
      <SidebarMenuButton
        data-spotlight="issues"
        isActive={active}
        render={<a href="/issues" />}
        onClick={(event) => {
          event.preventDefault();
          onOpen();
        }}
      >
        <ListChecks />
        <span className="flex-1">Issues</span>
        {open > 0 ? (
          <Badge variant="default">{open}</Badge>
        ) : known && !audited ? (
          <span className="text-xs text-muted-foreground">Connect</span>
        ) : null}
      </SidebarMenuButton>
    </div>
  );
}

const landingHeading =
  "flex h-5 items-center gap-2 px-2 text-caption font-semibold uppercase tracking-wide text-muted-foreground";
const landingRow = "flex min-h-11 items-center gap-2.5 rounded-lg px-2 py-1.5";

/** The website's work stays reachable from the regular new-chat composer. */
export function MarketingLanding({
  environmentId,
  projectId,
  onStarter,
}: {
  environmentId: EnvironmentId | null | undefined;
  projectId: ProjectId | null | undefined;
  onStarter: (prompt: string) => void;
}) {
  const snapshot = useIssues(environmentId);
  const domains = useDomains(environmentId);
  const actions = useIssueActions(environmentId ?? null, domains.rows);
  const navigate = useNavigate();
  const domain = domainByProject(domains.rows, projectId ?? undefined);
  const websiteId = domain?.projectId;
  const links = useDomainLinks(environmentId, websiteId ? [websiteId] : []);
  const link = websiteId ? links.get(websiteId) : undefined;
  const open = snapshot.issues
    .filter(
      (issue) =>
        issue.projectId === websiteId &&
        issue.status === "open" &&
        (isLocalIssue(issue) || link === "linked"),
    )
    .toSorted(compareIssues);
  const next = open.find((issue) => issue.kind === "fix");
  const blocker = open.find((issue) => issue.kind === "connect");
  const audit = snapshot.audits.find((row) => row.projectId === websiteId);
  const auditing = audit !== undefined && auditRunning(audit, actions.threads);
  const approvals = [...actions.threads.values()].filter(
    (thread) =>
      thread.hasPendingApprovals &&
      domainByProject(domains.rows, thread.projectId)?.projectId === websiteId &&
      websiteId,
  );
  const recent = [...actions.threads.values()]
    .filter(
      (thread) =>
        !thread.archivedAt &&
        (domain
          ? domainByProject(domains.rows, thread.projectId)?.projectId === websiteId
          : thread.projectId === projectId),
    )
    .toSorted((a, b) => b.updatedAt.localeCompare(a.updatedAt))
    .slice(0, 4);
  const openIssues = () =>
    void navigate({
      to: "/issues",
      search: {
        ...(environmentId ? { environment: environmentId } : {}),
        ...(websiteId ? { site: websiteId } : {}),
      },
    });
  const [brief, setBrief] = useState<{
    task: string;
    source: string;
    audience: string;
    outcome: string;
  } | null>(null);
  const nextStage = next
    ? issueStage(next, next.threadId ? actions.threads.get(next.threadId) : undefined)
    : null;
  const [connectingFiles, setConnectingFiles] = useState(false);
  // Only sites whose pages live in code can be edited through their files.
  const needsFiles =
    domain && !domain.siteFiles && ["git", "headless", "unknown"].includes(domain.cms ?? "unknown");

  return (
    <div className="grid w-full gap-4 pt-4 pb-2 text-left">
      {domain && (
        <section
          aria-label="Website activity"
          className="flex min-w-0 flex-col gap-1 rounded-2xl border bg-card p-3"
        >
          <h2 className={landingHeading}>Website activity</h2>
          {next && nextStage && (
            <div className={landingRow}>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">{next.title}</p>
                <p className="text-xs text-muted-foreground">
                  {priorityLabel[next.priority]} priority · {stageLabel[nextStage]}
                </p>
              </div>
              <Button size="xs" onClick={() => void actions.start(next)}>
                {actions.label(next, nextStage, true)}
              </Button>
            </div>
          )}
          <div className={landingRow}>
            <p
              role={auditing ? "status" : undefined}
              className="flex flex-1 items-center gap-2 text-xs text-muted-foreground"
            >
              {auditing ? <Spinner size="xs" role="presentation" aria-hidden /> : null}
              {auditing
                ? "Audit running"
                : audit?.lastRunAt
                  ? `Last audit ${new Date(audit.lastRunAt).toLocaleString()}`
                  : "No website audit yet"}
            </p>
            <Button size="xs" variant="outline" onClick={openIssues}>
              Open Issues
            </Button>
          </div>
          {environmentId && approvals.length > 0 && (
            <div className={landingRow}>
              <span className="flex-1 text-sm">
                {approvals.length} {approvals.length === 1 ? "chat needs" : "chats need"} approval
              </span>
              <Button
                size="xs"
                variant="outline"
                onClick={() => void navigate(openThreadRoute(environmentId, approvals[0]!.id))}
              >
                Review approval
              </Button>
            </div>
          )}
          {needsFiles && (
            <div className={landingRow}>
              <p className="flex-1 text-xs text-muted-foreground">No site files connected</p>
              <Button size="xs" variant="outline" onClick={() => setConnectingFiles(true)}>
                Connect site files
              </Button>
            </div>
          )}
          {connectingFiles && domain && (
            <NewDomainDialog
              open
              onOpenChange={setConnectingFiles}
              destination={environmentId}
              editing={domain}
            />
          )}
          {blocker && (
            <div className={landingRow}>
              <span className="flex-1 text-sm">{blocker.title}</span>
              <Button size="xs" variant="outline" onClick={() => void actions.start(blocker)}>
                {actions.label(blocker, "todo", false)}
              </Button>
            </div>
          )}
        </section>
      )}
      <section aria-label="Start something new" className="order-first">
        <ul className="flex flex-wrap justify-center gap-2">
          {marketingStarters.map((starter) => (
            <li key={starter.prompt}>
              <button
                type="button"
                className="flex cursor-pointer items-center gap-2 rounded-full border bg-card px-4 py-2 text-sm font-semibold hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                onClick={() =>
                  setBrief({
                    task: starter.prompt,
                    source: domain ? `https://${domain.hostname}/` : "",
                    audience: domain?.brandProfile?.audience ?? "",
                    outcome: "",
                  })
                }
              >
                <span
                  aria-hidden="true"
                  className="flex shrink-0 items-center text-primary [&_svg]:size-4"
                >
                  <MarketingIcon name={starter.icon} />
                </span>
                {starter.label}
              </button>
            </li>
          ))}
        </ul>
      </section>
      {environmentId && recent.length > 0 && (
        <section aria-label="Recent chats">
          <h2 className="mb-3 text-xl font-bold tracking-tight">Recent chats</h2>
          <ul className="divide-y overflow-hidden rounded-2xl border bg-card shadow-sm">
            {recent.map((thread) => (
              <li key={thread.id}>
                <button
                  type="button"
                  className="flex w-full items-center gap-3 px-4 py-3 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                  onClick={() => void navigate(openThreadRoute(environmentId, thread.id))}
                >
                  <span className="rounded-lg bg-accent p-2 text-primary">
                    <MessageSquare size={16} />
                  </span>
                  <span className="min-w-0 flex-1 truncate font-semibold">{thread.title}</span>
                  {thread.hasPendingApprovals && <Badge variant="secondary">Needs approval</Badge>}
                  <time className="text-xs text-muted-foreground" dateTime={thread.updatedAt}>
                    {new Date(thread.updatedAt).toLocaleDateString(undefined, {
                      month: "short",
                      day: "numeric",
                    })}
                  </time>
                  <ChevronRight size={16} />
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {brief && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open) setBrief(null);
          }}
        >
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>Edit brief</DialogTitle>
            </DialogHeader>
            <DialogPanel>
              <label className="flex flex-col gap-1 text-sm">
                Task
                <Input
                  value={brief.task}
                  onChange={(event) => setBrief({ ...brief, task: event.target.value })}
                />
              </label>
              {(
                [
                  ["source", "Source page or material"],
                  ["audience", "Audience"],
                  ["outcome", "Desired outcome"],
                ] as const
              ).map(([field, label]) => (
                <label key={field} className="mt-3 flex flex-col gap-1 text-sm">
                  {label}
                  <Textarea
                    rows={2}
                    value={brief[field]}
                    onChange={(event) => setBrief({ ...brief, [field]: event.target.value })}
                  />
                </label>
              ))}
            </DialogPanel>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setBrief(null)}>
                Cancel
              </Button>
              <Button
                disabled={!brief.task.trim()}
                onClick={() => {
                  onStarter(
                    [
                      brief.task.trim(),
                      brief.source.trim() && `Source: ${brief.source.trim()}`,
                      brief.audience.trim() && `Audience: ${brief.audience.trim()}`,
                      brief.outcome.trim() && `Desired outcome: ${brief.outcome.trim()}`,
                    ]
                      .filter(Boolean)
                      .join("\n\n"),
                  );
                  setBrief(null);
                }}
              >
                Use brief in chat
              </Button>
            </DialogFooter>
          </DialogPopup>
        </Dialog>
      )}
    </div>
  );
}

/** Shown in a thread that works on an issue, so the way back and the way out are one click. */
export function MarketingIssueStrip({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const snapshot = useIssues(threadRef?.environmentId);
  const actions = useIssueActions(threadRef?.environmentId ?? null);
  const navigate = useNavigate();
  const issue = snapshot.issues.find((row) => row.threadId === threadRef?.threadId);
  const links = useDomainLinks(threadRef?.environmentId, issue ? [issue.projectId] : []);
  if (!issue || !threadRef || (!isLocalIssue(issue) && links.get(issue.projectId) !== "linked"))
    return null;
  const stage = issueStage(issue, actions.threads.get(issue.threadId!));
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-3 text-sm [--control-radius:9999px]">
      <ListChecks className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        Issue: <span className="font-medium">{issue.title}</span>
      </span>
      <Badge variant="outline">{stageLabel[stage]}</Badge>
      {issue.status === "open" ? (
        <>
          <Button size="xs" variant="outline" onClick={() => void actions.setStatus(issue, "done")}>
            Mark as done
          </Button>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => void actions.setStatus(issue, "dismissed")}
          >
            Dismiss
          </Button>
        </>
      ) : (
        <Button size="xs" variant="ghost" onClick={() => void actions.setStatus(issue, "open")}>
          Reopen
        </Button>
      )}
      <Button
        size="xs"
        variant="ghost"
        onClick={() =>
          void navigate({
            to: "/issues",
            search: {
              environment: threadRef.environmentId,
              site: issue.projectId,
              issue: issue.id,
            },
          })
        }
      >
        All issues
      </Button>
    </div>
  );
}
