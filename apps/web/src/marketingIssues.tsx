import { DomainLogo, DomainName } from "~/amicited/DomainLogo";
import {
  compareIssues,
  fixAllIssuesPrompt,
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
import { IssueIllustration, marketingNavigate } from "@amicited/ui-marketing";
import {
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Circle,
  CircleCheck,
  Clock,
  Ellipsis,
  Globe,
  Kanban,
  List,
  ListChecks,
  Loader,
  Plug,
  Sparkles,
  X,
} from "lucide-react";
import { useRef, useState, type ReactNode } from "react";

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
  DialogTrigger,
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
import { Sheet, SheetPopup, SheetTitle } from "./components/ui/sheet";
import { SidebarMenuButton } from "./components/ui/sidebar";
import { Spinner } from "./components/ui/spinner";
import { Switch } from "./components/ui/switch";
import { Textarea } from "./components/ui/textarea";
import { toastManager } from "./components/ui/toast";
import { Toggle, ToggleGroup } from "./components/ui/toggle-group";
import { connectionAtomRuntime } from "./connection/runtime";
import { isElectron } from "./env";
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
import {
  readFixAllThread,
  setActiveDomain,
  setFixAllThread,
  useActiveDomain,
} from "./marketingDomainStore";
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

function visibleIssue(issue: Issue, links: ReturnType<typeof useDomainLinks>) {
  return isLocalIssue(issue) ? links.has(issue.projectId) : links.get(issue.projectId) === "linked";
}

function findingPrompt(issue: Issue) {
  return issuePrompt({
    kind: issue.kind,
    title: sanitizeLinkedPrompt(issue.title).text,
    report: sanitizeLinkedPrompt(issue.report).text,
    body: sanitizeLinkedPrompt(issue.body).text,
  });
}

/** Signing in to an AI app is fixed locally; every other connect issue is a report set up in AmICited. */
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
  const [starting, setStarting] = useState(false);
  const setStatus = async (issue: Issue, status: Issue["status"]) => {
    if (!environmentId) return;
    const result = await update({ environmentId, input: { id: issue.id, status } });
    if (result._tag !== "Success")
      toastManager.add({ type: "error", title: "Could not update this issue. Please try again." });
    return result._tag === "Success";
  };
  const openLinkedChat = async (issue: Issue) => {
    if (!environmentId) return;
    if (issue.threadId && threads.has(issue.threadId)) {
      await navigate(openThreadRoute(environmentId, issue.threadId));
      return;
    }
    const existingDraftId = draftFor(issue);
    if (existingDraftId) {
      await navigate({ to: "/draft/$draftId", params: { draftId: existingDraftId } });
    }
  };
  const connect = async (issue: Issue) => {
    if (isCloudConnect(issue)) {
      const domain = domainByProject(domains, issue.projectId);
      await createLocalApi()
        .shell.openExternal(cloudPageUrl("data-sources", domain))
        .catch(() =>
          toastManager.add({ type: "error", title: "Could not open AmICited in your browser." }),
        );
    } else {
      await navigate({
        to: "/marketing-settings",
        search: { connect: issue.fingerprint.slice("tracking:connection:".length) },
      });
    }
  };
  const startFix = async (issue: Issue, instructions = "") => {
    if (!environmentId || starting) return;
    const ready = hasReadyMarketingAssistant(providers.get(environmentId) ?? []);
    setStarting(true);
    const draft = await newThread(scopeProjectRef(environmentId, ProjectId.make(issue.projectId)), {
      prompt: withInstructions(findingPrompt(issue), instructions),
      sendImmediately: ready && !instructions,
    })
      .catch(() => null)
      .finally(() => setStarting(false));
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
    if (!ready) toastManager.add({ type: "info", title: "Choose an assistant to start this fix." });
  };
  const startFixAll = async (
    domain: { projectId: string; hostname: string; siteFiles?: string | null | undefined },
    issues: readonly Issue[],
  ) => {
    if (!environmentId || starting) return;
    const ready = hasReadyMarketingAssistant(providers.get(environmentId) ?? []);
    setStarting(true);
    const draft = await newThread(
      scopeProjectRef(environmentId, ProjectId.make(domain.projectId)),
      {
        prompt: fixAllIssuesPrompt({
          hostname: domain.hostname,
          issueIds: issues.map((issue) => issue.id),
          siteFiles: Boolean(domain.siteFiles),
        }),
        sendImmediately: ready,
        // It only coordinates; each fix gets its own worktree.
        envMode: "local",
      },
    )
      .catch(() => null)
      .finally(() => setStarting(false));
    if (!draft) {
      toastManager.add({ type: "error", title: "Could not open a thread for these issues." });
      return;
    }
    setFixAllThread(environmentId, domain.projectId, draft.threadId);
    if (!ready)
      toastManager.add({ type: "info", title: "Choose an assistant to start these fixes." });
  };
  const fixingAll = (projectId: string) => {
    const id = environmentId && readFixAllThread(environmentId, projectId);
    const thread = id ? threads.get(id) : undefined;
    return (
      thread !== undefined &&
      (isThreadWorking(thread) || thread.hasPendingApprovals || thread.hasPendingUserInput)
    );
  };
  const hasChat = (issue: Issue) =>
    Boolean(issue.threadId && (threads.has(issue.threadId) || draftFor(issue)));
  const canFix = (issue: Issue, stage: IssueStage) =>
    issue.kind === "fix" &&
    (stage === "review" || stage === "failed" || (stage === "todo" && !hasChat(issue)));
  const primary = (issue: Issue, stage: IssueStage) => {
    if (issue.status !== "open") return null;
    if (stage !== "review" && canFix(issue, stage))
      return { label: "Fix it", run: () => startFix(issue), disabled: starting };
    if (issue.kind === "connect" && (!isCloudConnect(issue) || !hasChat(issue))) {
      return {
        label: isCloudConnect(issue) ? "Domain settings" : "Connect",
        run: () => connect(issue),
        disabled: false,
      };
    }
    return {
      label: stage === "approval" ? "Review approval" : "Open chat",
      run: () => openLinkedChat(issue),
      disabled: false,
    };
  };
  return {
    primary,
    canFix,
    startFix,
    startFixAll,
    fixingAll,
    starting,
    openLinkedChat,
    setStatus,
    threads,
    domains,
  };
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

function IssueMeta({ issue, hostname }: { issue: Issue; hostname?: string | undefined }) {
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
    void actions.startFix(issue, instructions);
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
            Open draft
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
  actions,
  onClose,
}: StagedIssue & {
  actions: ReturnType<typeof useIssueActions>;
  onClose: () => void;
}) {
  const day = (value: string) =>
    new Date(value).toLocaleDateString(undefined, { dateStyle: "medium" });
  const thread = issue.threadId ? actions.threads.get(issue.threadId) : undefined;
  const primary = actions.primary(issue, stage);
  const changeStatus = async (status: Issue["status"]) => {
    if (await actions.setStatus(issue, status)) onClose();
  };
  return (
    <>
      <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto overscroll-contain p-6 wrap-anywhere">
        <div className="flex flex-col gap-3">
          <div className="flex items-start gap-3">
            <IssueIllustration
              title={issue.title}
              report={issue.report}
              connect={issue.kind === "connect"}
            />
            <SheetTitle>{issue.title}</SheetTitle>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
            {priorityBadge(issue)}
            <span>{stageLabel[stage]}</span>
            {issue.effort && <span>· {effortLabel[issue.effort]}</span>}
          </div>
        </div>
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
        ) : stage === "done" ? (
          <p className="text-xs text-muted-foreground">{issueProgress(issue, stage)}</p>
        ) : null}

        {thread && stage !== "review" && actions.canFix(issue, stage) ? (
          <div>
            <Button variant="outline" size="sm" onClick={() => void actions.openLinkedChat(issue)}>
              Open previous chat
            </Button>
          </div>
        ) : null}
        <div className="flex flex-col gap-1 border-t pt-4 text-xs text-muted-foreground">
          {issue.report && <span>{issue.report}</span>}
          <span>
            First seen {day(issue.firstSeenAt)} · Last seen {day(issue.lastSeenAt)}
          </span>
        </div>
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t px-5 py-4">
        {primary ? (
          <>
            <div className="mr-auto">
              <Menu>
                <MenuTrigger
                  render={<Button size="icon" variant="ghost-muted" aria-label="Issue actions" />}
                >
                  <Ellipsis />
                </MenuTrigger>
                <MenuPopup align="start">
                  <MenuItem onClick={() => void changeStatus("done")}>Mark as done</MenuItem>
                  <MenuItem onClick={() => void changeStatus("dismissed")}>Dismiss</MenuItem>
                </MenuPopup>
              </Menu>
            </div>
            {actions.canFix(issue, stage) && (
              <FixWithInstructions issue={issue} actions={actions} />
            )}
            <Button disabled={primary.disabled} onClick={() => void primary.run()}>
              {primary.label}
            </Button>
          </>
        ) : (
          <Button variant="outline" onClick={() => void changeStatus("open")}>
            {issue.status === "done" ? "Reopen" : "Restore"}
          </Button>
        )}
      </footer>
    </>
  );
}

/** One chat fixes one website, so with several websites in view the user picks one. */
function FixAllButton({
  fixable,
  actions,
}: {
  fixable: readonly {
    domain: ReturnType<typeof useDomains>["rows"][number];
    issues: readonly Issue[];
  }[];
  actions: ReturnType<typeof useIssueActions>;
}) {
  const [only] = fixable;
  if (!only) return null;
  if (fixable.length === 1)
    return (
      <Button
        size="sm"
        disabled={actions.starting}
        onClick={() => void actions.startFixAll(only.domain, only.issues)}
      >
        <Sparkles />
        Fix all {only.issues.length}
      </Button>
    );
  return (
    <Menu>
      <MenuTrigger render={<Button size="sm" disabled={actions.starting} />}>
        <Sparkles />
        Fix all
        <ChevronDown />
      </MenuTrigger>
      <MenuPopup align="end">
        {fixable.map(({ domain, issues }) => (
          <MenuItem key={domain.projectId} onClick={() => void actions.startFixAll(domain, issues)}>
            <DomainOption hostname={domain.hostname} />
            <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
              {issues.length}
            </span>
          </MenuItem>
        ))}
      </MenuPopup>
    </Menu>
  );
}

function DomainOption({ hostname }: { hostname?: string | undefined }) {
  return (
    <span className="inline-flex min-w-0 items-center gap-2 align-middle">
      {hostname ? (
        <DomainLogo
          key={hostname}
          hostname={hostname}
          className="size-4 shrink-0 rounded-sm object-contain"
          fallback={<Globe className="size-4 shrink-0" />}
        />
      ) : (
        <Globe />
      )}
      <span className="truncate">{hostname ?? "All domains"}</span>
    </span>
  );
}

function IssueRow({
  issue,
  stage,
  hostname,
  selected,
  onSelect,
  actions,
}: StagedIssue & {
  hostname?: string | undefined;
  selected: boolean;
  onSelect: () => void;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const primary = actions.primary(issue, stage);
  return (
    <li className="border-b last:border-b-0">
      <div className="flex items-center gap-3 py-1.5">
        <button
          type="button"
          className="flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
          aria-haspopup="dialog"
          aria-expanded={selected}
          onClick={onSelect}
        >
          <IssueIllustration
            title={issue.title}
            report={issue.report}
            connect={issue.kind === "connect"}
          />
          <span className="min-w-0 flex-1 lg:flex lg:items-center lg:gap-4">
            <span className="block min-w-0 flex-1 truncate text-sm font-medium">{issue.title}</span>
            {hostname && (
              <span className="block truncate text-xs text-muted-foreground lg:w-40">
                <DomainName hostname={hostname} />
              </span>
            )}
          </span>
          {issue.kind === "fix" && <PriorityBars priority={issue.priority} />}
          <ChevronRight aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
        {primary ? (
          <Button
            size="sm"
            variant={selected || stage === "review" ? "default" : "outline"}
            disabled={primary.disabled}
            onClick={() => void primary.run()}
          >
            {primary.label}
          </Button>
        ) : (
          <Button size="sm" variant="ghost" onClick={() => void actions.setStatus(issue, "open")}>
            {issue.status === "done" ? "Reopen" : "Restore"}
          </Button>
        )}
      </div>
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
    <section data-spotlight="audit" className="rounded-lg border bg-card p-4">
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

function auditUnfinished(audit: IssueAudit, thread: EnvironmentThreadShell | undefined) {
  const status = thread?.latestRun?.status;
  return (
    audit.lastRunStatus === "failed" ||
    status === "interrupted" ||
    status === "cancelled" ||
    status === "failed"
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
  const unfinished = auditUnfinished(audit, thread);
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
  // A link names its website until the user picks another one.
  const [followLink, setFollowLink] = useState(true);
  const activeDomain = useActiveDomain(environmentId);
  const pageRef = useRef<HTMLDivElement>(null);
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
  const hostnames = new Map(domains.rows.map((row) => [row.projectId, row.hostname]));
  const linkedDomain = followLink
    ? (site ?? snapshot.issues.find((issue) => issue.id === issueId)?.projectId)
    : undefined;
  const selectedDomain = linkedDomain ?? activeDomain;
  const domainFilter = selectedDomain && hostnames.has(selectedDomain) ? selectedDomain : null;
  const shown = domains.rows.filter(
    (row) => domainFilter === null || row.projectId === domainFilter,
  );
  const currentHost = shown.length === 1 ? shown[0]?.hostname : undefined;
  const auditFor = new Map(snapshot.audits.map((audit) => [audit.projectId, audit]));
  const linked = shown.filter((domain) => links.get(domain.projectId) === "linked");
  const issues = snapshot.issues.filter((issue) => visibleIssue(issue, links));
  const openCounts = new Map<string, number>();
  let totalOpen = 0;
  for (const issue of issues) {
    if (issue.status !== "open") continue;
    totalOpen++;
    openCounts.set(issue.projectId, (openCounts.get(issue.projectId) ?? 0) + 1);
  }
  const staged: ReadonlyArray<StagedIssue> = issues
    .filter((issue) => domainFilter === null || issue.projectId === domainFilter)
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
  const drawerItems =
    selectedId === null
      ? []
      : view === "list"
        ? sections.flatMap((section) => section.rows)
        : staged;
  const index = drawerItems.findIndex(({ issue }) => issue.id === selectedId);
  const selected = drawerItems[index];
  const fixable = shown.flatMap((domain) => {
    if (actions.fixingAll(domain.projectId)) return [];
    const issues = staged
      .filter(
        ({ issue, stage }) =>
          issue.projectId === domain.projectId &&
          stage !== "review" &&
          actions.canFix(issue, stage),
      )
      .map(({ issue }) => issue);
    return issues.length > 0 ? [{ domain, issues }] : [];
  });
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
  const row = ({ issue, stage }: StagedIssue) => (
    <IssueRow
      key={issue.id}
      issue={issue}
      stage={stage}
      hostname={hostOf(issue)}
      selected={selectedId === issue.id}
      onSelect={() => setSelectedId(issue.id)}
      actions={actions}
    />
  );
  const list = (
    <div className="flex min-w-0 flex-col gap-4">
      {sections.map(({ stage, rows }) => (
        <section key={stage} aria-label={stageLabel[stage]} className="flex flex-col gap-1.5">
          <h2
            className={cn(
              "px-0.5 text-xs font-semibold text-muted-foreground",
              sections.length === 1 && stage === "todo" && "sr-only",
            )}
          >
            {stageLabel[stage]} <span className="font-normal">{rows.length}</span>
          </h2>
          <ol className="min-w-0">{rows.map(row)}</ol>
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
  const auditControls = (
    <div className="flex flex-col gap-3">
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
    </div>
  );
  const hasAudits = audited.length > 0 || needsSetup.length > 0;
  const unfinished = audited.some(
    ({ audit, running }) =>
      !running &&
      auditUnfinished(audit, audit.threadId ? actions.threads.get(audit.threadId) : undefined),
  );
  return (
    <div
      data-am-issues=""
      ref={pageRef}
      className={cn(
        "mx-auto flex w-full min-w-0 scroll-mt-24 flex-col gap-3",
        view === "board" ? "max-w-screen-2xl" : "max-w-5xl",
      )}
    >
      <NewDomainDialog open={newDomainOpen} onOpenChange={setNewDomainOpen} />
      <div
        data-spotlight="issues-page"
        className="sticky top-0 z-10 flex flex-wrap items-center gap-2 border-b bg-background py-2"
      >
        <Menu>
          <MenuTrigger render={<Button variant="outline" />}>
            <span className="flex max-w-[42vw]">
              <DomainOption hostname={currentHost} />
            </span>
            <span className="border-l pl-2 text-xs text-info-foreground">Switch domain</span>
            <ChevronDown />
          </MenuTrigger>
          <MenuPopup align="start">
            <MenuRadioGroup
              value={currentHost ? shown[0]?.projectId : ""}
              onValueChange={(value) => {
                setFollowLink(false);
                setActiveDomain(environmentId, value === "" ? null : String(value));
                setSelectedId(null);
                setFilter("open");
                setDoneOpen(false);
                pageRef.current?.scrollIntoView({ block: "start" });
              }}
            >
              {domains.rows.length > 1 && (
                <MenuRadioItem value="" closeOnClick>
                  <span className="flex min-w-52 items-center gap-2">
                    <DomainOption />
                    <span className="ml-auto pl-4 text-xs text-muted-foreground tabular-nums">
                      {totalOpen}
                    </span>
                  </span>
                </MenuRadioItem>
              )}
              {domains.rows.map((domain) => (
                <MenuRadioItem key={domain.projectId} value={domain.projectId} closeOnClick>
                  <span className="flex items-center justify-between gap-4">
                    <span className="flex max-w-[52vw]">
                      <DomainOption hostname={domain.hostname} />
                    </span>
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {openCounts.get(domain.projectId) ?? 0}
                    </span>
                  </span>
                </MenuRadioItem>
              ))}
            </MenuRadioGroup>
            <MenuItem onClick={() => setNewDomainOpen(true)}>New domain</MenuItem>
          </MenuPopup>
        </Menu>

        <span className="flex-1" />
        {hasAudits && staged.length > 0 && (
          <Dialog>
            <DialogTrigger render={<Button data-spotlight="audit" size="sm" variant="outline" />}>
              {anyRunning ? <Spinner size="xs" /> : <Clock />}
              {anyRunning ? "Audit running" : "Audits"}
              {unfinished && (
                <span className="size-2 rounded-full bg-warning" aria-label="Audit incomplete" />
              )}
            </DialogTrigger>
            <DialogPopup>
              <DialogHeader>
                <DialogTitle>Website audits</DialogTitle>
              </DialogHeader>
              <DialogPanel>{auditControls}</DialogPanel>
            </DialogPopup>
          </Dialog>
        )}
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
        <FixAllButton fixable={fixable} actions={actions} />
      </div>

      {view === "list" && staged.length > 0 && (
        <div className="flex flex-wrap gap-1" role="group" aria-label="Issue status">
          {(["open", "working", "done", "dismissed"] as const).map((key) => (
            <Button
              key={key}
              size="sm"
              aria-pressed={current === key}
              variant={current === key ? "secondary" : "ghost-muted"}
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

      {staged.length === 0 && hasAudits && auditControls}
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
                        onSelect={() => setSelectedId(issue.id)}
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
      ) : (
        list
      )}
      <Sheet
        open={!!selected}
        onOpenChange={(open) => {
          if (!open) setSelectedId(null);
        }}
      >
        <SheetPopup side="right" className="w-full max-w-xl wco:mt-(--workspace-topbar-height)">
          {selected && (
            <>
              <div className="flex h-12 shrink-0 items-center gap-2 border-b pr-12 pl-6 text-sm">
                <span className="mr-auto flex min-w-0 font-medium">
                  <DomainOption hostname={hostnames.get(selected.issue.projectId)} />
                </span>
                {view === "list" && drawerItems.length > 1 && (
                  <div className="flex items-center gap-1">
                    <span className="mr-1 text-xs text-muted-foreground tabular-nums">
                      {index + 1} / {drawerItems.length}
                    </span>
                    <Button
                      size="icon-sm"
                      variant="ghost-muted"
                      aria-label="Previous issue"
                      disabled={index === 0}
                      onClick={() => setSelectedId(drawerItems[index - 1]!.issue.id)}
                    >
                      <ChevronLeft />
                    </Button>
                    <Button
                      size="icon-sm"
                      variant="ghost-muted"
                      aria-label="Next issue"
                      disabled={index === drawerItems.length - 1}
                      onClick={() => setSelectedId(drawerItems[index + 1]!.issue.id)}
                    >
                      <ChevronRight />
                    </Button>
                  </div>
                )}
              </div>
              <IssueDetail
                key={selected.issue.id}
                {...selected}
                actions={actions}
                onClose={() => setSelectedId((id) => (id === selected.issue.id ? null : id))}
              />
            </>
          )}
        </SheetPopup>
      </Sheet>
    </div>
  );
}

function BoardCard({
  onSelect,
  issue,
  stage,
  hostname,
  actions,
}: StagedIssue & {
  hostname?: string | undefined;
  onSelect: () => void;
  actions: ReturnType<typeof useIssueActions>;
}) {
  const primary = actions.primary(issue, stage);
  return (
    <li
      className={cn(
        "flex flex-col gap-2.5 rounded-xl border p-3.5",
        stage === "done" ? "text-muted-foreground" : "bg-card",
      )}
    >
      <button
        type="button"
        className="flex min-w-0 flex-col gap-2.5 rounded-sm text-left hover:text-primary focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        aria-haspopup="dialog"
        onClick={onSelect}
      >
        <span className="text-sm font-medium wrap-anywhere">{issue.title}</span>
        <IssueMeta issue={issue} hostname={hostname} />
      </button>
      <div className="flex flex-wrap items-center gap-1.5">
        <span className="text-xs text-muted-foreground first-letter:uppercase">
          {issueProgress(issue, stage)}
        </span>
        <div className="ml-auto flex items-center gap-1.5">
          {stage === "review" || stage === "failed" ? (
            <Menu>
              <MenuTrigger
                render={<Button size="icon-xs" variant="ghost-muted" aria-label="Issue actions" />}
              >
                <Ellipsis />
              </MenuTrigger>
              <MenuPopup align="end">
                {stage === "failed" ? (
                  <MenuItem onClick={() => void actions.openLinkedChat(issue)}>
                    Open previous chat
                  </MenuItem>
                ) : null}
                <MenuItem onClick={() => void actions.setStatus(issue, "done")}>
                  Mark as done
                </MenuItem>
              </MenuPopup>
            </Menu>
          ) : null}
          {primary ? (
            <Button size="xs" disabled={primary.disabled} onClick={() => void primary.run()}>
              {primary.label}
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
    (issue) => issue.status === "open" && visibleIssue(issue, links),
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

/** Shown in a thread that works on an issue, so the way back and the way out are one click. */
export function MarketingIssueStrip({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const snapshot = useIssues(threadRef?.environmentId);
  const actions = useIssueActions(threadRef?.environmentId ?? null);
  const navigate = useNavigate();
  const linked = snapshot.issues.filter((row) => row.threadId === threadRef?.threadId);
  const open = linked.filter((row) => row.status === "open");
  const issue = open[0] ?? linked[0];
  const links = useDomainLinks(threadRef?.environmentId, issue ? [issue.projectId] : []);
  if (!issue || !threadRef || (!isLocalIssue(issue) && links.get(issue.projectId) !== "linked"))
    return null;
  const stage = issueStage(issue, actions.threads.get(issue.threadId!));
  const setAll = async (issues: readonly Issue[], status: Issue["status"]) => {
    for (const row of issues) if (!(await actions.setStatus(row, status))) return;
  };
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-2xl border bg-card px-4 py-3 text-sm [--control-radius:9999px]">
      <ListChecks className="size-3.5 text-muted-foreground" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">
        Issue: <span className="font-medium">{issue.title}</span>
        {linked.length > 1 && ` and ${linked.length - 1} more`}
      </span>
      <Badge variant="outline">{stageLabel[stage]}</Badge>
      {issue.status === "open" ? (
        <>
          <Button size="xs" variant="outline" onClick={() => void setAll(open, "done")}>
            {open.length > 1 ? "Mark all as done" : "Mark as done"}
          </Button>
          <Button size="xs" variant="ghost" onClick={() => void setAll(open, "dismissed")}>
            {open.length > 1 ? "Dismiss all" : "Dismiss"}
          </Button>
        </>
      ) : (
        <Button size="xs" variant="ghost" onClick={() => void setAll(linked, "open")}>
          {linked.length > 1 ? "Reopen all" : "Reopen"}
        </Button>
      )}
      <Button
        size="xs"
        variant="ghost"
        onClick={() => {
          setActiveDomain(threadRef.environmentId, issue.projectId);
          void navigate({
            to: "/issues",
            search: {
              environment: threadRef.environmentId,
              site: issue.projectId,
              ...(linked.length === 1 ? { issue: issue.id } : {}),
            },
          });
        }}
      >
        All issues
      </Button>
    </div>
  );
}
