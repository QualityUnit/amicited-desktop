import { DomainName } from "~/amicited/DomainLogo";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles own these classes. */
import { domainByProject } from "@amicited/cloud-client/domainModel";
import { useNavigate } from "@tanstack/react-router";
import { availableEngines, supportedEngines } from "@amicited/cloud-client/tracking";
import { ConnectAiAppsGrid, useConnections } from "./amicited/amicitedConnections";
import { useFirstCheckChat } from "./amicited/amicitedTracking";
import { Spotlight } from "./amicited/Spotlight";
import { SetupCloudTracking } from "./amicited/SetupCloudTracking";
import { SetupLayout } from "./amicited/SetupLayout";
import { SetupTrackingPrompts } from "./amicited/SetupTrackingPrompts";
import {
  OlderWebsites,
  useAmicitedAccount,
  useSelectAmicitedWorkspace,
} from "./amicited/amicitedAccount";
import {
  AddWebsiteButton,
  WebsiteGroup,
  WebsiteMatchContext,
  WorkspacePicker,
  useWebsiteLists,
} from "./amicited/SetupWebsitePicker";
import { effectiveMarketingAssistant } from "./marketingAssistant";
import { AmICitedLoader } from "@amicited/ui-marketing";
import { WindowDragStrip } from "./amicited/WindowDragStrip";
import { usePrimarySettings } from "./hooks/useSettings";
import { lastDomains } from "./marketingDomainStore";
import { useThreadRouteTarget } from "./hooks/useThreadRouteTarget";
import { useThreadShell } from "./state/entities";
import { useComposerDraftStore } from "./composerDraftStore";
import { useEffect, useEffectEvent, useState } from "react";
import { useAtom, useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import { ArrowRight } from "lucide-react";
import { Input } from "./components/ui/input";
import type { ModelSelection } from "@t3tools/contracts";
import type { CloudWebsite } from "@amicited/cloud-client/rpc";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import {
  DOMAIN_PAGE_SIZE,
  shouldShowSetup,
  setupAfterWebsite,
  setupCountry,
} from "@amicited/cloud-client/setup";
import { connectionAtomRuntime } from "./connection/runtime";
import { useAtomCommand } from "./state/use-atom-command";
import {
  usePrimaryEnvironmentId,
  useEnvironment,
  useEnvironmentProviders,
} from "./state/environments";
import { useDomains, NewDomainDialog } from "./marketingDomains";
import { MarketingSubscriptions } from "./marketing";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "./components/ui/dialog";
import { Button } from "./components/ui/button";
import { ProviderInstanceIcon } from "./components/chat/ProviderInstanceIcon";
const configureDomain = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.configure",
  label: "setup:configure-domain",
});
const listCloudPrompts = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.listCloudPrompts",
  label: "setup:cloud-prompts",
});
export const readSetup = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.setup.read",
  label: "setup:read",
});
const writeSetup = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.setup.write",
  label: "setup:write",
});
export function AssistantSetupDialog({
  open,
  onOpenChange,
  onSelected,
  confirmDefault = false,
  destination,
}: {
  destination?: import("@t3tools/contracts").EnvironmentId | null | undefined;
  open: boolean;
  confirmDefault?: boolean;
  onOpenChange(value: boolean): void;
  onSelected?: (selection: ModelSelection) => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogPopup
        className="max-w-2xl"
        data-am={confirmDefault ? "am-setup-assistant" : undefined}
      >
        <DialogHeader className="sr-only">
          <DialogTitle>Choose your assistant</DialogTitle>
          <DialogDescription>Connect the subscription you already use.</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <MarketingSubscriptions
            destination={destination}
            usageLink={false}
            confirmDefault={confirmDefault}
            {...(onSelected ? { onSelected } : {})}
          />
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
// Navigating from /welcome to the workspace can remount setup. Keep prompt text in memory only.
const pendingChecks = Atom.family((_scope: string) =>
  Atom.make<{
    projectId: string;
    country: string;
    prompts: readonly string[];
  } | null>(null).pipe(Atom.setIdleTTL(60_000)),
);

export function MarketingSetupHost({ children }: { children?: import("react").ReactNode }) {
  const { account, current, environmentId } = useAmicitedAccount();
  const scope = `${environmentId}:${account?.accountWide ? current?.email : current?.id}`;
  return (
    <WorkspaceSetup key={scope} scope={scope}>
      {children}
    </WorkspaceSetup>
  );
}
function WorkspaceSetup({
  children,
  scope,
}: {
  children?: import("react").ReactNode;
  scope: string;
}) {
  const [checked, setChecked] = useAtom(pendingChecks(scope));
  const domains = useDomains();
  const { account, current } = useAmicitedAccount();
  const connections = useConnections();
  const readPrompts = useAtomCommand(listCloudPrompts);
  const [selectedWebsite, setSelectedWebsite] = useState<CloudWebsite | undefined>();
  const [country, setCountry] = useState<string>();
  const [suggestFor, setSuggestFor] = useState<string>();
  const [domainReady, setDomainReady] = useState(false);
  const [addingWebsite, setAddingWebsite] = useState<{ workspaceId: string } | null>(null);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string | null>(null);
  const [selectingWorkspace, setSelectingWorkspace] = useState(false);
  const [websiteQuery, setWebsiteQuery] = useState("");
  const [olderCount, setOlderCount] = useState<number | null>(null);
  const [cloudPrompts, setCloudPrompts] = useState<readonly string[]>([]);
  const [localSetup, setLocalSetup] = useState(false);
  const [excludedEngines, setExcludedEngines] = useState<string[]>([]);
  const environmentId = usePrimaryEnvironmentId();
  const { canSelect, selectWorkspace: chooseWorkspace } = useSelectAmicitedWorkspace(environmentId);
  const canRegister = useAtomValue(configureDomain.permissionAtom(environmentId));
  const providers = useEnvironmentProviders();
  const settings = usePrimarySettings();
  const availableProviders = environmentId ? (providers.get(environmentId) ?? []) : [];
  const setupModel = effectiveMarketingAssistant(settings, availableProviders);
  const phase = useEnvironment(environmentId)?.connection.phase;
  const load = useAtomCommand(readSetup);
  const save = useAtomCommand(writeSetup);
  const createThread = useFirstCheckChat(settings);
  const navigate = useNavigate();
  const [step, setStep] = useState<"website" | "cloud" | "apps" | "prompts" | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [finished, setFinished] = useState<boolean | null>(null);
  const route = useThreadRouteTarget();
  const thread = useThreadShell(route?.kind === "server" ? route.threadRef : null);
  const draft = useComposerDraftStore((s) =>
    route?.kind === "draft" ? s.getDraftSession(route.draftId) : null,
  );
  const activeProject = thread?.projectId ?? draft?.projectId;
  const [assistant, setAssistant] = useState(false);
  const [error, setError] = useState("");
  const [setupDomainId, setSetupDomainId] = useState<string | null>(null);

  // Each website's plan comes from its own workspace.
  const workspaceOf = (projectId: string | null | undefined) => {
    const website = domainByProject(domains.rows, projectId ?? undefined) ?? domains.rows.at(-1);
    return account?.workspaces.find((w) => w.id === website?.workspaceId) ?? current;
  };
  const stepAfterWebsite = (projectId: string | null | undefined) => {
    const site = domainByProject(domains.rows, projectId ?? undefined) ?? domains.rows.at(-1);
    return setupAfterWebsite(account?.accountWide === true, site?.domainId);
  };
  const initialStep = useEffectEvent(stepAfterWebsite);
  const runAgain = useEffectEvent(() => {
    setDismissed(false);
    const selected = environmentId && lastDomains.get(environmentId);
    setSetupDomainId(selected || null);
    setStep(selected ? stepAfterWebsite(selected) : "website");
  });
  const saveSetup = useEffectEvent(save);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist the last viewed domain in the environment so New chat survives client profile resets.
  useEffect(() => {
    const activeDomain = domainByProject(domains.rows, activeProject);
    if (!environmentId || finished === null || !activeDomain) return;
    lastDomains.set(environmentId, activeDomain.projectId);
    void saveSetup({
      environmentId,
      input: { finished, trackingOffered: finished, lastDomain: activeDomain.projectId },
    });
  }, [environmentId, finished, activeProject, domains.rows]);
  const domain = domainByProject(domains.rows, setupDomainId ?? undefined) ?? domains.rows.at(-1);
  const domainWorkspace = workspaceOf(domain?.projectId);
  const workspaces = current
    ? [current, ...(account?.workspaces ?? []).filter((workspace) => workspace.id !== current.id)]
    : [];
  const grouped = workspaces.length <= 5;
  const selectedWorkspace = workspaces.find((workspace) => workspace.id === selectedWorkspaceId);
  const visibleWorkspaces = grouped ? workspaces : selectedWorkspace ? [selectedWorkspace] : [];
  const { lists, retry, loadMore } = useWebsiteLists(
    environmentId,
    step === "website" && !addingWebsite ? visibleWorkspaces.map((workspace) => workspace.id) : [],
    { refreshPlanOnShow: true, query: websiteQuery },
  );
  const matches = workspaces.flatMap((workspace) => {
    const result = lists.get(workspace.id);
    return result?.state === "loaded"
      ? result.websites.map((website) => ({ website, workspaceName: workspace.name }))
      : [];
  });
  const openingWorkspace = selectedWorkspaceId !== null && !selectedWorkspace;
  const showWorkspacePicker = !grouped && !selectedWorkspaceId && !addingWebsite;
  const allEmpty =
    grouped &&
    workspaces.length > 0 &&
    workspaces.every((workspace) => {
      const result = lists.get(workspace.id);
      return result?.state === "loaded" && result.total === 0;
    });
  const searchable =
    !!websiteQuery ||
    visibleWorkspaces.some((workspace) => {
      const result = lists.get(workspace.id);
      return result?.state === "loaded" && result.total > DOMAIN_PAGE_SIZE;
    });
  const showAddWebsite = Boolean(
    selectedWebsite || addingWebsite || (allEmpty && olderCount === 0),
  );
  const pickWebsite = (website: CloudWebsite) => {
    setError("");
    setSelectedWebsite(website);
  };
  const selectWorkspace = async (workspaceId: string) => {
    if (selectingWorkspace || !canSelect) return;
    setError("");
    setSelectingWorkspace(true);
    const selected = await chooseWorkspace(workspaceId);
    setSelectingWorkspace(false);
    if (!selected) {
      setError("Could not open this workspace. Please try again.");
      return;
    }
    setSelectedWorkspaceId(workspaceId);
    setWebsiteQuery("");
  };

  const loadSetup = useEffectEvent(load);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- First-run completion is read from the environment-owned AmICited store.
  useEffect(() => {
    if (!environmentId || !current?.id || phase !== "connected" || !domains.loaded) return;
    let active = true;
    void loadSetup({ environmentId, input: undefined }).then((result) => {
      if (active && result._tag === "Success") {
        setFinished(result.value.finished && result.value.trackingOffered === true);
        if (result.value.lastDomain) {
          lastDomains.set(environmentId, result.value.lastDomain);
          setSetupDomainId((previous) => previous ?? result.value.lastDomain ?? null);
        }
        if (
          !dismissed &&
          shouldShowSetup(
            true,
            domains.rows.length,
            result.value.finished && result.value.trackingOffered === true,
          )
        ) {
          const next = domains.rows.length ? initialStep(result.value.lastDomain) : "website";
          setStep((current) => current ?? next);
        }
      }
    });
    return () => {
      active = false;
    };
  }, [environmentId, current?.id, phase, domains.loaded, domains.rows.length, dismissed]);

  const completeWebsite = (projectId: string, savedDomainId?: string) => {
    const website = selectedWebsite;
    setSelectedWebsite(undefined);
    setAddingWebsite(null);
    setCloudPrompts([]);
    setSetupDomainId(projectId);
    const cloudId =
      savedDomainId ?? website?.domainId ?? domainByProject(domains.rows, projectId)?.domainId;
    const next = setupAfterWebsite(account?.accountWide === true, cloudId);
    setSuggestFor(next === "cloud" ? projectId : undefined);
    setStep(next);
    if (environmentId) {
      lastDomains.set(environmentId, projectId);
      void save({
        environmentId,
        input: {
          finished: finished ?? false,
          trackingOffered: finished ?? false,
          lastDomain: projectId,
        },
      });
    }
    if (next === "apps" && website?.domainId && environmentId) {
      void readPrompts({
        environmentId,
        input: { workspaceId: website.workspaceId, domainId: website.domainId },
      })
        .then((result) => {
          if (result._tag === "Success") setCloudPrompts(result.value);
        })
        .catch(() => {});
    }
  };
  const finish = async (
    config?: import("@amicited/cloud-client/tracking").TrackingConfig,
    cloudPrompts?: readonly string[],
  ) => {
    if (!environmentId || !domain || !domainWorkspace || domainWorkspace.sessionEnded) return;
    const threadModel = setupModel ?? settings.textGenerationModelSelection;
    const threadId = config ? await createThread(domain.projectId, threadModel, config) : null;
    if (config && !threadId) {
      setError("Could not open your first check chat. Please try again.");
      return;
    }
    if (localSetup) {
      if (threadId)
        await navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
      else
        await navigate({ to: "/visibility", search: { site: domain.projectId, tab: "dashboard" } });
      setLocalSetup(false);
      setStep(null);
      return;
    }
    const result = await save({
      environmentId,
      input: {
        finished: true,
        trackingOffered: true,
        ...(!finished ? { automaticCloudAudit: false } : {}),
        lastDomain: domain.projectId,
      },
    });
    if (result._tag !== "Success") {
      setError("Could not save setup. Please try again.");
      return;
    }
    if (cloudPrompts) {
      setChecked({
        projectId: domain.projectId,
        country: country ?? setupCountry(domain.hostname),
        prompts: cloudPrompts,
      });
    }
    // Mounting Home while the thread route loads opens a draft over the first check.
    if (threadId)
      await navigate({ to: "/$environmentId/$threadId", params: { environmentId, threadId } });
    else await navigate({ to: "/home" });
    setFinished(true);
    setStep(null);
  };
  const back = () => {
    setError("");
    if (step === "apps" && localSetup) {
      setLocalSetup(false);
      setStep(null);
    } else if (step !== "website") {
      setStep(step === "prompts" ? "apps" : "website");
    } else if (selectedWebsite || addingWebsite) {
      setSelectedWebsite(undefined);
      setAddingWebsite(null);
      setDomainReady(false);
    } else if (selectedWorkspaceId) {
      setSelectedWorkspaceId(null);
      setWebsiteQuery("");
    } else {
      setDismissed(true);
      setStep(null);
    }
  };
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (
      !step ||
      step === "cloud" ||
      event.key !== "Escape" ||
      event.defaultPrevented ||
      event.isComposing ||
      event.repeat ||
      document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
    )
      return;
    event.preventDefault();
    back();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Composer and Settings invoke the shared assistant/setup dialogs through shell events.
  useEffect(() => {
    const setup = () => setAssistant(true);
    const again = () => runAgain();
    window.addEventListener("keydown", escape);
    window.addEventListener("amicited-assistant-setup", setup);
    window.addEventListener("amicited-run-setup", again);
    return () => {
      window.removeEventListener("keydown", escape);
      window.removeEventListener("amicited-assistant-setup", setup);
      window.removeEventListener("amicited-run-setup", again);
    };
  }, []);
  if (finished === null && domains.rows.length === 0)
    return (
      <main data-am="am-setup-loading">
        <WindowDragStrip />
        <AmICitedLoader label="Loading your workspace…" />
      </main>
    );
  if (!step) {
    return (
      <>
        {children}
        {children && environmentId && finished !== null && (
          <Spotlight
            check={
              checked
                ? {
                    projectId: checked.projectId,
                    country: checked.country,
                    count: checked.prompts.length,
                    dismiss: () => setChecked(null),
                    start: () => {
                      setSetupDomainId(checked.projectId);
                      setCloudPrompts(checked.prompts);
                      setExcludedEngines([]);
                      setLocalSetup(true);
                      setStep("apps");
                    },
                  }
                : undefined
            }
          />
        )}
        <AssistantSetupDialog open={assistant} onOpenChange={setAssistant} />
      </>
    );
  }
  if (step === "website" && current && showAddWebsite && !selectedWebsite) {
    return (
      <WebsiteMatchContext.Provider
        value={{ matches, onPick: pickWebsite, disabled: !canRegister }}
      >
        <NewDomainDialog
          open
          inline
          {...(addingWebsite ? { workspaceId: addingWebsite.workspaceId } : {})}
          onOpenChange={() => {}}
          onCreated={completeWebsite}
          websiteSetup={{
            back,
            ...(account?.accountWide ? { market: { country, setCountry } } : {}),
            backLabel: addingWebsite || selectedWorkspaceId ? "Back" : "Back to app",
            extra: (
              <>
                {error && <p role="alert">{error}</p>}
                {domains.rows.length > 0 && (
                  <section>
                    <h2>Pick a website</h2>
                    {domains.rows.map((row) => (
                      <Button
                        key={`${current.id}:${row.hostname}`}
                        variant="outline"
                        onClick={() => completeWebsite(row.projectId)}
                      >
                        <DomainName hostname={row.hostname} />
                      </Button>
                    ))}
                  </section>
                )}
              </>
            ),
          }}
        />
      </WebsiteMatchContext.Provider>
    );
  }
  const provider = availableProviders.find((p) => p.instanceId === setupModel?.instanceId);
  const label =
    provider?.driver === "codex"
      ? "ChatGPT"
      : provider?.driver === "claudeAgent"
        ? "Claude"
        : (provider?.displayName ?? provider?.driver);
  const assistantChoice = (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border p-3">
      <div>
        <p className="text-sm font-medium">Default assistant</p>
        <p className="text-sm text-muted-foreground">For chats and website audits</p>
      </div>
      <Button variant="outline" type="button" onClick={() => setAssistant(true)}>
        {provider && label ? (
          <>
            <ProviderInstanceIcon
              driverKind={provider.driver}
              displayName={label}
              iconClassName="size-4"
            />
            {label} · Change
          </>
        ) : (
          "Choose assistant"
        )}
      </Button>
      <AssistantSetupDialog
        open={assistant}
        confirmDefault
        onOpenChange={setAssistant}
        onSelected={() => setAssistant(false)}
      />
    </div>
  );
  if (step === "cloud" && domain && environmentId) {
    return (
      <SetupCloudTracking
        key={domain.projectId}
        domain={domain}
        environmentId={environmentId}
        back={back}
        saveError={error}
        assistant={{ ready: !!setupModel, control: assistantChoice }}
        country={country ?? setupCountry(domain.hostname)}
        suggest={domain.projectId === suggestFor}
        finish={(prompts) => finish(undefined, prompts)}
      />
    );
  }
  if (step === "cloud")
    return (
      <main data-am="am-setup-loading">
        <WindowDragStrip />
        <AmICitedLoader label="Loading your website…" />
      </main>
    );
  const titles = {
    website: selectedWebsite ? (
      <>
        Set up <DomainName hostname={selectedWebsite.hostname} />
      </>
    ) : showWorkspacePicker ? (
      "Pick a workspace"
    ) : (
      "Pick a website"
    ),
    apps: localSetup ? "Choose AI apps for daily checks" : "Connect your AI apps",
    prompts: localSetup ? "Daily checks on this computer" : "Review your prompts",
  };
  const summaries = {
    website:
      !showAddWebsite && selectedWorkspace
        ? `${selectedWorkspace.name} · ${selectedWorkspace.plan}`
        : undefined,
    apps: "These apps use separate browser sign-ins from your default assistant. You can also use Gemini and AI Overviews as a guest.",
    prompts: undefined,
  };
  const engines = availableEngines(connections.snapshot.connections).filter(
    (engine) => !excludedEngines.includes(engine),
  );
  return (
    <SetupLayout
      step={step}
      localSetup={localSetup}
      cloud={step === "website" && account?.accountWide === true}
      title={titles[step]}
      back={back}
      backLabel={
        (localSetup && step === "apps") ||
        (step === "website" && !selectedWebsite && !addingWebsite && !selectedWorkspaceId)
          ? "Back to app"
          : "Back"
      }
      summary={summaries[step]}
    >
      {step === "website" && current && (
        <div className="am-website-picker-body">
          {showWorkspacePicker && (
            <WorkspacePicker
              workspaces={workspaces}
              onSelect={selectWorkspace}
              disabled={selectingWorkspace || !canSelect}
            />
          )}
          {(selectingWorkspace || openingWorkspace) && <p role="status">Opening workspace…</p>}
          {!showAddWebsite && searchable && (
            <Input
              aria-label="Search websites"
              placeholder="Search websites"
              value={websiteQuery}
              onChange={(event) => setWebsiteQuery(event.target.value)}
            />
          )}
          {!showAddWebsite &&
            visibleWorkspaces.map((workspace) => (
              <WebsiteGroup
                key={workspace.id}
                workspace={workspace}
                result={lists.get(workspace.id)}
                grouped={grouped}
                pickDisabled={!canRegister}
                onPick={pickWebsite}
                onRetry={() => void retry(workspace.id, true)}
                onLoadMore={() => void loadMore(workspace.id)}
              />
            ))}
          {grouped && (
            <div hidden={showAddWebsite || olderCount === 0}>
              <OlderWebsites onCount={setOlderCount} onComplete={completeWebsite} />
            </div>
          )}
          {selectedWebsite ? (
            <WebsiteMatchContext.Provider
              value={{ matches, onPick: pickWebsite, disabled: !canRegister }}
            >
              <NewDomainDialog
                key={selectedWebsite.hostname}
                open
                inline
                cloudDomain={selectedWebsite}
                editing={domains.rows.find(
                  (row) =>
                    row.hostname === selectedWebsite.hostname &&
                    row.domainId === selectedWebsite.domainId,
                )!}
                onBack={() => {
                  setSelectedWebsite(undefined);
                  setDomainReady(false);
                }}
                onOpenChange={() => {}}
                onReadyChange={setDomainReady}
                onCreated={completeWebsite}
              />
            </WebsiteMatchContext.Provider>
          ) : (
            !showWorkspacePicker &&
            !openingWorkspace &&
            (selectedWorkspace ?? current).canCreateDomains !== false && (
              <AddWebsiteButton
                disabled={!canRegister}
                onClick={() => setAddingWebsite({ workspaceId: (selectedWorkspace ?? current).id })}
              />
            )
          )}
        </div>
      )}
      {step === "apps" && !localSetup && assistantChoice}
      {step === "apps" && (
        <ConnectAiAppsGrid
          excluded={excludedEngines}
          onToggle={(engine) =>
            setExcludedEngines((rows) =>
              rows.includes(engine) ? rows.filter((row) => row !== engine) : [...rows, engine],
            )
          }
        />
      )}
      {step === "prompts" && domain && environmentId && (
        <SetupTrackingPrompts
          key={domain.projectId}
          domain={domain}
          destination={environmentId}
          engines={engines}
          cloudPrompts={cloudPrompts}
          onComplete={finish}
        />
      )}
      {error && <p role="alert">{error}</p>}
      {step === "website" && selectedWebsite && (
        <Button size="xl" type="submit" form="amicited-onboarding-domain" disabled={!domainReady}>
          Continue <ArrowRight aria-hidden="true" />
        </Button>
      )}
      {step === "apps" && (
        <footer data-am="am-setup-submit">
          <Button
            size="xl"
            disabled={!connections.loaded || engines.length === 0}
            onClick={() => setStep("prompts")}
          >
            Continue <ArrowRight aria-hidden="true" />
          </Button>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">
              {engines.length} of {supportedEngines.length} selected
            </span>
            <Button variant="ghost" onClick={localSetup ? back : () => void finish()}>
              Set up tracking later
            </Button>
          </div>
        </footer>
      )}
    </SetupLayout>
  );
}
