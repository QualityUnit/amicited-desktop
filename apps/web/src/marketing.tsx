import { NewTaskPicker } from "./amicited/NewTaskPicker";
import type { Domain } from "@amicited/cloud-client/domains";
import { DomainName } from "~/amicited/DomainLogo";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import { useAmicitedAccount } from "./amicited/amicitedAccount";
import { PRIMARY_LOCAL_ENVIRONMENT_ID } from "@t3tools/contracts";
import { useEnvironmentIdentificationMode, useEnvironmentSettings } from "./hooks/useSettings";
import { domainForChatProject, lastDomains, readDefaultDomain } from "./marketingDomainStore";
import { MarketingSetupHost, readSetup } from "./marketingSetup";
import { ProviderDriverKind } from "@t3tools/contracts";
import { ProviderModelPicker } from "./components/chat/ProviderModelPicker";
import { ProviderInstanceIcon } from "./components/chat/ProviderInstanceIcon";
import { deriveProviderInstanceEntries } from "./providerInstances";
import { getAppModelOptionsForInstance } from "./modelSelection";
import ThreadSidebar from "./components/Sidebar";
import {
  NewDomainDialog,
  DomainMigration,
  DomainFolderHeader,
  DomainIcon,
  useDomains,
} from "./marketingDomains";
import { LocalProjectFolderHeader, NewProjectDialog, useLocalProjects } from "./marketingProjects";
import { CloudDisclosure } from "./rpc/amicitedApprovals";
import { AppSidebarLayout, SidebarControl } from "./components/AppSidebarLayout";
import { isElectron } from "./env";
import { ToggleGroup, Toggle } from "./components/ui/toggle-group";
import { SettingsGroup } from "./components/settings/SettingsGroup";
import { SettingsRow } from "./components/settings/settingsLayout";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "./components/ui/collapsible";
import { ArrowRight, ChartNoAxesColumnIcon, ChevronRight, PlugZap } from "lucide-react";
import { ActivityShimmerOverlay } from "./components/chat/TimelineRowParts";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbText,
  WorkspaceBreadcrumbSeparator,
} from "./components/WorkspaceBreadcrumb";
import { McpSettingsIcon } from "./amicited/McpWarning";
import { WorkLogButton, WorkLogDetails } from "./components/chat/WorkLog";
import { Hammer } from "lucide-react";
import { SidebarChromeHeader } from "./components/sidebar/SidebarChrome";
import { useSidebarStageBackdropVariant } from "./components/SidebarStageBackdrop";
import { SidebarHeaderIconButton } from "./components/sidebar/SidebarThreadHeader";
import {
  SidebarFooter,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
  useSidebarVisibility,
} from "./components/ui/sidebar";
import {
  SidebarUpdateArchitectureWarning,
  SidebarUpdatePill,
} from "./components/sidebar/SidebarUpdatePill";
import { AmICitedMark, SignalMark } from "@amicited/ui-marketing";
import { Archive } from "lucide-react";
import { RelativeTime } from "./components/RelativeTime";
import { useArchivedThreadSnapshots } from "./lib/archivedThreadsState";
import { presentThreadShell } from "@t3tools/client-runtime/state/shell";
import { toastManager } from "./components/ui/toast";
import { useThreadActions } from "./hooks/useThreadActions";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { saveMarketingReport } from "./marketingContext";
import { useThreadRouteRef } from "./hooks/useThreadRouteTarget";
import { useProject, useThreadShell } from "./state/entities";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "./components/ui/menu";
import { Tooltip, TooltipTrigger, TooltipPopup } from "./components/ui/tooltip";
import { Button } from "./components/ui/button";
import { Input } from "./components/ui/input";
import { Textarea } from "./components/ui/textarea";
import { MarketingUiContext, MarketingButton } from "@amicited/ui-marketing";
import type { ComponentProps } from "react";
import { useThreadRouteTarget } from "./hooks/useThreadRouteTarget";
import { usePrimarySettings } from "./hooks/useSettings";
import { serverEnvironment } from "./state/server";
import { effectiveMarketingAssistant, recommendedMarketingAssistant } from "./marketingAssistant";
import {
  ComposerEffortColumn,
  describeComposerEffort,
} from "./components/chat/ComposerModelEffort";
import type { TraitsSelectionInput } from "./components/chat/TraitsPicker";
import { Link, Navigate } from "@tanstack/react-router";
/* oxlint-disable shadcn/no-unknown-classes -- Marketing classes are supplied by @amicited/ui-marketing, independent of the upstream Tailwind theme. */
import { ConnectionsHub } from "./amicited/amicitedConnections";

import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { ConnectedAgentsStep } from "./components/onboarding/WelcomeWizard";
import { getOnboardingProviderState } from "./onboarding/providerReadiness.logic";
import { MarketingShell, useWorkspaceMode } from "@amicited/ui-marketing";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { useLocation, useNavigate } from "@tanstack/react-router";
import {
  Children,
  isValidElement,
  useEffect,
  useEffectEvent,
  useState,
  type ReactNode,
} from "react";
import { useAtomCommand } from "./state/use-atom-command";
import {
  useConnectedEnvironmentIds,
  useEnvironmentProviders,
  usePrimaryEnvironment,
  usePrimaryEnvironmentId,
} from "./state/environments";
import { useScratchProject } from "./hooks/useScratchProject";
import { cn } from "./lib/utils";
import { observeVisibleAnimation } from "./lib/visibleAnimation";
import { useNewThreadHandler } from "./hooks/useHandleNewThread";
import { IssuesSidebarRow } from "./marketingIssues";
import { AgentsSidebarRow } from "./amicited/AgentsPage";
import { MarketerSettingsDialog } from "./amicited/MarketerSettings";
import { UsagePage } from "./components/usage/UsagePage";
import { WorkersPage } from "./amicited/workers/WorkersPage";
import { WorkerSidebar } from "./amicited/workers/WorkerSidebar";
import { AiVisibilityPage, AiVisibilitySidebarRow } from "./amicited/AiVisibility";
import { AdLibraryPage, AdLibrarySidebarRow, useAdLibraryWorkspace } from "./amicited/AdLibrary";

const KitButton = ({
  variant = "outline",
  type = "submit",
  size = "sm",
  ...props
}: ComponentProps<typeof MarketingButton>) => (
  <Button
    type={type}
    size={size}
    variant={
      variant === "header"
        ? "media-navigation"
        : variant === "agent"
          ? "warning-outline"
          : variant === "default"
            ? "default"
            : variant === "row"
              ? "ghost"
              : variant === "link"
                ? "ghost-muted"
                : "outline"
    }
    data-am-variant={variant}
    {...props}
  />
);
const KitInput = ({ size: _size, ...props }: ComponentProps<"input">) => (
  <Input nativeInput size="sm" {...props} />
);
function KitTooltip({ children, label }: { children: ReactNode; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={open} onOpenChange={setOpen}>
      <TooltipTrigger
        render={children as React.ReactElement}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => setOpen(false)}
        onFocus={() => setOpen(true)}
        onBlur={() => setOpen(false)}
      />
      <TooltipPopup role="tooltip" side="right">
        {label}
      </TooltipPopup>
    </Tooltip>
  );
}
function KitMenu({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <Menu>
      <MenuTrigger render={<Button size="icon-xs" variant="ghost" />}>{label}</MenuTrigger>
      <MenuPopup align="end">
        {Children.map(children, (child) =>
          isValidElement(child) ? <MenuItem render={child} /> : child,
        )}
      </MenuPopup>
    </Menu>
  );
}
function KitWorkDisclosure({
  label,
  children,
  pending,
  defaultOpen = false,
}: {
  label: ReactNode;
  children: ReactNode;
  pending?: boolean | undefined;
  defaultOpen?: boolean | undefined;
}) {
  const [expanded, setExpanded] = useState(defaultOpen);
  return (
    <Collapsible open={expanded} onOpenChange={setExpanded}>
      <CollapsibleTrigger
        render={
          <WorkLogButton
            aria-expanded={expanded}
            icon={
              pending ? (
                <SignalMark
                  ref={observeVisibleAnimation}
                  size={16}
                  state="working"
                  className="shrink-0 text-foreground"
                />
              ) : (
                <Hammer className="size-4 text-icon-muted" />
              )
            }
            label={
              pending ? (
                <span className="relative">
                  {label}
                  <ActivityShimmerOverlay>{label}</ActivityShimmerOverlay>
                </span>
              ) : (
                label
              )
            }
            trailing={
              <ChevronRight
                className={
                  expanded
                    ? "size-3 rotate-90 text-muted-foreground"
                    : "size-3 text-muted-foreground"
                }
              />
            }
          />
        }
      />
      <CollapsiblePanel animate={false}>
        <WorkLogDetails>{children}</WorkLogDetails>
      </CollapsiblePanel>
    </Collapsible>
  );
}
function KitBreadcrumb({ children }: { children: ReactNode }) {
  const ref = useThreadRouteRef();
  const thread = useThreadShell(ref);
  const { rows } = useDomains(ref?.environmentId);
  const domain = domainByProject(rows, thread?.projectId);
  const local = useLocalProjects(ref?.environmentId).rows.some(
    (row) => row.projectId === thread?.projectId,
  );
  const project = useProject(
    local && ref && thread ? scopeProjectRef(ref.environmentId, thread.projectId) : null,
  );
  return (
    <WorkspaceBreadcrumb ariaLabel="Workspace">
      <WorkspaceBreadcrumbItem>
        <WorkspaceBreadcrumbText>
          {domain ? (
            <DomainName hostname={domain.hostname} />
          ) : (
            (project?.title ?? "Your workspace")
          )}
        </WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbItem>
      <WorkspaceBreadcrumbSeparator />
      <WorkspaceBreadcrumbItem current>
        <WorkspaceBreadcrumbText>{children}</WorkspaceBreadcrumbText>
      </WorkspaceBreadcrumbItem>
    </WorkspaceBreadcrumb>
  );
}
const marketingUi = {
  Categories: ({
    value,
    items,
    onChange,
  }: {
    value: string;
    items: readonly (readonly [string, string])[];
    onChange: (value: string) => void;
  }) => (
    <ToggleGroup
      aria-label="Tool categories"
      value={[value]}
      onValueChange={(values) => {
        if (values[0]) onChange(values[0]);
      }}
    >
      {items.map(([key, label]) => (
        <Toggle key={key} value={key}>
          {label}
        </Toggle>
      ))}
    </ToggleGroup>
  ),
  SettingsGroup,
  SettingsRow,
  WorkDisclosure: KitWorkDisclosure,
  Disclosure: CloudDisclosure,
  Breadcrumb: KitBreadcrumb,
  Menu: KitMenu,
  Button: KitButton,
  Input: KitInput,
  Textarea,
  Tooltip: KitTooltip,
};

export function MarketingBoundary({ children }: { children: ReactNode }) {
  // AmICited extension: one role boundary owns navigation and settings visibility.
  const mode = useWorkspaceMode();
  const adLibraryWorkspace = useAdLibraryWorkspace();
  const environmentIdentificationMode = useEnvironmentIdentificationMode();
  const backdropVariant = useSidebarStageBackdropVariant(environmentIdentificationMode);
  const [archived, setArchived] = useState(false);

  const taskTarget = useThreadRouteTarget();
  const path = useLocation({ select: (location) => location.pathname });
  const hash = useLocation({ select: (location) => location.hash });
  const navigate = useNavigate();
  // Settings and Usage open as dialogs over the page that opened them, as in T3.
  const settingsOpen = path === "/settings" || path.startsWith("/settings/");
  const usageOpen = path === "/usage";
  const [mainPath, setMainPath] = useState(path);
  if (!settingsOpen && !usageOpen && mainPath !== path) {
    setMainPath(path);
    if (path === "/workers") setArchived(false);
  }
  const page = settingsOpen || usageOpen ? mainPath : path;
  if (mode === "marketer" && page === "/ad-library" && !adLibraryWorkspace) {
    return path === page ? null : <Navigate to="/ad-library" replace />;
  }
  return mode === "marketer" ? (
    <MarketingUiContext value={marketingUi}>
      <MarketingSetupHost>
        <AppSidebarLayout
          marketer
          sidebarContent={
            <>
              <div className={backdropVariant ? "min-h-20 shrink-0" : "shrink-0"}>
                <SidebarChromeHeader
                  isElectron={isElectron}
                  brand={
                    <span
                      data-amicited-brand=""
                      className={cn(
                        "ml-[var(--workspace-titlebar-content-left)] inline-flex h-7 items-center text-sm font-medium tracking-tight",
                        backdropVariant ? "text-white" : "text-foreground",
                      )}
                    >
                      <AmICitedMark />
                    </span>
                  }
                />
              </div>
              <IssuesSidebarRow
                active={path.startsWith("/issues")}
                onOpen={() => {
                  setArchived(false);
                  void navigate({ to: "/issues" });
                }}
              />
              <AiVisibilitySidebarRow
                active={path.startsWith("/visibility") || path.startsWith("/prompts")}
                onOpen={() => {
                  setArchived(false);
                  void navigate({ to: "/visibility" });
                }}
              />
              {isElectron && (
                <AdLibrarySidebarRow
                  active={page === "/ad-library"}
                  onOpen={() => {
                    setArchived(false);
                    void navigate({ to: "/ad-library" });
                  }}
                />
              )}
              <AgentsSidebarRow
                active={path === "/agents" || path.startsWith("/agents/")}
                onOpen={() => {
                  setArchived(false);
                  void navigate({ to: "/agents", search: {} });
                }}
              />
              <MarketingHistory archived={archived} setArchived={setArchived} />
              <SidebarFooter>
                <WorkerSidebar />
                <SidebarUpdateArchitectureWarning />
                <SidebarMenu className="flex-row items-center">
                  {[
                    ["Settings", "/settings/general", McpSettingsIcon],
                    ["Connections", "/marketing-settings", PlugZap],
                    ["Usage", "/usage", ChartNoAxesColumnIcon],
                  ].map(([label, href, Icon]) => (
                    <SidebarMenuItem key={String(label)} className="shrink-0">
                      <SidebarMenuButton
                        size="icon"
                        aria-label={String(label)}
                        render={<a href={String(href)} />}
                        onClick={(event) => {
                          event.preventDefault();
                          void navigate({ to: String(href) });
                        }}
                      >
                        {typeof Icon !== "string" && Icon && <Icon />}
                      </SidebarMenuButton>
                    </SidebarMenuItem>
                  ))}
                  <SidebarUpdatePill />
                </SidebarMenu>
              </SidebarFooter>
            </>
          }
        >
          <DomainMigration />
          {settingsOpen && <MarketerSettingsDialog path={path} />}
          {usageOpen && <UsagePage />}
          <MarketerShell
            externalSidebar
            desktop={isElectron}
            headerTitle={
              archived
                ? "Archived chats"
                : page === "/marketing-settings"
                  ? "Connections"
                  : page.startsWith("/visibility") || page.startsWith("/prompts")
                    ? "AI Visibility"
                    : page === "/workers"
                      ? "Background workers"
                      : page === "/ad-library"
                        ? "Ad Library"
                        : path === "/agents" || path.startsWith("/agents/")
                          ? "Agents"
                          : undefined
            }
            mode={mode}
            taskView={taskTarget !== null}
            path={page}
            hash={hash}
            navigate={(path) => {
              setArchived(false);
              void navigate({ to: path });
            }}
          >
            {archived ? (
              <MarketingArchive />
            ) : page === "/visibility" ? (
              <AiVisibilityPage />
            ) : page === "/workers" ? (
              <WorkersPage />
            ) : page === "/ad-library" ? (
              <AdLibraryPage />
            ) : page === "/marketing-settings" ? (
              <ConnectionsHub />
            ) : ["/pull-requests", "/source-control"].includes(page) ? (
              <MarketingHome />
            ) : (
              children
            )}
          </MarketerShell>
        </AppSidebarLayout>
      </MarketingSetupHost>
    </MarketingUiContext>
  ) : (
    children
  );
}
export function MarketerShell(props: ComponentProps<typeof MarketingShell>) {
  const { toggleSidebar, setOpen, setOpenMobile, isMobile } = useSidebar();
  const visible = useSidebarVisibility();
  return (
    <MarketingShell
      {...props}
      sidebar={{
        collapsed: !visible,
        toggle: toggleSidebar,
        expand: () => (isMobile ? setOpenMobile(true) : setOpen(true)),
        control: <SidebarControl marketer />,
      }}
    />
  );
}

export function MarketingHome() {
  const environmentId = usePrimaryEnvironmentId();
  const environment = usePrimaryEnvironment();
  const scratch = useScratchProject();
  const domains = useDomains();
  const newThread = useNewThreadHandler();
  const loadSetup = useAtomCommand(readSetup);
  const [newDomainOpen, setNewDomainOpen] = useState(false);
  const open = useEffectEvent(async () => {
    if (!environmentId) return;
    const setup = await loadSetup({ environmentId, input: undefined });
    if (setup._tag === "Success" && setup.value.lastDomain)
      lastDomains.set(environmentId, setup.value.lastDomain);
    const domain = readDefaultDomain(environmentId);
    if (domain) await newThread(scopeProjectRef(environmentId, ProjectId.make(domain.projectId)));
    else if (scratch.scratchWorkspaceRootFor(environmentId))
      await scratch.startScratchThread(environmentId);
  });
  const [error, setError] = useState("");
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Open the implicit workspace through the existing project service once the environment connects.
  useEffect(() => {
    if (environment?.connection.phase === "connected" && domains.loaded)
      void open().catch(() => setError("Could not open your chat. Please try again."));
  }, [environment?.connection.phase, domains.loaded]);
  if (
    environment?.connection.phase === "connected" &&
    !scratch.scratchWorkspaceRootFor(environmentId) &&
    !domains.rows.length
  )
    return (
      <div className="am-page">
        <NewDomainDialog open={newDomainOpen} onOpenChange={setNewDomainOpen} />
        <Button onClick={() => setNewDomainOpen(true)}>New domain</Button>
      </div>
    );
  return error ? <p role="alert">{error}</p> : <p role="status">Opening your chat…</p>;
}

export function MarketingFirstRun() {
  return (
    <>
      <MarketingSetupHost />
      <MarketingHome />
    </>
  );
}
export function useMarketingTask() {
  const environmentId = usePrimaryEnvironmentId();
  const scratch = useScratchProject();
  const newThread = useNewThreadHandler();
  const settings = usePrimarySettings();
  const allProviders = useEnvironmentProviders();
  const providers = environmentId ? (allProviders.get(environmentId) ?? []) : [];
  const assistant = effectiveMarketingAssistant(settings, providers);
  return {
    startTask: async (prompt: string, sendImmediately = false, report?: unknown) => {
      const open = async (project: Parameters<typeof newThread>[0]) => {
        const draft = await newThread(project, {
          prompt,
          sendImmediately: sendImmediately && Boolean(assistant),
        });
        if (!draft) throw new Error("Could not open your task");
        if (report)
          saveMarketingReport(
            { environmentId: project.environmentId, threadId: draft.threadId },
            report,
          );
      };
      if (!environmentId) throw new Error("Not connected");
      const project = await scratch.openScratchProject(environmentId);
      if (!project) throw new Error("Could not start task");
      await open(scopeProjectRef(project.environmentId, project.id));
    },
  };
}
export function MarketingSubscriptions({
  usageLink = true,
  setup = false,
  onSelected,
  onReadyChange,
  initialDriver,
  destination,
}: {
  destination?: import("@t3tools/contracts").EnvironmentId | null | undefined;
  usageLink?: boolean;
  /** The onboarding step: nothing is saved until Continue, which needs a connected assistant. */
  setup?: boolean;
  initialDriver?: "claudeAgent" | "codex";
  showIntro?: boolean;
  onReadyChange?: (ready: boolean) => void;
  onSelected?: (selection: import("@t3tools/contracts").ModelSelection) => void;
}) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ?? primary;
  const all = useEnvironmentProviders();
  const providers = environmentId ? (all.get(environmentId) ?? []) : [];
  const settings = useEnvironmentSettings(
    EnvironmentId.make(environmentId ?? PRIMARY_LOCAL_ENVIRONMENT_ID),
  );
  const effective = effectiveMarketingAssistant(settings, providers);
  const [driverChoice, setDriverChoice] = useState<"claudeAgent" | "codex" | null>(
    initialDriver ?? null,
  );
  const driver =
    driverChoice ??
    (providers.find((p) => p.instanceId === effective?.instanceId)?.driver === "codex"
      ? "codex"
      : "claudeAgent");
  const provider =
    providers.find((p) => p.driver === driver && getOnboardingProviderState(p) === "ready") ??
    providers.find((p) => p.driver === driver);
  const ready = getOnboardingProviderState(provider) === "ready";
  const selection = provider
    ? effective?.instanceId === provider.instanceId
      ? effective
      : recommendedMarketingAssistant(provider)
    : null;
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const entries = deriveProviderInstanceEntries(providers);
  const reportReady = useEffectEvent((value: boolean) => onReadyChange?.(value));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The setup shell gates Continue on the provider selected inside this shared dialog body.
  useEffect(() => {
    reportReady(ready);
  }, [ready]);
  const choose = async (selection: import("@t3tools/contracts").ModelSelection) => {
    if (!environmentId) return;
    const result = await update({
      environmentId,
      input: { patch: { defaultModelSelection: selection } },
    });
    if (result._tag !== "Success") {
      setError("Could not save your assistant. Please try again.");
      return;
    }
    setError("");
    window.dispatchEvent(
      new CustomEvent("amicited-assistant-selected", { detail: { environmentId, selection } }),
    );
    onSelected?.(selection);
  };
  const saveConnectedChoice = useEffectEvent(
    async (choice: string | null, isReady: boolean, instanceId: string | undefined) => {
      if (!setup && choice && isReady && selection && effective?.instanceId !== instanceId)
        await choose(selection);
    },
  );
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Provider login completes outside React; persist the user's provider choice when it becomes ready.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Login readiness synchronizes the external server setting; save errors are reported after its RPC completes.
    void saveConnectedChoice(driverChoice, ready, provider?.instanceId);
  }, [driverChoice, ready, provider?.instanceId]);
  const traits: TraitsSelectionInput | null =
    provider && selection
      ? {
          provider: provider.driver,
          instanceId: provider.instanceId,
          models: provider.models,
          model: selection.model,
          modelOptions: selection.options,
          planModeEnabled: false,
          onModelOptionsChange: (options) => void choose({ ...selection, options: options ?? [] }),
        }
      : null;
  const effort = describeComposerEffort(traits, "label", "sm");
  const label = driver === "codex" ? "ChatGPT" : "Claude";
  const connectionLabel = (choice: "claudeAgent" | "codex") => {
    const states = providers
      .filter((p) => p.driver === choice)
      .map((p) => getOnboardingProviderState(p));
    return states.includes("ready")
      ? "Connected"
      : states.includes("checking")
        ? "Checking…"
        : "Not connected";
  };
  const choices = (
    <div className="am-assistant-switch" role="radiogroup" aria-label="Assistant">
      {(["claudeAgent", "codex"] as const).map((choice) => (
        <button
          type="button"
          role="radio"
          aria-label={choice === "codex" ? "ChatGPT" : "Claude"}
          aria-checked={choice === driver}
          tabIndex={choice === driver ? 0 : -1}
          disabled={saving}
          key={choice}
          onKeyDown={(event) => {
            if (["ArrowLeft", "ArrowRight", "ArrowUp", "ArrowDown"].includes(event.key)) {
              event.preventDefault();
              const next =
                event.currentTarget.parentElement?.querySelector<HTMLButtonElement>(
                  '[aria-checked="false"]',
                );
              next?.focus();
              next?.click();
            }
          }}
          onClick={() => {
            setDriverChoice(choice);
            if (setup) return;
            const next = providers.find(
              (p) => p.driver === choice && getOnboardingProviderState(p) === "ready",
            );
            if (next)
              void choose(
                effective?.instanceId === next.instanceId
                  ? effective
                  : recommendedMarketingAssistant(next),
              );
          }}
        >
          <ProviderInstanceIcon
            driverKind={ProviderDriverKind.make(choice)}
            displayName={choice === "codex" ? "ChatGPT" : "Claude"}
            iconClassName="size-6"
          />
          {setup && (
            <span>
              {choice === "codex" ? "ChatGPT" : "Claude"}
              <small>{connectionLabel(choice)}</small>
            </span>
          )}
        </button>
      ))}
    </div>
  );
  const connect = environmentId ? (
    <ConnectedAgentsStep
      environmentId={environmentId}
      machineLabel={label}
      marketingDriver={driver}
    />
  ) : (
    <p>Connecting to this computer…</p>
  );
  if (setup)
    return (
      <section data-am="am-assistant-setup" aria-label="Assistant setup">
        {choices}
        {!ready && connect}
        {error && <p role="alert">{error}</p>}
        <Button
          size="xl"
          disabled={!ready || !selection || saving}
          onClick={() => {
            if (!selection) return;
            setSaving(true);
            void choose(selection).finally(() => setSaving(false));
          }}
        >
          {saving ? "Saving…" : ready ? `Continue with ${label}` : "Continue"}{" "}
          <ArrowRight aria-hidden="true" />
        </Button>
      </section>
    );
  return (
    <section className="am-assistant-hero" aria-label="Assistant setup">
      <div className="am-assistant-logo">
        <ProviderInstanceIcon
          driverKind={ProviderDriverKind.make(driver)}
          displayName={label}
          iconClassName="size-14"
        />
        {ready && (
          <span className="am-assistant-ready" aria-label="Ready">
            ✓
          </span>
        )}
      </div>
      <header>
        <h1>{ready ? `${label} is ready` : `Connect ${label}`}</h1>
        <p className="text-sm text-muted-foreground">Your subscription. No API key.</p>
      </header>
      {choices}
      {ready && selection ? (
        <div className="am-assistant-preview" aria-label="Chat preview">
          <span className="text-muted-foreground">Ask anything…</span>
          <div className="am-assistant-preview-controls">
            <ProviderModelPicker
              environmentId={environmentId ?? null}
              activeInstanceId={selection.instanceId}
              model={selection.model}
              lockedProvider={ProviderDriverKind.make(driver)}
              instanceEntries={entries.filter((entry) => entry.driverKind === driver)}
              modelOptionsByInstance={
                new Map(
                  entries.map((entry) => [
                    entry.instanceId,
                    getAppModelOptionsForInstance(settings, entry),
                  ]),
                )
              }
              showTriggerSuffix
              triggerClassName="max-w-full sm:max-w-full"
              triggerSuffix={<span>· {effort.detail ?? "Default"} ▾</span>}
              triggerDetail={effort.detail}
              effortColumn={<ComposerEffortColumn traits={traits} />}
              onInstanceModelChange={(instanceId, model) =>
                void choose({ instanceId, model, options: selection.options ?? [] })
              }
            />
            <span className="am-assistant-hint">← change any time</span>
          </div>
        </div>
      ) : (
        connect
      )}
      {error && <p role="alert">{error}</p>}
      {usageLink && <Link to="/usage">View AI plan usage →</Link>}
    </section>
  );
}
export function MarketingNewTask() {
  return <MarketingHome />;
}

function MarketingHistory({
  archived,
  setArchived,
}: {
  archived: boolean;
  setArchived: (value: boolean) => void;
}) {
  const domains = useDomains();
  const { account } = useAmicitedAccount();
  // Both lists read the primary environment, so their projects share one key space.
  const localProjects = useLocalProjects();
  const sharedHostnames = new Set(
    domains.rows
      .map((row) => row.hostname)
      .filter((hostname, index, all) => all.indexOf(hostname) !== index),
  );
  const workspaceName = (domain: Domain) =>
    sharedHostnames.has(domain.hostname)
      ? (account?.workspaces.find((w) => w.id === domain.workspaceId)?.name ?? domain.workspaceId)
      : undefined;
  const navigate = useNavigate();
  const [newDomainOpen, setNewDomainOpen] = useState(false);
  const [newProjectOpen, setNewProjectOpen] = useState(false);
  const [routeReveal] = useState(() => ({ observedKey: null, pendingKey: null }));
  return (
    <>
      <NewDomainDialog open={newDomainOpen} onOpenChange={setNewDomainOpen} />
      <NewProjectDialog
        open={newProjectOpen}
        onOpenChange={setNewProjectOpen}
        onChooseDomain={() => setNewDomainOpen(true)}
      />
      <ThreadSidebar
        routeReveal={routeReveal}
        allowedProjectKeys={
          new Set(
            [
              ...domains.rows.flatMap(
                (row) => row.chatProjects?.map((project) => project.projectId) ?? [row.projectId],
              ),
              ...localProjects.rows.map((row) => row.projectId),
            ].map((id) => `${domains.environmentId}:${id}`),
          )
        }
        resolveProjectFolders={(groups) => {
          const members = groups.flatMap((group) => group.memberProjects);
          const domainsById = new Map(domains.rows.map((domain) => [domain.projectId, domain]));
          const localIds = new Set(localProjects.rows.map((row) => row.projectId));
          return groups.flatMap((group) =>
            group.memberProjects.flatMap((canonical) => {
              if (canonical.environmentId !== domains.environmentId || canonical.archivedAt)
                return [];
              const domain = domainsById.get(canonical.id);
              if (!domain && !localIds.has(canonical.id)) return [];
              const ids = new Set(
                domain
                  ? (domain.chatProjects?.map((project) => project.projectId) ?? [domain.projectId])
                  : [canonical.id],
              );
              const memberProjects = members.filter(
                (project) => ids.has(project.id) && project.environmentId === domains.environmentId,
              );
              return [
                {
                  ...group,
                  ...canonical,
                  projectKey:
                    group.memberProjects.length === 1
                      ? group.projectKey
                      : canonical.physicalProjectKey,
                  displayName: domain
                    ? [domain.hostname, workspaceName(domain)].filter(Boolean).join(" · ")
                    : canonical.title,
                  workspaceRoot:
                    memberProjects.find((member) => member.id === domain?.chatProjectId)
                      ?.workspaceRoot ?? canonical.workspaceRoot,
                  groupedProjectCount: 1,
                  memberProjects,
                  memberProjectRefs: memberProjects.map((project) =>
                    scopeProjectRef(project.environmentId, project.id),
                  ),
                },
              ];
            }),
          );
        }}
        renderProjectIcon={(group) => {
          const domain = domains.rows.find((row) => row.projectId === group.id);
          return domain ? <DomainIcon domain={domain} group={group} /> : null;
        }}
        projectSearchTerms={(group) => {
          const domain = domains.rows.find((row) => row.projectId === group.id);
          const workspace = account?.workspaces.find((w) => w.id === domain?.workspaceId);
          return [group.title, domain?.brand, workspace?.name].filter((term) => term !== undefined);
        }}
        onNewDomain={() => setNewProjectOpen(true)}
        resolveThreadLocation={(thread) => {
          const folder = domainForChatProject(domains.rows, thread.projectId)?.siteFiles;
          const location = thread.worktreePath ?? folder;
          return location ? location.split(/[\\/]/).filter(Boolean).at(-1) : null;
        }}
        headerActions={
          <>
            <NewTaskPicker
              domains={domains}
              workspaceName={workspaceName}
              onStarted={() => setArchived(false)}
              onAdd={() => {
                setArchived(false);
                setNewDomainOpen(true);
              }}
            />
            <SidebarHeaderIconButton
              label={archived ? "Back to chats" : "Archived"}
              onClick={() => {
                setArchived(!archived);
                void navigate({ to: "/home" });
              }}
            >
              <Archive />
            </SidebarHeaderIconButton>
          </>
        }
        renderProjectFolder={(props) => {
          const domain = domains.rows.find((row) => row.projectId === props.group.id);
          if (domain)
            return (
              <DomainFolderHeader
                {...props}
                domain={domain}
                destination={props.group.environmentId}
              />
            );
          const local = localProjects.rows.find((row) => row.projectId === props.group.id);
          return local ? (
            <LocalProjectFolderHeader
              {...props}
              project={local}
              destination={props.group.environmentId}
            />
          ) : null;
        }}
      />
    </>
  );
}

function MarketingArchive() {
  const environmentIds = useConnectedEnvironmentIds();
  const { snapshots } = useArchivedThreadSnapshots(environmentIds);
  const { unarchiveThread, confirmAndDeleteThread } = useThreadActions();
  const threads = snapshots.flatMap(({ environmentId, snapshot }) =>
    snapshot.threads.map((thread) => presentThreadShell(environmentId, thread)),
  );
  const act = async (operation: Promise<{ _tag: string }>) => {
    if ((await operation)._tag === "Failure")
      toastManager.add({ type: "error", title: "Could not update chat. Please try again." });
  };
  return (
    <>
      <p className="mb-4 text-sm text-muted-foreground">
        Archived chats stay here until you restore or delete them.
      </p>
      {threads.length ? (
        <SettingsGroup>
          {threads.map((thread) => {
            const ref = scopeThreadRef(thread.environmentId, thread.id);
            return (
              <SettingsRow
                key={thread.environmentId + thread.id}
                title={thread.title}
                description={<RelativeTime timestamp={thread.updatedAt} />}
                control={
                  <div className="flex gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => void act(unarchiveThread(ref))}
                    >
                      Restore
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      onClick={() =>
                        void act(
                          confirmAndDeleteThread(ref, { forceConfirm: true, marketer: true }),
                        )
                      }
                    >
                      Delete
                    </Button>
                  </div>
                }
              />
            );
          })}
        </SettingsGroup>
      ) : (
        <p>No archived chats</p>
      )}
    </>
  );
}
