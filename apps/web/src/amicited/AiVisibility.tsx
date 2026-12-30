import { DomainName } from "~/amicited/DomainLogo";
import { useState, type ReactNode } from "react";
import { ChevronDown, CircleHelp, ScanEye, Settings2, TriangleAlert } from "lucide-react";
import { Tabs } from "@base-ui/react/tabs";
import { Link, useLocation, useNavigate } from "@tanstack/react-router";
import {
  engineConnection,
  engineLabel,
  supportedEngines,
  type TrackingConfig,
  type TrackingEngine,
  type TrackingRun,
} from "@amicited/cloud-client/tracking";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { MarketingLink, SignalMark } from "@amicited/ui-marketing";
import { usePrimaryEnvironmentId } from "../state/environments";
import { NewDomainDialog, useDomains } from "../marketingDomains";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "../components/ui/menu";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { SidebarMenuButton } from "../components/ui/sidebar";
import { Spinner } from "../components/ui/spinner";
import { toastManager } from "../components/ui/toast";
import { SyncStatus, useTracking } from "./amicitedTracking";
import { CountryMenu, useWorkspacePlan } from "./amicitedPlan";
import { ConnectionSignIn, useConnections } from "./amicitedConnections";
import { AiAppsWorkbench } from "./AiAppsWorkbench";
import { aiAppIcons } from "./aiAppIcons";
import { DashboardButton } from "./CloudDashboard";
import { AiVisibilityDashboard } from "./AiVisibilityDashboard";
import { AiVisibilityPrompts } from "./AiVisibilityPrompts";
import { RunCheckButton } from "./RunCheckDialog";
import { uploadNote } from "./trackingPresentation";
import { CheckProgressCard } from "./CheckProgress";
import { defaultDomain } from "@amicited/cloud-client/setup";
import { useThreadRouteRef, useThreadRouteTarget } from "../hooks/useThreadRouteTarget";
import { useComposerDraftStore } from "../composerDraftStore";
import { useThreadShell } from "../state/entities";
import { lastDomains, setActiveDomain, useActiveDomain } from "../marketingDomainStore";
import { engineLevel, sidebarWebsiteVisibility, visibilityAppStatus } from "./visibilitySummary";

const configured = (tracking: ReturnType<typeof useTracking>, projectId: string) =>
  tracking.snapshot.configs.some(
    (c) => c.projectId === projectId && c.engines.length > 0 && c.prompts.some((p) => p.enabled),
  );
const latestCheckRun = (runs: readonly TrackingRun[], projectId: string) =>
  runs.find((run) => run.projectId === projectId && run.status !== "missed");

const tabs = ["dashboard", "prompts"] as const;
type VisibilityTab = (typeof tabs)[number];
interface VisibilitySearch {
  site?: string | undefined;
  tab?: VisibilityTab | undefined;
  engine?: TrackingEngine | undefined;
  /** The Add prompts dialog is open. */
  add?: boolean | undefined;
  /** The check an Issue links to; kept so its link still names it. */
  run?: string | undefined;
  issue?: string | undefined;
}
/** Website, tab and dialog live in the URL so a reload or a link keeps them. */
export function parseVisibilitySearch(search: Record<string, unknown>): VisibilitySearch {
  const text = (value: unknown) =>
    typeof value === "string" || typeof value === "number" ? String(value) : undefined;
  const tab = search.tab === "apps" ? "dashboard" : tabs.find((t) => t === search.tab);
  const engine =
    supportedEngines.find((id) => id === search.engine) ??
    (search.tab === "apps" ? supportedEngines[0] : undefined);
  const site = text(search.site);
  const run = text(search.run);
  const issue = text(search.issue);
  return {
    ...(site ? { site } : {}),
    ...(tab ? { tab } : {}),
    ...(engine ? { engine } : {}),
    ...(search.add === true || text(search.add) === "1" ? { add: true } : {}),
    ...(run ? { run } : {}),
    ...(run && issue ? { issue } : {}),
  };
}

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
  const activeDomain = useActiveDomain(environmentId);
  const preferredDomain =
    activeDomain ?? (environmentId ? lastDomains.get(environmentId) : undefined);
  const website = defaultDomain(domains.rows, preferredDomain);
  const apps = visibilityAppStatus(
    tracking.snapshot,
    connections.snapshot.connections,
    website?.projectId,
  );
  const attention = apps.problems.length > 0 ? "Needs you" : apps.checking ? "Checking" : null;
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
          preferredDomain,
        )
      : undefined;
  return (
    <div className="@container px-2 pb-1">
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
              attention === "Needs you" ? "text-warning-foreground" : "text-info-foreground"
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
            <Spinner size="xs" aria-hidden className="hidden @min-[14rem]:block" />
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
              <span className="hidden @min-[14rem]:inline">
                Named by {summary.namedEngines}/{summary.checkedEngines}
              </span>
              <span className="@min-[14rem]:hidden">
                {summary.namedEngines}/{summary.checkedEngines}{" "}
                {summary.checkedEngines === 1 ? "app" : "apps"}
              </span>
              <SignalMark
                size={16}
                levels={summary.engines.map(engineLevel)}
                className="hidden shrink-0 @min-[14rem]:block"
              />
            </span>
          )
        )}
      </SidebarMenuButton>
    </div>
  );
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
  const location = useLocation();
  const navigate = useNavigate();
  const search = parseVisibilitySearch(location.search as Record<string, unknown>);
  const activeDomain = useActiveDomain(environmentId);
  const domain = defaultDomain(
    domains.rows,
    search.site ?? activeDomain ?? (environmentId ? lastDomains.get(environmentId) : undefined),
  );
  const plan = useWorkspacePlan(domain, environmentId);
  const [newDomainOpen, setNewDomainOpen] = useState(false);
  const [watchedProjectId, setWatchedProjectId] = useState<string | null>(null);
  const heading = <h1 className="text-xl font-semibold">AI Visibility</h1>;
  const settings = (
    <Button
      variant="outline"
      size="sm"
      aria-label="AI Visibility settings"
      render={<Link to="/marketing-settings" search={{ connect: "ai-visibility" }} />}
    >
      <Settings2 /> Settings
    </Button>
  );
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
        <div className="flex flex-wrap gap-2">
          <Button size="sm" onClick={() => setNewDomainOpen(true)}>
            Add website
          </Button>
          {settings}
        </div>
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
    search.tab ?? (location.pathname.startsWith("/prompts") ? "prompts" : "dashboard");
  const go = (next: VisibilitySearch) =>
    void navigate({ to: "/visibility", search: { site: domain.projectId, ...next } });
  const latest = latestCheckRun(tracking.snapshot.runs, domain.projectId);
  const watching = ready && watchedProjectId === domain.projectId;
  const { needsHelp, problems, checking } = visibilityAppStatus(
    tracking.snapshot,
    connections.snapshot.connections,
    domain.projectId,
  );
  const selected = search.engine;
  const toDashboard = () => go({ tab: "dashboard" });
  const cloudDashboard = domain.domainId ? cloudPageUrl("dashboard", domain) : null;
  const sync = tracking.snapshot.sync?.find((s) => s.projectId === domain.projectId);
  const monitoringHelp = (
    <Popover>
      <PopoverTrigger render={<Button variant="ghost-muted" size="xs" />}>
        <CircleHelp /> How it works
      </PopoverTrigger>
      <PopoverPopup align="end" width="md">
        <div className="space-y-2 text-sm">
          <h2 className="font-medium">Free checks on this computer</h2>
          <p>
            Keep Desktop running to check up to {tracking.snapshot.usage?.limit ?? 20} prompts daily
            across your workspaces. When you return, Desktop runs the latest missed check.
          </p>
          <p>
            {uploadNote(
              config?.country ?? tracking.snapshot.country,
              config?.engines ?? [],
              !!domain.domainId,
            )}
          </p>
          {cloudDashboard && (
            <p>
              Open your AmICited dashboard to compare competitors and see cited sources. Reports can
              take a few minutes to update.
            </p>
          )}
          <MarketingLink href="/settings/general" className="text-primary underline">
            Manage sign-in alerts
          </MarketingLink>
        </div>
      </PopoverPopup>
    </Popover>
  );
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
      <ConnectionSignIn state={connections} />
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          {heading}
          <div className="flex flex-wrap items-center gap-1 text-sm text-muted-foreground sm:text-xs">
            {domains.rows.length > 1 ? (
              <Menu>
                <MenuTrigger render={<Button variant="ghost" size="xs" />}>
                  <DomainName hostname={domain.hostname} />
                  <ChevronDown />
                </MenuTrigger>
                <MenuPopup align="start">
                  {domains.rows.map((d) => (
                    <MenuItem
                      key={d.projectId}
                      onClick={() => {
                        setWatchedProjectId(null);
                        setActiveDomain(environmentId, d.projectId);
                        go({ site: d.projectId, ...(search.tab ? { tab: search.tab } : {}) });
                      }}
                    >
                      <DomainName hostname={d.hostname} />
                    </MenuItem>
                  ))}
                </MenuPopup>
              </Menu>
            ) : (
              // Right padding matches the xs buttons after it, so the dots sit evenly.
              <span className="pr-2 font-medium text-foreground">
                <DomainName hostname={domain.hostname} />
              </span>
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
              ready={ready}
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
        <div className="flex flex-wrap items-center gap-2">
          {settings}
          {runButton}
          {tab === "prompts" && cloudDashboard && (
            <DashboardButton url={cloudDashboard} action="View in AmICited dashboard" />
          )}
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
        <div className="flex flex-wrap items-center justify-between gap-x-3 border-b">
          <Tabs.List aria-label="AI Visibility" className="flex flex-wrap gap-1">
            <PageTab value="dashboard">
              Dashboard
              {problems.length > 0 && <Badge variant="warning">Needs attention</Badge>}
            </PageTab>
            <PageTab value="prompts">
              Local prompts
              {tracked > 0 && <Badge variant="secondary">{tracked}</Badge>}
            </PageTab>
          </Tabs.List>
          {monitoringHelp}
        </div>
        {!cloudDashboard && (
          <p className="text-sm text-muted-foreground">
            Checks stay on this computer until you link this website in AmICited.
          </p>
        )}
        <Tabs.Panel value="dashboard" className="flex flex-col gap-4">
          {problems.length > 0 && !selected && (
            <section
              aria-label="AI apps that need attention"
              className="rounded-xl border border-warning/40 bg-warning/5 px-4 py-3 text-sm"
            >
              <h2 className="flex items-center gap-2 font-medium">
                <TriangleAlert aria-hidden className="size-4 text-warning" />
                Resume missing checks
              </h2>
              {problems.map(({ engine, signIn, signingIn, challenge }) => {
                const Icon = aiAppIcons[engine];
                const label = engineLabel(engine);
                return (
                  <div key={engine} className="mt-2 flex flex-wrap items-center gap-2">
                    <Icon aria-hidden className="size-4" />
                    <strong className="font-medium">{label}</strong>
                    <span className="mr-auto text-muted-foreground">
                      {signIn
                        ? "Sign in again. Desktop retries missed checks automatically."
                        : challenge
                          ? "Complete a browser check."
                          : "Check the connection and try again."}
                    </span>
                    <Button
                      size="sm"
                      disabled={signIn && (!connections.allowed || signingIn)}
                      onClick={() =>
                        signIn
                          ? void connections.act("connect", engineConnection(engine))
                          : go({ tab: "dashboard", engine })
                      }
                    >
                      {signIn ? "Sign in to" : "Verify"} {label}
                    </Button>
                  </div>
                );
              })}
            </section>
          )}
          {selected && (
            <div className="flex flex-col gap-2">
              <AiAppsWorkbench
                key={domain.projectId + selected}
                initialEngine={selected}
                onClose={toDashboard}
                needsHelp={needsHelp}
                environmentId={environmentId}
                connections={connections}
                projectId={domain.projectId}
              />
            </div>
          )}
          <AiVisibilityDashboard
            apps={
              !selected && (
                <div className="flex flex-wrap items-center gap-3 text-sm">
                  <span className="font-medium">
                    {checking ? `Checking ${engineLabel(checking)}` : "Local AI apps"}
                  </span>
                  <div className="mr-auto flex flex-wrap gap-1">
                    {supportedEngines.map((engine) => {
                      const Icon = aiAppIcons[engine];
                      return (
                        <Button
                          key={engine}
                          variant={config?.engines.includes(engine) ? "outline" : "ghost-muted"}
                          size="icon-sm"
                          title={
                            config?.engines.includes(engine)
                              ? `${engineLabel(engine)} · In daily checks`
                              : engineLabel(engine)
                          }
                          aria-label={`Manage ${engineLabel(engine)}`}
                          onClick={() => go({ tab: "dashboard", engine })}
                        >
                          <Icon />
                        </Button>
                      );
                    })}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      go({
                        tab: "dashboard",
                        engine: checking ?? problems[0]?.engine ?? supportedEngines[0],
                      })
                    }
                  >
                    Manage AI apps
                  </Button>
                </div>
              )
            }
            environmentId={environmentId}
            projectId={domain.projectId}
            hostname={domain.hostname}
            runs={tracking.snapshot.runs.filter(
              (r) => r.projectId === domain.projectId && r.status !== "missed",
            )}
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
            usage={tracking.snapshot.usage}
            onManagePrompts={() => go({ tab: "prompts" })}
            onAddPrompts={() => go({ tab: "prompts", add: true })}
            onOpenRun={(run) => go({ tab: "prompts", run })}
            cloud={
              cloudDashboard
                ? {
                    url: cloudDashboard,
                    status: sync ? (
                      <SyncStatus sync={sync} upgradeUrl={plan.subscriptionUrl} />
                    ) : null,
                  }
                : undefined
            }
          />
        </Tabs.Panel>
        <Tabs.Panel value="prompts">
          <AiVisibilityPrompts
            environmentId={environmentId}
            domain={domain}
            adding={search.add ?? false}
            onStarted={toDashboard}
            onAddingChange={(open) =>
              go({
                tab: "prompts",
                ...(open ? { add: true } : {}),
                ...(search.run ? { run: search.run, issue: search.issue } : {}),
              })
            }
            evidenceRunId={search.run}
            evidenceIssueId={search.issue}
            onCloseEvidence={() => go({ tab: "prompts" })}
          />
        </Tabs.Panel>
      </Tabs.Root>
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
  ready,
  disabled,
  onSave,
}: {
  config: TrackingConfig | undefined;
  ready: boolean;
  disabled: boolean;
  onSave(time: string): Promise<void>;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState("");
  if (!config) return <span>Daily checks off</span>;
  const time = config.time;
  const label = ready ? `Checked daily at ${time}` : `Daily checks off · ${time}`;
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
        aria-label={`${label}. Change time`}
      >
        {label}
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
