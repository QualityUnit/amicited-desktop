import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { ChevronDown, ScanEye } from "lucide-react";
import { Tabs } from "@base-ui/react/tabs";
import { useLocation, useNavigate } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  engineConnection,
  supportedEngines,
  type TrackingConfig,
  type TrackingRun,
} from "@amicited/cloud-client/tracking";
import type { DomainVisibility } from "@amicited/cloud-client/visibility";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { SignalMark } from "@amicited/ui-marketing";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { usePrimaryEnvironmentId } from "../state/environments";
import { NewDomainDialog, useDomains } from "../marketingDomains";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { SyncStatus, useTracking } from "./amicitedTracking";
import { CountryMenu, useWorkspacePlan } from "./amicitedPlan";
import { useConnections } from "./amicitedConnections";
import { AiAppsWorkbench, aiAppsAttention, useAiAppsFinished } from "./AiAppsWorkbench";
import { AiVisibilityDashboard } from "./AiVisibilityDashboard";
import { AiVisibilityPrompts } from "./AiVisibilityPrompts";
import { PromptDetailView } from "./AiVisibilityPromptDetail";
import { RunCheckButton } from "./RunCheckDialog";
import { CheckProgressCard } from "./CheckProgress";
import { createLocalApi } from "../localApi";
import { useThreadRouteRef, useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { useThreadShell } from "../state/entities";
import { lastDomains } from "../marketingDomainStore";
import { engineLevel, sidebarWebsiteVisibility } from "./visibilitySummary";

const visibilityCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.visibility",
  label: "tracking:visibility",
});

const configured = (tracking: ReturnType<typeof useTracking>, projectId: string) =>
  tracking.snapshot.configs.some(
    (c) => c.projectId === projectId && c.engines.length > 0 && c.prompts.some((p) => p.enabled),
  );
const latestCheckRun = (runs: readonly TrackingRun[], projectId: string) =>
  runs.find((run) => run.projectId === projectId && run.status !== "missed");

const tabs = ["dashboard", "prompts", "apps"] as const;
type VisibilityTab = (typeof tabs)[number];
interface VisibilitySearch {
  site?: string | undefined;
  tab?: VisibilityTab | undefined;
  /** The Add prompts dialog is open. */
  add?: boolean | undefined;
  /** The check an Issue links to; kept so its link still names it. */
  run?: string | undefined;
  /** The prompt whose detail the Prompts tab shows. */
  prompt?: string | undefined;
}
/** Website, tab and dialog live in the URL so a reload or a link keeps them. */
export function parseVisibilitySearch(search: Record<string, unknown>): VisibilitySearch {
  const text = (value: unknown) =>
    typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  const tab = tabs.find((t) => t === search.tab);
  const site = text(search.site);
  const run = text(search.run);
  const prompt = text(search.prompt);
  return {
    ...(site ? { site } : {}),
    ...(tab ? { tab } : {}),
    ...(search.add === true || text(search.add) === "1" ? { add: true } : {}),
    ...(run ? { run } : {}),
    ...(prompt ? { prompt } : {}),
  };
}

const periods = [
  { days: 7, label: "Last 7 days" },
  { days: 30, label: "Last 30 days" },
] as const;
type Period = (typeof periods)[number]["days"];

/** Sits under Issues; follows an AI app check, else says "Set up" until a website tracks prompts. */
export function AiVisibilitySidebarRow({
  active,
  onOpen,
}: {
  active: boolean;
  onOpen: () => void;
}) {
  const environmentId = usePrimaryEnvironmentId();
  const tracking = useTracking(environmentId ?? undefined);
  const domains = useDomains(environmentId);
  const connections = useConnections(environmentId ?? undefined);
  const attention = aiAppsAttention(connections.snapshot.connections);
  const routeRef = useThreadRouteRef();
  const routeThread = useThreadShell(routeRef);
  const routeTarget = useThreadRouteTarget();
  const draft = useComposerDraftStore((store) =>
    routeTarget?.kind === "draft" ? store.getDraftSession(routeTarget.draftId) : null,
  );
  const needsSetup =
    tracking.loaded &&
    domains.rows.length > 0 &&
    !domains.rows.some((d) => configured(tracking, d.projectId));
  const checking = domains.rows.some(
    (domain) => latestCheckRun(tracking.snapshot.runs, domain.projectId)?.status === "running",
  );
  const summary =
    tracking.loaded && !needsSetup && !checking && environmentId
      ? sidebarWebsiteVisibility(
          domains.rows,
          tracking.snapshot,
          draft?.environmentId === environmentId
            ? draft.projectId
            : routeRef?.environmentId === environmentId
              ? routeThread?.projectId
              : undefined,
          lastDomains.get(environmentId),
        )
      : undefined;
  return (
    <div className="px-2 pb-1">
      <SidebarMenuButton
        data-spotlight="visibility"
        isActive={active}
        render={<a href="/visibility" />}
        onClick={(event) => {
          event.preventDefault();
          onOpen();
        }}
      >
        <ScanEye />
        <span className="flex-1">AI Visibility</span>
        {attention ? (
          <span
            className={`text-xs ${
              attention === "Needs you"
                ? "text-warning-foreground"
                : attention === "Failed"
                  ? "text-destructive"
                  : "text-info-foreground"
            }`}
          >
            {attention}
          </span>
        ) : checking ? (
          <span
            role="status"
            aria-label="Checking AI visibility"
            className="flex shrink-0 items-center gap-1.5 text-xs text-info-foreground"
          >
            <Spinner size="xs" aria-hidden />
            Checking
          </span>
        ) : needsSetup ? (
          <span className="text-xs text-muted-foreground">Set up</span>
        ) : (
          summary && (
            <span
              role="img"
              aria-label={`Named by ${summary.namedEngines} of ${summary.checkedEngines} AI assistants`}
              className="flex shrink-0 items-center gap-1.5 text-xs tabular-nums text-foreground"
            >
              {summary.namedEngines} of {summary.checkedEngines}
              <SignalMark
                size={16}
                levels={summary.engines.map(engineLevel)}
                className="shrink-0"
              />
            </span>
          )
        )}
      </SidebarMenuButton>
    </div>
  );
}

function useVisibility(environmentId: EnvironmentId | null, refreshKey: string, days: Period) {
  const read = useEffectEvent(useAtomCommand(visibilityCommand));
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState<{
    environmentId: EnvironmentId;
    days: Period;
    rows: readonly DomainVisibility[];
    failed: boolean;
  }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Rereads the server's computed shares whenever a tracking run changes.
  useEffect(() => {
    if (!environmentId) return;
    let active = true;
    void read({ environmentId, input: { days } }).then((r) => {
      if (!active) return;
      setResult((previous) => ({
        environmentId,
        days,
        rows:
          r._tag === "Success"
            ? r.value
            : previous?.environmentId === environmentId && previous.days === days
              ? previous.rows
              : [],
        failed: r._tag === "Failure",
      }));
    });
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A tracking run changing is what changes the shares, so it rereads them.
  }, [environmentId, refreshKey, attempt, days]);
  return {
    result: result?.environmentId === environmentId && result.days === days ? result : undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}

const countryName = (country: string) =>
  country === "ZZ"
    ? "Location unavailable"
    : (new Intl.DisplayNames([navigator.language], { type: "region" }).of(country) ??
      "Location unavailable");

export function AiVisibilityPage() {
  const environmentId = usePrimaryEnvironmentId();
  const domains = useDomains(environmentId);
  const tracking = useTracking(environmentId ?? undefined);
  const connections = useConnections(environmentId ?? undefined);
  const appsFinished = useAiAppsFinished(connections.snapshot.connections);
  const location = useLocation();
  const navigate = useNavigate();
  const search = parseVisibilitySearch(location.search as Record<string, unknown>);
  const domain = domains.rows.find((d) => d.projectId === search.site) ?? domains.rows[0];
  const plan = useWorkspacePlan(domain?.workspaceId, environmentId);
  const [days, setDays] = useState<Period>(30);
  const [newDomainOpen, setNewDomainOpen] = useState(false);
  const [watchedProjectId, setWatchedProjectId] = useState<string | null>(null);
  const refreshKey = tracking.snapshot.runs
    .map((r) => `${r.id}:${r.status}:${r.answered ?? r.answers.length}`)
    .join(";");
  const visibility = useVisibility(
    domains.loaded && domains.rows.length ? environmentId : null,
    refreshKey,
    days,
  );
  const heading = <h1 className="text-xl font-semibold">AI Visibility</h1>;
  if (domains.readFailed || tracking.failed)
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        {heading}
        <div className="flex items-center gap-3 text-sm">
          <span role="alert">Could not load AI visibility.</span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              if (domains.readFailed) void domains.refresh();
              if (tracking.failed) tracking.retry();
            }}
          >
            Retry
          </Button>
        </div>
      </div>
    );
  if (!environmentId || !domains.loaded || !tracking.loaded)
    return (
      <div className="mx-auto flex max-w-5xl flex-col gap-4">
        {heading}
        <p role="status" className="text-sm text-muted-foreground">
          Loading AI visibility…
        </p>
      </div>
    );
  if (!domain)
    return (
      <div className="mx-auto flex max-w-5xl flex-col items-start gap-4">
        {heading}
        <Button size="sm" onClick={() => setNewDomainOpen(true)}>
          Add website
        </Button>
        <NewDomainDialog
          destination={environmentId}
          open={newDomainOpen}
          onOpenChange={setNewDomainOpen}
        />
      </div>
    );
  const config = tracking.snapshot.configs.find((c) => c.projectId === domain.projectId);
  const tracked = config?.prompts.length ?? 0;
  const ready = configured(tracking, domain.projectId);
  const tab: VisibilityTab =
    search.tab ??
    (location.pathname.startsWith("/prompts")
      ? "prompts"
      : !appsFinished && !ready
        ? "apps"
        : tracked === 0
          ? "prompts"
          : "dashboard");
  const go = (next: VisibilitySearch) =>
    void navigate({ to: "/visibility", search: { site: domain.projectId, ...next } });
  const latest = latestCheckRun(tracking.snapshot.runs, domain.projectId);
  const watching = ready && watchedProjectId === domain.projectId;
  const rows = connections.snapshot.connections;
  const connected = supportedEngines.filter(
    (id) =>
      rows.find((r) => r.id === engineConnection(id))?.verifications?.[id]?.status === "passed",
  ).length;
  const attention = aiAppsAttention(rows);
  const current = visibility.result?.rows.find((v) => v.projectId === domain.projectId) ?? null;
  const toDashboard = () => go({ tab: "dashboard" });
  const openPrompt = (prompt: string) => go({ tab: "prompts", prompt });
  // An unknown or deleted prompt falls back to the table.
  const detailPrompt = config?.prompts.find((p) => p.id === search.prompt);
  const cloudDashboard = domain.domainId ? cloudPageUrl("dashboard", domain) : null;
  const runButton = ready ? (
    <RunCheckButton
      key={domain.projectId}
      environmentId={environmentId}
      domain={domain}
      {...(latest ? {} : { idleLabel: "Run first check" })}
      open={watching}
      onOpenChange={(open) => setWatchedProjectId(open ? domain.projectId : null)}
      onViewResults={toDashboard}
    />
  ) : null;
  return (
    <div className="mx-auto flex max-w-5xl flex-col gap-5">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          {heading}
          <div className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground sm:text-xs">
            {domains.rows.length > 1 ? (
              <Menu>
                <MenuTrigger render={<Button variant="ghost" size="xs" />}>
                  {domain.hostname}
                  <ChevronDown />
                </MenuTrigger>
                <MenuPopup align="start">
                  {domains.rows.map((d) => (
                    <MenuItem
                      key={d.projectId}
                      onClick={() => {
                        setWatchedProjectId(null);
                        go({ site: d.projectId, ...(search.tab ? { tab: search.tab } : {}) });
                      }}
                    >
                      {d.hostname}
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : (
              // Right padding matches the xs buttons after it, so the dots sit evenly.
              <span className="pr-2 font-medium text-foreground">{domain.hostname}</span>
            )}
            <span aria-hidden>·</span>
            <CountryMenu
              country={config?.country ?? tracking.snapshot.country}
              name={countryName(config?.country ?? tracking.snapshot.country)}
              plan={plan}
              trigger={<Button variant="ghost-muted" size="xs" />}
            >
              {countryName(config?.country ?? tracking.snapshot.country)}
            </CountryMenu>
            <span aria-hidden>·</span>
            <CheckTime
              config={config}
              disabled={!tracking.canSave}
              onSave={async (time) => {
                if (!config) return;
                const r = await tracking.save({
                  environmentId,
                  input: { config: { ...config, time } },
                });
                if (r._tag === "Failure")
                  toastManager.add({ type: "error", title: "Could not save the time. Try again." });
              }}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={days}
            onValueChange={(value) => {
              if (value === 7 || value === 30) setDays(value);
            }}
          >
            <SelectTrigger size="sm" aria-label="Period">
              <SelectValue>{periods.find((p) => p.days === days)!.label}</SelectValue>
            </SelectTrigger>
            <SelectPopup align="end" alignItemWithTrigger={false}>
              {periods.map((p) => (
                <SelectItem key={p.days} value={p.days}>
                  {p.label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
          {runButton}
        </div>
      </header>
      <Tabs.Root
        value={tab}
        onValueChange={(value) => {
          const next = tabs.find((t) => t === value);
          if (next) go({ tab: next });
        }}
        className="flex flex-col gap-5"
      >
        <Tabs.List aria-label="AI Visibility" className="flex gap-1 border-b">
          <PageTab value="dashboard">Dashboard</PageTab>
          <PageTab value="prompts">
            Prompts
            {tracked > 0 && <Badge variant="secondary">{tracked}</Badge>}
          </PageTab>
          <PageTab value="apps">
            AI apps
            {attention ? (
              <Badge
                variant={
                  attention === "Needs you" ? "warning" : attention === "Failed" ? "error" : "info"
                }
              >
                {attention}
              </Badge>
            ) : connected > 0 ? (
              <Badge variant="success">{connected} connected</Badge>
            ) : null}
          </PageTab>
        </Tabs.List>
        <Tabs.Panel value="dashboard">
          <AiVisibilityDashboard
            environmentId={environmentId}
            hostname={domain.hostname}
            visibility={current}
            loading={!visibility.result}
            failed={visibility.result?.failed ?? false}
            onRetry={visibility.retry}
            trackedPromptIds={config?.prompts.map((p) => p.id) ?? []}
            running={latest?.status === "running"}
            progress={
              latest?.status === "running" && (
                <CheckProgressCard
                  environmentId={environmentId}
                  hostname={domain.hostname}
                  prompts={config?.prompts ?? []}
                  run={latest}
                  watching={watching}
                  usesConnector={connections.snapshot.browser?.use === "connector"}
                />
              )
            }
            onAddPrompts={() => go({ tab: "prompts", add: true })}
            onOpenRun={(run) => go({ tab: "prompts", run })}
            cloud={cloudDashboard ? { url: cloudDashboard } : undefined}
          />
        </Tabs.Panel>
        <Tabs.Panel value="prompts">
          {detailPrompt ? (
            <PromptDetailView
              environmentId={environmentId}
              domain={domain}
              prompt={detailPrompt}
              days={days}
              refreshKey={refreshKey}
              onBack={() => go({ tab: "prompts" })}
            />
          ) : (
            <AiVisibilityPrompts
              environmentId={environmentId}
              domain={domain}
              visibility={current}
              adding={search.add ?? false}
              onAddingChange={(open) =>
                go({
                  tab: "prompts",
                  ...(open ? { add: true } : {}),
                  ...(search.run ? { run: search.run } : {}),
                })
              }
              onOpenPrompt={openPrompt}
              evidenceRunId={search.run}
              onCloseEvidence={() => go({ tab: "prompts" })}
            />
          )}
        </Tabs.Panel>
        <Tabs.Panel value="apps">
          <AiAppsWorkbench
            environmentId={environmentId}
            connections={connections}
            projectId={domain.projectId}
          />
        </Tabs.Panel>
      </Tabs.Root>
      {config && (
        <SyncStatus
          sync={tracking.snapshot.sync?.find((s) => s.projectId === domain.projectId)}
          upgradeUrl={plan.subscriptionUrl}
          onOpenDashboard={
            cloudDashboard
              ? () => void createLocalApi().shell.openExternal(cloudDashboard)
              : undefined
          }
        />
      )}
    </div>
  );
}

function PageTab({ value, children }: { value: VisibilityTab; children: ReactNode }) {
  return (
    <Tabs.Tab
      value={value}
      className="-mb-px flex items-center gap-1.5 border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-active:border-primary data-active:font-medium data-active:text-foreground"
    >
      {children}
    </Tabs.Tab>
  );
}

function CheckTime({
  config,
  disabled,
  onSave,
}: {
  config: TrackingConfig | undefined;
  disabled: boolean;
  onSave(time: string): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const time = config?.time ?? "09:00";
  if (!config) return <span>Checked daily at {time}</span>;
  const valid = /^([01]\d|2[0-3]):[0-5]\d$/.test(draft);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft(time);
      }}
    >
      <PopoverTrigger
        render={<Button variant="ghost-muted" size="xs" disabled={disabled} />}
        aria-label={`Checked daily at ${time}. Change time`}
      >
        Checked daily at {time}
      </PopoverTrigger>
      <PopoverPopup align="start">
        <form
          className="flex items-center gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            if (!valid) return;
            setOpen(false);
            if (draft !== time) void onSave(draft);
          }}
        >
          <Input
            type="time"
            size="sm"
            aria-label="Daily check time"
            value={draft}
            onChange={(event) => setDraft(event.currentTarget.value)}
          />
          <Button type="submit" size="sm" disabled={!valid}>
            Save
          </Button>
        </form>
      </PopoverPopup>
    </Popover>
  );
}
