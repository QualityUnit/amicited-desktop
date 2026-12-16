import { DomainName } from "~/amicited/DomainLogo";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import type { Domain } from "@amicited/cloud-client/domains";
import { agentLookFromId, defaultAgentColor, defaultAgentFace } from "@amicited/cloud-client/setup";
import { useAtomValue } from "@effect/atom-react";
import { Link, useNavigate } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
  squashAtomCommandFailure,
} from "@t3tools/client-runtime/state/runtime";
import type {
  AgentDraft,
  AgentRun,
  AgentsSnapshot,
  AgentSaveInput,
  EnvironmentId,
  MarketingAgent,
  ProjectId,
  ScheduledTaskId,
  ScopedThreadRef,
  ThreadId,
} from "@t3tools/contracts";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { ArrowLeft, ArrowUpRight, Bot, Ellipsis, Pause, Play, Plus } from "lucide-react";
import { useState } from "react";

import { WorkLogRow } from "../components/chat/WorkLog";
import { SettingsGroup } from "../components/settings/SettingsGroup";
import { SettingsRow } from "../components/settings/settingsLayout";
import {
  AlertDialog,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogPopup,
  AlertDialogTitle,
} from "../components/ui/alert-dialog";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { toastManager } from "../components/ui/toast";
import { connectionAtomRuntime } from "../connection/runtime";
import { useNowMinute } from "../hooks/useNowMinute";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { cn } from "../lib/utils";
import { readDefaultDomain } from "../marketingDomainStore";
import { NewDomainDialog, useDomains } from "../marketingDomains";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { AgentAvatar, agentAvatarState } from "./AgentAvatar";
import { AgentDialog, AgentTemplateChoices, type AgentTemplate } from "./AgentDialog";
import { agentDayStrip, formatRunTime, runStatus, runTime, scheduleSummary } from "./agentSchedule";

const rosterStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.agents.subscribe",
  label: "agents:subscribe",
  idleTtlMs: 0,
});
const draftStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.agents.subscribeDraft",
  label: "agents:subscribe-draft",
  idleTtlMs: 0,
});
const saveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.agents.save",
  label: "agents:save",
});
const enabledCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.agents.setEnabled",
  label: "agents:set-enabled",
});
const runCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.agents.runNow",
  label: "agents:run-now",
});
const deleteCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.agents.delete",
  label: "agents:delete",
});
const emptyRoster = Atom.make(AsyncResult.initial<AgentsSnapshot>());
const emptyDraft = Atom.make(AsyncResult.initial<AgentDraft | null>());
const denied = Atom.make(false);
const quietCommand = { reportFailure: false };
const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

function useDraft(environmentId: EnvironmentId | null, threadId: ThreadId | undefined) {
  return useAtomValue(
    environmentId && threadId ? draftStream({ environmentId, input: { threadId } }) : emptyDraft,
  );
}

const badgeVariant = {
  running: "info",
  done: "success",
  failed: "error",
  missed: "warning",
} as const;
const cellColor = {
  running: "bg-info",
  done: "bg-success",
  failed: "bg-destructive",
  missed: "bg-warning",
  none: "bg-muted",
} as const;

const chatRoute = (environmentId: EnvironmentId, threadId: ThreadId) => ({
  to: "/$environmentId/$threadId" as const,
  params: { environmentId, threadId },
});

function ChatLink({ run, environmentId }: { run: AgentRun; environmentId: EnvironmentId }) {
  if (!run.threadId) return null;
  return (
    <Link
      {...chatRoute(environmentId, run.threadId)}
      className="inline-flex min-w-0 max-w-full items-center gap-1 text-xs text-foreground underline-offset-4 hover:underline"
    >
      <span className="truncate">{run.chatTitle ?? "Open chat"}</span>
      <ArrowUpRight className="size-3 shrink-0" />
    </Link>
  );
}

function RunStrip({
  runs,
  environmentId,
  now,
}: {
  runs: readonly AgentRun[];
  environmentId: EnvironmentId;
  now: Date;
}) {
  return (
    <div
      className="grid w-fit grid-cols-[repeat(14,0.625rem)] gap-0.5"
      role="group"
      aria-label="Last 14 days"
    >
      {agentDayStrip(runs, now).map(({ date, run }) => {
        const label = `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} · ${run ? runStatus[run.status] : "No run"}`;
        const className = cn("h-5 rounded-xs", cellColor[run?.status ?? "none"]);
        const cell = run?.threadId ? (
          <Link
            {...chatRoute(environmentId, run.threadId)}
            aria-label={`Open chat · ${label}`}
            className={cn(
              className,
              "hover:opacity-75 focus-visible:outline focus-visible:outline-ring",
            )}
          />
        ) : (
          <span aria-label={label} role="img" className={className} />
        );
        return run ? (
          <Tooltip key={date.getTime()}>
            <TooltipTrigger render={cell} />
            <TooltipPopup>{label}</TooltipPopup>
          </Tooltip>
        ) : (
          <span key={date.getTime()} aria-label={label} role="img" className={className} />
        );
      })}
    </div>
  );
}

interface RosterActions {
  canSave: boolean;
  canRun: boolean;
  canToggle: boolean;
  canDelete: boolean;
  busy: boolean;
  onRun: (agent: MarketingAgent) => void;
  onToggle: (agent: MarketingAgent) => void;
  onEdit: (agent: MarketingAgent) => void;
  onDelete: (agent: MarketingAgent) => void;
}

function AgentMenu({
  agent,
  actions,
  detail,
}: {
  agent: MarketingAgent;
  actions: RosterActions;
  detail?: boolean;
}) {
  return (
    <Menu>
      <MenuTrigger
        render={
          <Button
            size="icon-sm"
            variant="ghost"
            aria-label={`Actions for ${agent.name}`}
            disabled={actions.busy}
          />
        }
      >
        <Ellipsis />
      </MenuTrigger>
      <MenuPopup align="end">
        {!detail && (
          <>
            <MenuItem
              disabled={!actions.canRun || agent.schedule.type === "webhook"}
              onClick={() => actions.onRun(agent)}
            >
              Run now
            </MenuItem>
            <MenuItem disabled={!actions.canToggle} onClick={() => actions.onToggle(agent)}>
              {agent.enabled ? "Pause" : "Resume"}
            </MenuItem>
          </>
        )}
        <MenuItem disabled={!actions.canSave} onClick={() => actions.onEdit(agent)}>
          Edit
        </MenuItem>
        <MenuItem
          variant="destructive"
          disabled={!actions.canDelete}
          onClick={() => actions.onDelete(agent)}
        >
          Delete
        </MenuItem>
      </MenuPopup>
    </Menu>
  );
}

function NextRun({ agent }: { agent: MarketingAgent }) {
  return (
    <span className="text-sm tabular-nums">
      {!agent.enabled
        ? "Paused"
        : agent.nextRunAt
          ? formatRunTime(agent.nextRunAt)
          : agent.schedule.type === "webhook"
            ? "On request"
            : "None planned"}
    </span>
  );
}

const rosterGrid =
  "grid items-center gap-x-4 @min-[46rem]/agents:grid-cols-[minmax(11rem,1.4fr)_10.5rem_minmax(8rem,1.15fr)_minmax(7rem,0.85fr)_2rem]";

function AgentRoster({
  agents,
  domains,
  environmentId,
  actions,
  onNew,
}: {
  agents: readonly MarketingAgent[];
  domains: readonly Domain[];
  environmentId: EnvironmentId;
  actions: RosterActions;
  onNew: (template?: AgentTemplate) => void;
}) {
  const now = new Date(`${useNowMinute()}Z`);
  const navigate = useNavigate();
  const enabled = agents.filter((agent) => agent.enabled).length;
  const groups = domains.flatMap((domain) => {
    const rows = agents.filter((agent) => domainByProject(domains, agent.projectId) === domain);
    return rows.length ? [{ domain, rows }] : [];
  });
  return (
    <div className="@container/agents mx-auto w-full max-w-6xl space-y-6">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Agents</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {agents.length
              ? `${enabled} on · ${agents.length - enabled} paused`
              : "0 agents · Choose a template or describe your own."}
          </p>
        </div>
        <Button disabled={!actions.canSave} onClick={() => onNew()}>
          <Plus /> New agent
        </Button>
      </header>
      {agents.length === 0 && actions.canSave && (
        <SettingsGroup>
          <AgentTemplateChoices onChoose={onNew} />
        </SettingsGroup>
      )}
      {groups.map(({ domain, rows }) => (
        <section key={domain.projectId} className="space-y-2">
          {domains.length > 1 && (
            <h2 className="text-sm font-semibold">
              <DomainName hostname={domain.hostname} />
            </h2>
          )}
          <SettingsGroup>
            <div
              className={cn(
                rosterGrid,
                "hidden px-4 py-2.5 text-xs text-muted-foreground @min-[46rem]/agents:grid",
              )}
            >
              <span>Agent</span>
              <span>Last 14 days</span>
              <span>Latest result</span>
              <span>Next run</span>
              <span />
            </div>
            {rows.map((agent) => {
              const latest = agent.runs[0];
              const at = latest ? runTime(latest) : null;
              return (
                <div
                  key={agent.id}
                  className={cn(
                    rosterGrid,
                    "cursor-pointer grid-cols-[1fr_auto] gap-y-2 px-4 py-3 transition-colors hover:bg-muted/40",
                  )}
                  onClick={(event) => {
                    // The name link keeps keyboard access; the row is a larger pointer target.
                    if ((event.target as Element).closest("a, button, [role=menuitem]")) return;
                    void navigate({ to: "/agents/$agentId", params: { agentId: agent.id } });
                  }}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <AgentAvatar agent={agent} size={28} state={agentAvatarState(agent)} />
                    <div className={cn("min-w-0", !agent.enabled && "opacity-65")}>
                      <Link
                        to="/agents/$agentId"
                        params={{ agentId: agent.id }}
                        className="block truncate font-medium underline-offset-4 hover:underline"
                      >
                        {agent.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {scheduleSummary(agent.schedule)}
                      </p>
                    </div>
                  </div>
                  <div
                    className={cn(
                      "col-start-1 @min-[46rem]/agents:col-start-auto",
                      !agent.enabled && "opacity-65",
                    )}
                  >
                    <RunStrip runs={agent.runs} environmentId={environmentId} now={now} />
                  </div>
                  <div
                    className={cn(
                      "col-start-1 min-w-0 @min-[46rem]/agents:col-start-auto",
                      !agent.enabled && "opacity-65",
                    )}
                  >
                    {latest ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge variant={badgeVariant[latest.status]}>
                            {runStatus[latest.status]}
                          </Badge>
                          {at && (
                            <span className="text-xs text-muted-foreground tabular-nums">
                              {formatRunTime(at)}
                            </span>
                          )}
                        </div>
                        <ChatLink run={latest} environmentId={environmentId} />
                      </>
                    ) : (
                      <span className="text-xs text-muted-foreground">No recorded runs</span>
                    )}
                  </div>
                  <div
                    className={cn(
                      "col-start-1 @min-[46rem]/agents:col-start-auto",
                      !agent.enabled && "opacity-65",
                    )}
                  >
                    <span className="mr-2 text-xs text-muted-foreground @min-[46rem]/agents:hidden">
                      Next run
                    </span>
                    <NextRun agent={agent} />
                  </div>
                  <div className="col-start-2 row-start-1 @min-[46rem]/agents:col-start-auto @min-[46rem]/agents:row-start-auto">
                    <AgentMenu agent={agent} actions={actions} />
                  </div>
                </div>
              );
            })}
          </SettingsGroup>
        </section>
      ))}
      {agents.length > 0 && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {Object.entries(runStatus).map(([status, label]) => (
            <span key={status} className="inline-flex items-center gap-1.5">
              <span
                className={cn("size-2 rounded-xs", cellColor[status as keyof typeof runStatus])}
                aria-hidden="true"
              />
              {label}
            </span>
          ))}
        </div>
      )}
    </div>
  );
}

function AgentDetail({
  agent,
  domain,
  environmentId,
  actions,
}: {
  agent: MarketingAgent;
  domain: Domain;
  environmentId: EnvironmentId;
  actions: RosterActions;
}) {
  return (
    <div className="mx-auto w-full max-w-5xl space-y-6">
      <header className="space-y-3">
        <Link
          to="/agents"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" /> Agents
        </Link>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex min-w-0 items-start gap-3">
            <AgentAvatar agent={agent} size={40} state={agentAvatarState(agent)} />
            <div className="min-w-0">
              <h1 className="text-xl font-semibold">{agent.name}</h1>
              {agent.description && (
                <p className="mt-1 text-sm text-muted-foreground">{agent.description}</p>
              )}
              <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
                <Badge variant={agent.enabled ? "success" : "secondary"}>
                  {agent.enabled ? "On" : "Paused"}
                </Badge>
                <span>
                  <DomainName hostname={domain.hostname} />
                </span>
                <span aria-hidden="true">·</span>
                <span>{scheduleSummary(agent.schedule)}</span>
              </div>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Button
              variant="outline"
              disabled={!actions.canRun || actions.busy || agent.schedule.type === "webhook"}
              onClick={() => actions.onRun(agent)}
            >
              <Play /> Run now
            </Button>
            <Button
              variant="outline"
              disabled={!actions.canToggle || actions.busy}
              onClick={() => actions.onToggle(agent)}
            >
              {agent.enabled ? (
                <>
                  <Pause /> Pause
                </>
              ) : (
                <>
                  <Play /> Resume
                </>
              )}
            </Button>
            <AgentMenu agent={agent} actions={actions} detail />
          </div>
        </div>
      </header>
      <section className="space-y-2">
        <h2 className="text-sm font-semibold">Run history</h2>
        <SettingsGroup>
          <SettingsRow title="Next planned run" control={<NextRun agent={agent} />} />
          {agent.runs.map((run) => {
            const at = runTime(run);
            return (
              <SettingsRow
                key={run.id}
                title={
                  <span className="flex flex-wrap items-center gap-2 tabular-nums">
                    {at ? formatRunTime(at) : "Time unavailable"}
                    <Badge variant={badgeVariant[run.status]}>{runStatus[run.status]}</Badge>
                  </span>
                }
                description={
                  run.error ??
                  (run.status === "missed"
                    ? "The scheduled time passed before the agent could run."
                    : undefined)
                }
                control={<ChatLink run={run} environmentId={environmentId} />}
              />
            );
          })}
          {agent.runs.length === 0 && <SettingsRow title="No recorded runs" />}
        </SettingsGroup>
      </section>
    </div>
  );
}

function failureMessage(
  result: { cause: Parameters<typeof squashAtomCommandFailure>[0]["cause"] },
  fallback: string,
) {
  const error = squashAtomCommandFailure(result);
  return error instanceof Error ? error.message : fallback;
}

type Setup = { editing?: MarketingAgent; template?: AgentTemplate };

export function AgentsPage({
  agentId,
  draftChat,
}: {
  agentId?: ScheduledTaskId;
  draftChat?: ThreadId;
}) {
  const environmentId = usePrimaryEnvironmentId();
  const { rows: domains, loaded } = useDomains(environmentId);
  const navigate = useNavigate();
  const newChat = useNewThreadHandler();
  const roster = useAtomValue(
    environmentId
      ? rosterStream({ environmentId, input: agentId ? { id: agentId } : { timeZone } })
      : emptyRoster,
  );
  const draftValue = useDraft(environmentId, draftChat);
  const loadedDraft = Option.getOrUndefined(AsyncResult.value(draftValue)) ?? undefined;
  const draft = loadedDraft?.agentId === undefined ? loadedDraft : undefined;
  const [setup, setSetup] = useState<Setup | null>(null);
  const [newDomain, setNewDomain] = useState(false);
  const [deleting, setDeleting] = useState<MarketingAgent | null>(null);
  const [busy, setBusy] = useState(false);

  const canSave = useAtomValue(environmentId ? saveCommand.permissionAtom(environmentId) : denied);
  const canRun = useAtomValue(environmentId ? runCommand.permissionAtom(environmentId) : denied);
  const canToggle = useAtomValue(
    environmentId ? enabledCommand.permissionAtom(environmentId) : denied,
  );
  const canDelete = useAtomValue(
    environmentId ? deleteCommand.permissionAtom(environmentId) : denied,
  );
  const save = useAtomCommand(saveCommand, quietCommand);
  const run = useAtomCommand(runCommand, quietCommand);
  const toggle = useAtomCommand(enabledCommand, quietCommand);
  const remove = useAtomCommand(deleteCommand, quietCommand);

  if (!environmentId || !loaded || AsyncResult.isInitial(roster))
    return (
      <p role="status" className="text-sm text-muted-foreground">
        Loading agents…
      </p>
    );
  if (AsyncResult.isFailure(roster))
    return (
      <p role="alert" className="text-sm text-destructive-foreground">
        Could not load your agents.
      </p>
    );

  const agents = roster.value.agents.filter((agent) => domainByProject(domains, agent.projectId));
  const agent = agentId ? agents.find((row) => row.id === agentId) : undefined;
  const domain = agent && domainByProject(domains, agent.projectId);
  const closeSetup = () => {
    setSetup(null);
    if (draftChat) void navigate({ to: "/agents", search: {}, replace: true });
  };
  const report = (message: string) => toastManager.add({ type: "error", title: message });
  const actions: RosterActions = {
    canSave,
    canRun,
    canToggle,
    canDelete,
    busy,
    onEdit: (editing) => setSetup({ editing }),
    onDelete: setDeleting,
    onRun: (target) => {
      setBusy(true);
      void run({ environmentId, input: { id: target.id } })
        .then(async (result) => {
          if (result._tag === "Failure")
            report(failureMessage(result, "Could not run this agent."));
          else if (result.value.threadId)
            await navigate(chatRoute(environmentId, result.value.threadId));
        })
        .finally(() => setBusy(false));
    },
    onToggle: (target) => {
      setBusy(true);
      void toggle({ environmentId, input: { id: target.id, enabled: !target.enabled } })
        .then((result) => {
          if (result._tag === "Failure")
            report(failureMessage(result, "Could not change this agent."));
        })
        .finally(() => setBusy(false));
    },
  };

  return (
    <>
      {agent && domain ? (
        <AgentDetail
          agent={agent}
          domain={domain}
          environmentId={environmentId}
          actions={actions}
        />
      ) : agentId ? (
        <div className="space-y-3">
          <p>This agent is unavailable.</p>
          <Link to="/agents" className="text-sm underline">
            Back to agents
          </Link>
        </div>
      ) : domains.length === 0 ? (
        <div className="flex flex-col items-start gap-3">
          <h1 className="text-xl font-semibold">Agents</h1>
          <p className="text-sm text-muted-foreground">Add a domain to create your first agent.</p>
          <Button onClick={() => setNewDomain(true)}>New domain</Button>
          <NewDomainDialog open={newDomain} onOpenChange={setNewDomain} />
        </div>
      ) : (
        <AgentRoster
          agents={agents}
          domains={domains}
          environmentId={environmentId}
          actions={actions}
          onNew={(template) => setSetup(template ? { template } : {})}
        />
      )}
      {draftChat && !loadedDraft && !AsyncResult.isInitial(draftValue) && (
        <div className="mx-auto mt-4 max-w-6xl" role="status">
          <p className="text-sm text-muted-foreground">This agent draft is unavailable.</p>
          <Button variant="ghost" onClick={closeSetup}>
            Dismiss
          </Button>
        </div>
      )}
      {canSave && domains.length > 0 && (setup || draft) && (
        <AgentDialog
          environmentId={environmentId}
          key={draft?.id ?? setup?.editing?.id ?? setup?.template?.id ?? "new"}
          editing={setup?.editing}
          template={setup?.template}
          draft={draft}
          domains={domains}
          usedColors={agents.map((agent) => agent.color)}
          scheduleTimeZone={roster.value.scheduleTimeZone}
          selectedDomain={readDefaultDomain(environmentId)?.projectId}
          onClose={closeSetup}
          onDescribe={async (projectId: ProjectId, request) => {
            const chat = await newChat(scopeProjectRef(environmentId, projectId), {
              sendImmediately: true,
              prompt: `Help me set up a scheduled agent for this domain. Draft a short name, a one-sentence description, and an instruction to send as the first message on every run. Ask me clarifying questions if needed. When ready, call amicited_agent_draft with those fields and an optional suggested schedule, then let me finish setup in the app.\n\nWhat I want: ${request}`,
            });
            if (!chat) throw new Error("Could not open a chat in this domain.");
            setSetup(null);
          }}
          onSave={async (input: AgentSaveInput) => {
            const result = await save({ environmentId, input });
            if (result._tag === "Failure")
              throw new Error(failureMessage(result, "Could not save this agent."));
            setSetup(null);
            await navigate({
              to: "/agents/$agentId",
              params: { agentId: result.value.id },
              search: {},
            });
          }}
        />
      )}
      <AlertDialog
        open={deleting !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setDeleting(null);
        }}
      >
        {deleting && (
          <AlertDialogPopup>
            <AlertDialogHeader>
              <AlertDialogTitle>Delete {deleting.name}?</AlertDialogTitle>
              <AlertDialogDescription>
                Future runs will stop and its run history will be removed. You can still open past
                chats from your chat history.
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <Button variant="outline" disabled={busy} onClick={() => setDeleting(null)}>
                Cancel
              </Button>
              <Button
                variant="destructive"
                disabled={busy || !canDelete}
                onClick={() => {
                  setBusy(true);
                  void remove({ environmentId, input: { id: deleting.id } })
                    .then(async (result) => {
                      if (result._tag === "Failure")
                        report(failureMessage(result, "Could not delete this agent."));
                      else {
                        setDeleting(null);
                        if (agentId) await navigate({ to: "/agents", search: {} });
                      }
                    })
                    .finally(() => setBusy(false));
                }}
              >
                Delete agent
              </Button>
            </AlertDialogFooter>
          </AlertDialogPopup>
        )}
      </AlertDialog>
    </>
  );
}

export function AgentDraftCard({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const result = useDraft(threadRef?.environmentId ?? null, threadRef?.threadId);
  const draft = Option.getOrUndefined(AsyncResult.value(result));
  const canSave = useAtomValue(
    threadRef ? saveCommand.permissionAtom(threadRef.environmentId) : denied,
  );
  if (!draft || !threadRef) return null;
  return <AgentDraftPreview draft={draft} threadRef={threadRef} canSave={canSave} />;
}

function AgentDraftPreview({
  draft,
  threadRef,
  canSave,
}: {
  draft: AgentDraft;
  threadRef: ScopedThreadRef;
  canSave: boolean;
}) {
  const result = useAtomValue(
    rosterStream({
      environmentId: threadRef.environmentId,
      input: draft.agentId ? { id: draft.agentId } : { timeZone },
    }),
  );
  const agents = Option.getOrUndefined(AsyncResult.value(result))?.agents ?? [];
  const saved = agents.find((agent) => agent.id === draft.agentId);
  const look = saved ?? {
    name: draft.name,
    ...(draft.agentId
      ? agentLookFromId(draft.agentId)
      : {
          color: defaultAgentColor(agents.map((agent) => agent.color)),
          avatar: defaultAgentFace(draft.name),
        }),
  };
  return (
    <section className="my-2 space-y-2 rounded-lg border bg-card px-3 py-2">
      <WorkLogRow
        icon={
          <AgentAvatar
            agent={look}
            size={24}
            state={saved ? agentAvatarState(saved) : "listening"}
          />
        }
        label={draft.name}
        wrapLabel
      />
      <p>{draft.description}</p>
      {draft.agentId !== undefined ? (
        <Link
          to="/agents/$agentId"
          params={{ agentId: draft.agentId }}
          className="text-sm font-medium underline underline-offset-4"
        >
          Agent created · Open agent
        </Link>
      ) : (
        canSave && (
          <Link
            to="/agents"
            search={{ draftChat: threadRef.threadId }}
            className="text-sm font-medium underline underline-offset-4"
          >
            Finish setup
          </Link>
        )
      )}
    </section>
  );
}

export function AgentsSidebarRow({ active, onOpen }: { active: boolean; onOpen: () => void }) {
  return (
    <div className="px-2 pb-1">
      <SidebarMenuButton
        isActive={active}
        render={<a href="/agents" />}
        onClick={(event) => {
          if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
          event.preventDefault();
          onOpen();
        }}
      >
        <Bot />
        <span>Agents</span>
      </SidebarMenuButton>
    </div>
  );
}
