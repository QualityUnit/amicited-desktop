/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles own these classes. */
import { CmsGrid, CmsIcon } from "@amicited/ui-marketing";
import { desktopLocalBackendId } from "./connection/desktopLocal";
import { readPrimaryEnvironmentTarget } from "./environments/primary/target";
import { useEnvironment } from "./state/environments";
import { Tooltip, TooltipTrigger, TooltipPopup } from "./components/ui/tooltip";
import { cn, newProjectId } from "./lib/utils";
import { cmsLabel, type Cms } from "@amicited/cloud-client/domainModel";
import { sourceControlEnvironment } from "./state/sourceControl";
import { useProjectClone, silenceProjectCloneToasts } from "./state/projectClones";
import { useServerConfigs } from "./state/entities";
import { useSubscriptionRefresh, openCloudSubscription } from "./amicitedSubscription";
import { CloudDisclosure } from "./rpc/amicitedApprovals";
import { useAtomValue } from "@effect/atom-react";
import { SidebarProjectFolderHeader } from "./components/sidebar/SidebarProjectFolderHeader";
import { DomainConnectionWarning, AmicitedConnectPanel } from "@amicited/ui-cloud";
import {
  useEffect,
  useId,
  useRef,
  useEffectEvent,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import type { Domain } from "@amicited/cloud-client/domains";
import { guessBrandName, normalizeDomain } from "@amicited/cloud-client/domainModel";
import type { Connection } from "@amicited/cloud-client/model";
import {
  squashAtomCommandFailure,
  createEnvironmentRpcCommand,
} from "@t3tools/client-runtime/state/runtime";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { PRIMARY_LOCAL_ENVIRONMENT_ID, ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { readBrand } from "@amicited/ui-marketing";
import { connectionAtomRuntime } from "./connection/runtime";
import { useOrchestrationCommand } from "./state/use-orchestration-command";
import { useAtomCommand } from "./state/use-atom-command";
import { usePrimaryEnvironmentId } from "./state/environments";
import { useProject, useProjects } from "./state/entities";
import { createLocalApi } from "./localApi";
import { projectEnvironment } from "./state/projects";
import { useNewThreadHandler } from "./hooks/useHandleNewThread";
import { Menu, MenuTrigger, MenuPopup, MenuItem } from "./components/ui/menu";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import {
  CheckIcon,
  ChevronRight,
  FolderOpen,
  Globe,
  LockIcon,
  MinusIcon,
  PlusIcon,
  SearchIcon,
  MoreHorizontal,
} from "lucide-react";
import { ProjectFavicon } from "./components/ProjectFavicon";
import { DomainLogo, DomainName } from "./amicited/DomainLogo";
import { Button } from "./components/ui/button";
import { Spinner } from "./components/ui/spinner";
import { observeIntersection } from "./lib/observeIntersection";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "./components/ui/collapsible";
import {
  AlreadyElsewhereNotice,
  WorkspaceSelect,
  useWebsiteLists,
} from "./amicited/SetupWebsitePicker";
import { WebsiteSetup, type WebsiteSetupOptions } from "./amicited/WebsiteSetup";
import { useAmicitedAccount } from "./amicited/amicitedAccount";
import {
  canStartOnDesktop,
  domainCreationBlock,
  domainCreationMessage,
} from "@amicited/cloud-client/setup";
import type { BrandProfile, CloudWebsite } from "@amicited/cloud-client/rpc";
import { Textarea } from "./components/ui/textarea";
import { Badge } from "./components/ui/badge";
import { Skeleton } from "./components/ui/skeleton";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import {
  Dialog,
  DialogPopup,
  DialogTitle,
  DialogFooter,
  DialogHeader,
  DialogPanel,
} from "./components/ui/dialog";
import { toastManager } from "./components/ui/toast";
import { SettingsGroup } from "./components/settings/SettingsGroup";
import { SettingsRow, SettingsSection } from "./components/settings/settingsLayout";
import { SettingsScopeProvider } from "./components/settings/SettingsScopeContext";
import { ProjectDefaultsSettings } from "./components/settings/ProjectDefaultsSettings";
import { useSettingsProjectGroups } from "./components/settings/useSettingsProjectGroups";
const list = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.list",
  label: "domains:list",
});
const inspect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.inspect",
  label: "domains:inspect",
});
const save = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.save",
  label: "domains:save",
});
const detectPlatformCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.detectPlatform",
  label: "domains:detectPlatform",
});
const configure = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.configure",
  label: "domains:configure",
});
const statusCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.status",
  label: "domains:status",
});
const reuseCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.reuse",
  label: "domains:reuse",
});
const connectionCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.connection",
  label: "domains:connection",
});
export { readDomain } from "./marketingDomainStore";
import { cache, listeners, empty, subscribe, publish, readFailures } from "./marketingDomainStore";
export function useDomains(destination?: EnvironmentId | null) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ?? primary;
  const read = useAtomCommand(list);
  const environment = useEnvironment(environmentId);
  const phase = environment?.connection.phase;
  const readFailed = useSyncExternalStore(subscribe, () =>
    Boolean(environmentId && readFailures.has(environmentId)),
  );
  const loaded = useSyncExternalStore(subscribe, () =>
    Boolean(environmentId && cache.has(environmentId)),
  );
  const rows = useSyncExternalStore(subscribe, () =>
    environmentId ? (cache.get(environmentId) ?? empty) : empty,
  );
  const refresh = useEffectEvent(async () => {
    if (!environmentId) return;
    const result = await read({ environmentId, input: undefined });
    if (result._tag === "Success") readFailures.delete(environmentId);
    else readFailures.add(environmentId);
    listeners.forEach((listener) => listener());
    if (result._tag === "Success") publish(environmentId, result.value);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Metadata is read from the connected environment.
  useEffect(() => {
    if (environmentId && phase === "connected") void refresh();
  }, [environmentId, phase]);
  return {
    rows,
    environmentId,
    refresh,
    readFailed,
    loaded,
  };
}
/** The desktop backend whose native folder picker can choose folders on this environment. */
export function useDesktopFolderBackend(environmentId: EnvironmentId | null | undefined) {
  const environment = useEnvironment(environmentId ?? null);
  return environment && window.desktopBridge
    ? (desktopLocalBackendId(environment.entry.target) ??
        (environment.entry.target._tag === "PrimaryConnectionTarget" &&
        readPrimaryEnvironmentTarget().source === "desktop-managed"
          ? PRIMARY_LOCAL_ENVIRONMENT_ID
          : null))
    : null;
}

export function displayFolder(path: string) {
  const homePath = path.replace(/^(?:\/Users\/[^/]+|\/home\/[^/]+)(?=\/|$)/, "~");
  return homePath.length > 64 ? `${homePath.slice(0, 24)}…${homePath.slice(-36)}` : homePath;
}
const emptyBrandProfile: BrandProfile = { voice: "", audience: "", facts: "", avoid: "" };
const profileFields = [
  ["voice", "Voice"],
  ["audience", "Audience"],
  ["facts", "Facts to use"],
  ["avoid", "Claims to avoid"],
] as const;

function DomainSection({
  label,
  summary,
  open,
  locked,
  onOpenChange,
  children,
}: {
  label: string;
  summary: string;
  open: boolean;
  locked: boolean;
  onOpenChange(open: boolean): void;
  children: ReactNode;
}) {
  return (
    <Collapsible open={open} onOpenChange={onOpenChange}>
      <CollapsibleTrigger disabled={locked}>
        <ChevronRight aria-hidden="true" />
        <span>{label}</span>
        <span className="am-domain-options-summary">{summary}</span>
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>
        <div className="am-domain-options-body">{children}</div>
      </CollapsiblePanel>
    </Collapsible>
  );
}

type NewDomainFormProps = {
  websiteSetup?: WebsiteSetupOptions;
  onReadyChange?: (ready: boolean) => void;
  inline?: boolean;
  initialWebsite?: string;
  cloudDomain?: CloudWebsite | undefined;
  onBack?: () => void;
  onCreated?: (projectId: string, domainId?: string) => void;
  editing?: Domain;
  /** The workspace a new domain goes to; the user can pick another one. */
  workspaceId?: string;
  destination?: EnvironmentId | null | undefined;
  open: boolean;
  onOpenChange(value: boolean): void;
};

type AccountWorkspace = NonNullable<ReturnType<typeof useAmicitedAccount>["current"]>;

export function NewDomainDialog(props: NewDomainFormProps) {
  const { account, current, environmentId } = useAmicitedAccount(props.destination);
  const [picked, setPicked] = useState<{ id: string; name: string }>();
  const workspaces = account?.workspaces ?? [];
  // A domain stays in its own workspace; only a new one can go to any workspace.
  const fixed = props.editing?.workspaceId ?? props.cloudDomain?.workspaceId;
  const workspace =
    workspaces.find((w) => w.id === (fixed ?? picked?.id ?? props.workspaceId)) ??
    (fixed || picked ? undefined : current);
  return (
    <NewDomainForm
      key={environmentId}
      {...props}
      onOpenChange={(value) => {
        if (!value) setPicked(undefined);
        props.onOpenChange(value);
      }}
      workspace={workspace}
      // A workspace found by search joins the account once its domains load.
      pendingWorkspace={workspace ? undefined : picked}
      workspaces={fixed ? [] : workspaces}
      onWorkspaceChange={setPicked}
    />
  );
}

function NewDomainForm({
  open,
  onOpenChange,
  destination,
  editing,
  onCreated,
  inline = false,
  websiteSetup,
  initialWebsite = "",
  cloudDomain,
  onBack,
  onReadyChange,
  workspace: current,
  pendingWorkspace,
  workspaces,
  onWorkspaceChange,
}: NewDomainFormProps & {
  workspace: AccountWorkspace | undefined;
  pendingWorkspace: { id: string; name: string } | undefined;
  workspaces: readonly AccountWorkspace[];
  onWorkspaceChange(workspace: { id: string; name: string }): void;
}) {
  const { environmentId, refresh, rows: registeredDomains, loaded } = useDomains(destination);
  const projects = useProjects();
  const desktopBackend = useDesktopFolderBackend(environmentId);
  const desktopFolderPicker = desktopBackend !== null;
  const startClone = useAtomCommand(sourceControlEnvironment.startProjectClone);
  const retryClone = useAtomCommand(sourceControlEnvironment.retryProjectClone);
  const cancelClone = useAtomCommand(sourceControlEnvironment.cancelProjectClone);
  const inspectFolder = useAtomCommand(inspect);
  const detectPlatform = useAtomCommand(detectPlatformCommand);
  const configs = useServerConfigs();
  const [brandProfile, setBrandProfile] = useState(editing?.brandProfile ?? emptyBrandProfile);
  const savedCms = editing?.cms && editing.cms !== "unknown" ? editing.cms : null;
  const [chosenCms, setChosenCms] = useState<Cms | null>(savedCms);
  const [detected, setDetected] = useState<Readonly<Record<string, Cms>>>({});
  const [platformOpen, setPlatformOpen] = useState(false);
  const [siteFiles, setSiteFiles] = useState(editing?.siteFiles ?? "");
  const [query, setQuery] = useState("");
  const catalogId = current?.id ?? pendingWorkspace?.id;
  const { lists, retry, loadMore } = useWebsiteLists(
    environmentId,
    open && catalogId && !cloudDomain && !editing?.domainId ? [catalogId] : [],
    { refreshPlanOnShow: true, query },
  );
  const catalog = catalogId ? lists.get(catalogId) : undefined;
  const cloudWebsites = catalog?.state === "loaded" ? catalog.websites : [];
  const [cloudSelection, setCloudSelection] = useState<CloudWebsite | undefined>(cloudDomain);
  const selectedCloud = cloudSelection?.workspaceId === current?.id ? cloudSelection : undefined;
  const creationBlock =
    current && catalog?.state === "loaded"
      ? domainCreationBlock(current, catalog.total)
      : undefined;
  const websiteId = useId();
  const brandId = useId();
  const [framework, setFramework] = useState<string | null>(editing?.framework ?? null);
  const [validatedPath, setValidatedPath] = useState(editing?.siteFiles ?? "");
  const [folderNote, setFolderNote] = useState("");
  const [fileChoice, setFileChoice] = useState<"skip" | "folder" | "clone">(
    editing?.siteFiles ? "folder" : "skip",
  );
  const [section, setSection] = useState<"brand" | "chat" | null>(null);
  const [newOpen, setNewOpen] = useState(Boolean(initialWebsite));
  const [gitUrl, setGitUrl] = useState("");
  const [cloneId, setCloneId] = useState<ProjectId | null>(null);
  const [website, setWebsite] = useState(
    editing?.hostname ?? cloudDomain?.hostname ?? initialWebsite,
  );
  const [brandEdited, setBrandEdited] = useState(Boolean(editing));
  const [brand, setBrand] = useState(
    editing?.brand ?? cloudDomain?.brand ?? guessBrandName(cloudDomain?.hostname ?? initialWebsite),
  );
  const [error, setError] = useState("");
  const [siteFilesError, setSiteFilesError] = useState("");
  const [busy, setBusy] = useState(false);
  const liveClone = useProjectClone(
    environmentId && cloneId ? scopeProjectRef(environmentId, cloneId) : null,
  );
  const [completedClone, setCompletedClone] = useState<typeof liveClone>(null);
  const clone = liveClone ?? completedClone;
  const [savedCopies, setSavedCopies] = useState<Array<{ id: ProjectId; path: string }>>([]);
  const copiedProject = useRef<ProjectId | undefined>(undefined);
  const sourceVersion = useRef(0);
  const invalidateSource = () => {
    sourceVersion.current++;
    if (cloneId && siteFiles)
      setSavedCopies((rows) =>
        rows.some((r) => r.id === cloneId) ? rows : [...rows, { id: cloneId, path: siteFiles }],
      );
    setCloneId(null);
    setCompletedClone(null);
    copiedProject.current = undefined;
    setSiteFiles("");
    setValidatedPath("");
    setFramework(null);
    setFolderNote("");
    setError("");
    setSiteFilesError("");
  };
  const resetDraft = () => {
    sourceVersion.current++;
    setWebsite(editing?.hostname ?? cloudDomain?.hostname ?? initialWebsite);
    setCloudSelection(cloudDomain);
    setBrand(
      editing?.brand ??
        cloudDomain?.brand ??
        guessBrandName(cloudDomain?.hostname ?? initialWebsite),
    );
    setBrandEdited(Boolean(editing));
    setBrandProfile(editing?.brandProfile ?? emptyBrandProfile);
    setChosenCms(savedCms);
    setPlatformOpen(false);
    setSiteFiles(editing?.siteFiles ?? "");
    setFramework(editing?.framework ?? null);
    setValidatedPath(editing?.siteFiles ?? "");
    setFolderNote("");
    setFileChoice(editing?.siteFiles ? "folder" : "skip");
    setSection(null);
    setNewOpen(Boolean(initialWebsite));
    setQuery("");
    setGitUrl("");
    setCloneId(null);
    setCompletedClone(null);
    copiedProject.current = undefined;
    setError("");
    setSiteFilesError("");
  };
  const closeDialog = (value: boolean) => {
    if (busy) return;
    if (!value) {
      invalidateSource();
      resetDraft();
    }
    onOpenChange(value);
  };
  const chooseFolder = async (path: string) => {
    if (!environmentId || !path) return;
    const version = ++sourceVersion.current;
    if (siteFiles !== path) copiedProject.current = undefined;
    setSiteFiles(path);
    setValidatedPath("");
    const result = await inspectFolder({ environmentId, input: { path } });
    if (version !== sourceVersion.current) return;
    if (result._tag !== "Success") {
      setSiteFilesError("Could not read this folder. Check the path and try again.");
      return;
    }
    setSiteFiles(path);
    setValidatedPath(path);
    setFramework(result.value.framework);
    if (result.value.framework && editing && !inline) setChosenCms("git");
    setFolderNote(
      `${result.value.framework ? `Detected ${result.value.framework}. ` : ""}${result.value.git ? "Git folder connected." : "This folder has no Git history. You can still use it, but version history may be unavailable."}`,
    );
    setSiteFilesError("");
    return true;
  };
  const retainCompletion = useEffectEvent(async () => {
    if (liveClone?.phase !== "done") return;
    const selected = await chooseFolder(siteFiles);
    if (selected) setCompletedClone(liveClone);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Persist completion of the external clone tracker before its snapshot expires.
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- Retaining an external completion snapshot is required after the tracker expires it.
    if (liveClone?.phase === "done") void retainCompletion();
  }, [liveClone?.phase]);
  const configureDomain = useAtomCommand(configure);
  const canSave = useAtomValue(configure.permissionAtom(environmentId));
  const newThread = useNewThreadHandler();
  let existingDomain: Domain | undefined;
  let hostname: string | undefined;
  try {
    hostname = normalizeDomain(website).hostname;
    existingDomain = registeredDomains.find(
      (row) =>
        row.hostname === hostname &&
        row.workspaceId === current?.id &&
        row.projectId !== editing?.projectId,
    );
  } catch {
    // Incomplete website input has no matching domain yet.
  }
  const websiteValid = hostname !== undefined;
  const matchingCloud =
    hostname && !editing?.domainId
      ? cloudWebsites.find((row) => row.hostname === hostname && row.domainId)
      : undefined;
  const cloud = selectedCloud ?? matchingCloud;
  const openOnly =
    !cloudDomain &&
    existingDomain &&
    (!cloud?.domainId || existingDomain.domainId === cloud.domainId)
      ? existingDomain
      : undefined;
  const desktopOnly =
    current &&
    !cloud &&
    !editing?.domainId &&
    catalog?.state === "loaded" &&
    canStartOnDesktop(current, catalog.total);
  const canSubmitSource = Boolean(
    current &&
    !current.sessionEnded &&
    (editing?.domainId || cloud || desktopOnly || creationBlock === null),
  );
  // Older domains saved before detection existed are detected once, too.
  const platformHost = chosenCms ? undefined : hostname;
  const detectedCms = platformHost ? detected[platformHost] : undefined;
  const cms: Cms = chosenCms ?? detectedCms ?? "unknown";
  const detecting = Boolean(platformHost) && detectedCms === undefined;
  const runDetection = useEffectEvent(async (host: string) => {
    const result = environmentId
      ? await detectPlatform({ environmentId, input: { website: host } })
      : undefined;
    const found = result?._tag === "Success" ? result.value : "unknown";
    setDetected((rows) => ({ ...rows, [host]: found }));
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The server reads the website's homepage while the user picks or types it.
  useEffect(() => {
    if (!open || !platformHost) return;
    const timer = setTimeout(() => void runDetection(platformHost), 400);
    return () => clearTimeout(timer);
  }, [open, platformHost]);
  const copyingFiles = clone?.phase === "running" || (fileChoice === "clone" && busy && !cloneId);
  const filesIncomplete =
    (fileChoice !== "skip" && !siteFiles) ||
    (fileChoice === "folder" && validatedPath !== siteFiles) ||
    (fileChoice === "clone" && clone?.phase !== "done") ||
    (!!cloneId && clone?.phase !== "done");
  const ready =
    loaded && websiteValid && !openOnly && !busy && canSubmitSource && canSave && !filesIncomplete;
  const reportReady = useEffectEvent((value: boolean) => onReadyChange?.(value));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The setup footer's Continue button lives outside this form and must follow its validity.
  useEffect(() => {
    reportReady(ready);
  }, [ready]);
  const openExisting = async (domain: Domain) => {
    if (!environmentId) return;
    onOpenChange(false);
    resetDraft();
    if (onCreated) onCreated(domain.projectId);
    else await newThread(scopeProjectRef(environmentId, ProjectId.make(domain.projectId)));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!environmentId || !current || !ready) return;
    void (async () => {
      setBusy(true);
      setError("");
      setSiteFilesError("");
      const domain = normalizeDomain(website, brand);
      const existing = editing ?? existingDomain;
      const linkOnly = fileChoice === "skip" ? existingDomain : undefined;
      const usedCopy = copiedProject.current;
      const result = await configureDomain({
        environmentId,
        input: {
          workspaceId: current.id,
          mode: desktopOnly ? "desktop" : editing ? "edit" : "cloud",
          ...(websiteSetup?.market && !desktopOnly ? { visibilityOnly: true } : {}),
          ...(existing ? { projectId: existing.projectId } : {}),
          ...(cloud?.domainId ? { domainId: cloud.domainId } : {}),
          ...(copiedProject.current ? { copiedProjectId: copiedProject.current } : {}),
          ...(editing && brandProfile !== (editing.brandProfile ?? emptyBrandProfile)
            ? { brandProfile }
            : {}),
          website: domain.hostname,
          brand: domain.brand || guessBrandName(domain.hostname),
          cms: linkOnly ? (linkOnly.cms ?? cms) : cms,
          siteFiles: linkOnly ? (linkOnly.siteFiles ?? null) : siteFiles || null,
          framework: linkOnly ? (linkOnly.framework ?? null) : framework,
        },
      });
      if (result._tag !== "Success") {
        const failure = Option.getOrNull(Cause.findErrorOption(result.cause));
        setError(
          failure && "message" in failure
            ? failure.message
            : "Could not save this domain. Please try again.",
        );
        if (!cloudDomain && !editing?.domainId) void retry(current.id, true);
        return;
      }
      const projectId = ProjectId.make(result.value.projectId);
      await refresh();
      onOpenChange(false);
      const savedProjectId = result.value.chatProjectId ?? projectId;
      setSavedCopies((rows) => rows.filter((r) => r.id !== savedProjectId && r.id !== usedCopy));
      resetDraft();
      if (onCreated && inline && result.value.domainId) onCreated(projectId, result.value.domainId);
      else if (onCreated) onCreated(projectId);
      else if (!editing) await newThread(scopeProjectRef(environmentId, projectId));
    })()
      .catch((error) =>
        setError(error instanceof Error ? error.message : "Could not create this domain."),
      )
      .finally(() => setBusy(false));
  };
  const resetWebsiteFolder = () => {
    invalidateSource();
    setFileChoice("skip");
  };
  const pickCloud = (row: CloudWebsite) => {
    resetWebsiteFolder();
    setCloudSelection(row);
    setNewOpen(false);
    setWebsite(row.hostname);
    setBrand(row.brand ?? guessBrandName(row.hostname));
    setBrandEdited(false);
    setError("");
  };
  const startNew = () => {
    resetWebsiteFolder();
    setCloudSelection(undefined);
    setNewOpen(!newOpen);
    setWebsite(newOpen ? "" : initialWebsite);
    setBrand(guessBrandName(newOpen ? "" : initialWebsite));
    setBrandEdited(false);
    setError("");
  };
  const pickFolder = () => {
    if (fileChoice !== "folder") {
      invalidateSource();
      setFileChoice("folder");
    }
    const version = ++sourceVersion.current;
    void createLocalApi()
      .dialogs.pickFolder(
        desktopBackend !== null ? { targetEnvironmentId: desktopBackend } : undefined,
      )
      .then((path) => {
        if (version !== sourceVersion.current) return;
        if (path) return chooseFolder(path);
        if (desktopFolderPicker && !siteFiles) setFileChoice("skip");
      })
      .catch(() => {
        if (version !== sourceVersion.current) return;
        if (!siteFiles) setFileChoice("skip");
        setSiteFilesError("Could not open the folder picker.");
      });
  };
  const addedFor = (row: CloudWebsite) =>
    registeredDomains.find(
      (domain) =>
        domain.workspaceId === row.workspaceId &&
        (domain.domainId ? domain.domainId === row.domainId : domain.hostname === row.hostname),
    );
  const shownWorkspace = current ?? pendingWorkspace;
  const workspaceField =
    shownWorkspace && workspaces.length > 1 ? (
      <div className="grid gap-1.5">
        <Label id={`${websiteId}-workspace`}>Workspace</Label>
        <WorkspaceSelect
          labelId={`${websiteId}-workspace`}
          current={shownWorkspace}
          workspaces={workspaces}
          disabled={busy}
          onChange={(workspace) => {
            resetWebsiteFolder();
            setCloudSelection(undefined);
            setNewOpen(false);
            setQuery("");
            setWebsite("");
            setError("");
            onWorkspaceChange(workspace);
          }}
        />
      </div>
    ) : (
      current && <LockedDomain workspace={current} />
    );
  const blockNotice = !desktopOnly && creationBlock && (
    <div role="status" className="am-domain-block">
      <p>{domainCreationMessage[creationBlock]}</p>
      <div className="flex flex-wrap gap-2">
        {creationBlock === "limit" && (
          <Button
            type="button"
            size="xs"
            variant="outline"
            onClick={() => openCloudSubscription(environmentId)}
          >
            View plans
          </Button>
        )}
        {(creationBlock === "limit" || creationBlock === "unknown") && catalogId && (
          <Button
            type="button"
            size="xs"
            variant="ghost"
            onClick={() => void retry(catalogId, true)}
          >
            {creationBlock === "limit" ? "Recheck allowance" : "Retry"}
          </Button>
        )}
      </div>
    </div>
  );
  const websiteNotice = openOnly ? (
    <p role="status" className="text-sm text-muted-foreground">
      <span>
        <DomainName hostname={openOnly.hostname} /> is already added.
      </span>{" "}
      <Button
        type="button"
        variant="link"
        disabled={busy}
        onClick={() => {
          void openExisting(openOnly);
        }}
      >
        Open it
      </Button>
    </p>
  ) : (
    <AlreadyElsewhereNotice website={website} workspaceId={current?.id}>
      <DomainHint website={website} />
    </AlreadyElsewhereNotice>
  );
  const newFields = (
    <>
      <div className={inline ? "am-website-fields" : "grid grid-cols-2 gap-3 max-sm:grid-cols-1"}>
        <div className="grid gap-1.5">
          <Label htmlFor={websiteId}>Website</Label>
          {inline && <Globe aria-hidden="true" />}
          <Input
            id={websiteId}
            autoComplete="url"
            inputMode="url"
            autoCapitalize="none"
            spellCheck={false}
            required
            disabled={busy || !canSubmitSource}
            autoFocus
            value={website}
            onChange={(event) => {
              resetWebsiteFolder();
              setWebsite(event.target.value);
              if (!brandEdited) setBrand(guessBrandName(event.target.value));
            }}
            placeholder="example.com"
          />
        </div>
        <div className="grid gap-1.5">
          <Label htmlFor={brandId}>Brand name</Label>
          <Input
            id={brandId}
            autoComplete="organization"
            placeholder={inline ? "Acme Inc" : undefined}
            value={brand}
            disabled={busy || !canSubmitSource}
            onChange={(event) => {
              setBrandEdited(true);
              setBrand(event.target.value);
            }}
          />
        </div>
      </div>
      {websiteNotice}
      {desktopOnly && (
        <p className="text-sm text-muted-foreground">
          Start free AI Visibility checks on this computer. Your workspace has no cloud websites. To
          sync results, add this website in AmICited when your plan allows it.
        </p>
      )}
    </>
  );
  const domainPicker =
    !catalog || catalog.state === "loading" ? (
      <div className="am-domain-list" role="status" aria-label="Loading your AmICited domains">
        {[0, 1, 2].map((row) => (
          <div key={row} className="am-domain-row">
            <Skeleton className="size-6" />
            <Skeleton className="h-3.5 w-24" />
            <Skeleton className="h-3.5 w-32" />
          </div>
        ))}
      </div>
    ) : catalog.state === "failed" ? (
      <p role="alert" className="text-sm text-muted-foreground">
        Could not load your AmICited domains.{" "}
        <Button
          type="button"
          variant="link"
          onClick={() => catalogId && void retry(catalogId, true)}
        >
          Retry
        </Button>
      </p>
    ) : catalog.total === 0 ? (
      (blockNotice ?? newFields)
    ) : (
      <div className="grid gap-1.5">
        <span id={`${websiteId}-domains`} className="text-sm font-medium">
          Domain
        </span>
        <div className="am-domain-list" role="group" aria-labelledby={`${websiteId}-domains`}>
          {catalog.total > 7 && (
            <label className="am-domain-search">
              <SearchIcon aria-hidden="true" />
              <input
                aria-label="Search domains"
                placeholder={`Search ${catalog.total} domains`}
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            </label>
          )}
          <div className="am-domain-rows" key={JSON.stringify([catalogId, catalog.term])}>
            {cloudWebsites.map((row) => {
              const added = addedFor(row);
              const label = row.brand || row.hostname;
              const content = (
                <>
                  <span className="am-domain-avatar" aria-hidden="true">
                    <DomainLogo
                      key={row.hostname}
                      hostname={row.hostname}
                      className="size-4 object-contain"
                      fallback={label.charAt(0).toUpperCase()}
                    />
                  </span>
                  {row.brand && <span className="truncate font-medium">{row.brand}</span>}
                  <span className="min-w-0 flex-1 truncate text-muted-foreground">
                    {row.hostname}
                  </span>
                </>
              );
              return added ? (
                <div key={row.domainId ?? row.hostname} className="am-domain-row">
                  {content}
                  <Badge variant="secondary">Added</Badge>
                  <Button
                    type="button"
                    size="xs"
                    variant="link"
                    disabled={busy}
                    onClick={() => void openExisting(added)}
                  >
                    Open it
                  </Button>
                </div>
              ) : (
                <button
                  key={row.domainId ?? row.hostname}
                  type="button"
                  className="am-domain-row"
                  aria-pressed={selectedCloud?.hostname === row.hostname}
                  disabled={busy}
                  onClick={() => pickCloud(row)}
                >
                  {content}
                  {selectedCloud?.hostname === row.hostname && <CheckIcon aria-hidden="true" />}
                </button>
              );
            })}
            {cloudWebsites.length === 0 && (
              <p className="px-3 py-2 text-sm text-muted-foreground">No domains match.</p>
            )}
            {catalog.nextOffset !== undefined && catalogId && catalog.term === query.trim() && (
              <div
                className="flex h-7 items-center justify-center gap-2 text-xs text-muted-foreground"
                ref={(node) => {
                  if (!node || busy || catalog.loadingMore || catalog.loadMoreFailed) return;
                  return observeIntersection(
                    node,
                    (entry) => {
                      if (entry.isIntersecting) void loadMore(catalogId);
                    },
                    { root: node.parentElement },
                  );
                }}
              >
                {catalog.loadingMore && <Spinner size="sm" aria-label="Loading more domains" />}
                {catalog.loadMoreFailed && (
                  <>
                    <span role="alert">Could not load more domains.</span>
                    <Button
                      type="button"
                      variant="link"
                      size="xs"
                      disabled={busy}
                      onClick={() => void loadMore(catalogId)}
                    >
                      Retry
                    </Button>
                  </>
                )}
              </div>
            )}
          </div>
          <button
            type="button"
            className="am-domain-new"
            aria-expanded={newOpen}
            disabled={busy || (!desktopOnly && creationBlock !== null)}
            onClick={startNew}
          >
            {newOpen ? <MinusIcon aria-hidden="true" /> : <PlusIcon aria-hidden="true" />}
            New domain
          </button>
          {newOpen && <div className="am-domain-fields">{newFields}</div>}
          {blockNotice}
        </div>
      </div>
    );
  const platformLine = (
    <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-sm">
      {detecting ? (
        <span className="text-muted-foreground">Detecting platform…</span>
      ) : (
        <>
          <CmsIcon cms={cms} />
          <span>{cms === "unknown" ? "Platform not detected" : cmsLabel(cms)}</span>
        </>
      )}
      <span aria-hidden="true" className="text-muted-foreground">
        ·
      </span>
      <Button
        type="button"
        variant="link"
        aria-expanded={platformOpen}
        disabled={busy}
        onClick={() => setPlatformOpen(!platformOpen)}
      >
        {cms === "unknown" && !detecting ? "Choose" : "Change"}
      </Button>
    </div>
  );
  const platformPicker = platformOpen && (
    <CmsGrid
      value={cms}
      disabled={busy}
      onChange={(value) => {
        setChosenCms(value);
        setPlatformOpen(false);
      }}
    />
  );
  const siteFilesRow = (
    <div>
      <div className="am-domain-line">
        <div className="min-w-0 flex-1">
          <p className="font-medium">Site files</p>
          <p className={cn("truncate text-xs text-muted-foreground", siteFiles && "font-mono")}>
            {copyingFiles
              ? "Copying…"
              : siteFiles
                ? displayFolder(siteFiles)
                : editing && !inline
                  ? "Not connected"
                  : "Optional · Select the local folder containing your project files."}
          </p>
        </div>
        <Button type="button" size="sm" variant="outline" disabled={busy} onClick={pickFolder}>
          <FolderOpen aria-hidden="true" />
          {siteFiles && fileChoice !== "clone" ? "Change folder" : "Choose folder"}
        </Button>
      </div>
      <div className="flex flex-col gap-2 px-3 pb-3 empty:hidden">
        {fileChoice === "folder" && !desktopFolderPicker && (
          <Input
            disabled={busy}
            aria-label="Folder path"
            placeholder="/Users/you/Sites/acme"
            value={siteFiles}
            onChange={(event) => {
              sourceVersion.current++;
              copiedProject.current = undefined;
              setValidatedPath("");
              setSiteFiles(event.target.value);
              setFramework(null);
              setFolderNote("");
            }}
            onBlur={() => {
              void chooseFolder(siteFiles);
            }}
          />
        )}
        {editing?.siteFiles && siteFiles !== editing.siteFiles && (
          <p className="text-xs text-muted-foreground">
            New chats switch from{" "}
            <code className="wrap-anywhere select-text">{displayFolder(editing.siteFiles)}</code>{" "}
            when you save. Existing chats keep their folder.
          </p>
        )}
        {fileChoice === "clone" && (
          <>
            <div className="flex gap-2">
              <Input
                disabled={busy || clone?.phase === "running"}
                aria-label="Git URL"
                placeholder="https://github.com/team/site.git"
                value={gitUrl}
                onChange={(event) => {
                  invalidateSource();
                  setGitUrl(event.target.value);
                }}
              />
              <Button
                type="button"
                variant="outline"
                disabled={busy || !canSubmitSource || !!cloneId || !gitUrl.trim()}
                onClick={() => {
                  if (!environmentId || !hostname) return;
                  const root = configs.get(environmentId)?.newProjectsRoot;
                  if (!root) {
                    setSiteFilesError(
                      "The folder for new sites is unavailable. Try again after reconnecting.",
                    );
                    return;
                  }
                  const roots = new Set(
                    projects
                      .filter((p) => p.environmentId === environmentId)
                      .map((p) => p.workspaceRoot),
                  );
                  let destinationPath = `${root}/${hostname}`;
                  for (let suffix = 2; roots.has(destinationPath); suffix++)
                    destinationPath = `${root}/${hostname}-${suffix}`;
                  const projectId = newProjectId();
                  silenceProjectCloneToasts(scopeProjectRef(environmentId, projectId));
                  setSiteFilesError("");
                  setBusy(true);
                  void startClone({
                    environmentId,
                    input: {
                      projectId,
                      title: hostname,
                      remoteUrl: gitUrl.trim(),
                      destinationPath,
                      createdAt: new Date().toISOString(),
                    },
                  })
                    .then((result) => {
                      if (result._tag !== "Success") {
                        setSiteFilesError(
                          /destination.*exists/i.test(String(squashAtomCommandFailure(result)))
                            ? "A folder for this website already exists. Choose that folder, or use a different website name."
                            : "Could not copy the site. Check the Git URL and your access, then try again.",
                        );
                        return;
                      }
                      setCloneId(projectId);
                      setSiteFiles(result.value.cwd);
                      copiedProject.current = projectId;
                    })
                    .catch(() =>
                      setSiteFilesError("Could not copy the site. Check the website and Git URL."),
                    )
                    .finally(() => setBusy(false));
                }}
              >
                Copy site files
              </Button>
            </div>
            {clone && clone.phase === "running" && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (environmentId && cloneId)
                    void cancelClone({ environmentId, input: { projectId: cloneId } });
                }}
              >
                Cancel copy
              </Button>
            )}
            {clone && (clone.phase === "failed" || clone.phase === "cancelled") && (
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  if (environmentId && cloneId)
                    void retryClone({ environmentId, input: { projectId: cloneId } });
                }}
              >
                Try copying again
              </Button>
            )}
            {clone?.error && (
              <details>
                <summary>More</summary>
                <pre className="whitespace-pre-wrap text-xs">{clone.error}</pre>
              </details>
            )}
            {clone && (
              <p role="status" className="text-sm text-muted-foreground">
                {clone.phase === "running" ? (
                  `Copying site files… ${clone.percent ?? 0}%`
                ) : clone.phase === "done" ? (
                  <>
                    Copied to <code className="wrap-anywhere select-text">{siteFiles}</code>
                  </>
                ) : /destination.*exists/i.test(clone.error ?? "") ? (
                  "A folder for this website already exists. Choose that folder, or use a different website name."
                ) : (
                  "Could not copy the site. Check the Git URL and your access, then retry."
                )}
              </p>
            )}
          </>
        )}
        {folderNote && (
          <p role="status" className="text-sm text-muted-foreground">
            {folderNote}
          </p>
        )}
        {siteFiles && (
          <p className="text-xs text-muted-foreground">
            Agents can edit files in this folder. Nothing is published or pushed for you.
          </p>
        )}
        {savedCopies.some((copy) => !registeredDomains.some((d) => d.projectId === copy.id)) && (
          <details className="min-w-0 max-w-full text-sm">
            <summary>Reuse previously copied site files</summary>
            {savedCopies
              .filter((copy) => !registeredDomains.some((d) => d.projectId === copy.id))
              .map((copy) => (
                <div key={copy.id} className="flex min-w-0 items-center gap-2">
                  <span className="min-w-0 flex-1 truncate">{displayFolder(copy.path)}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => {
                      invalidateSource();
                      setFileChoice("folder");
                      void chooseFolder(copy.path);
                      copiedProject.current = copy.id;
                    }}
                  >
                    Use this copy
                  </Button>
                </div>
              ))}
          </details>
        )}
        {siteFilesError && <p role="alert">{siteFilesError}</p>}
        <div className="flex flex-wrap gap-x-3">
          {editing && !inline && fileChoice !== "clone" && (
            <Button
              type="button"
              variant="link"
              disabled={busy}
              onClick={() => {
                invalidateSource();
                setFileChoice("clone");
              }}
            >
              Copy from GitHub or Git
            </Button>
          )}
          {fileChoice !== "skip" && (
            <Button
              type="button"
              variant="link"
              disabled={busy || copyingFiles}
              onClick={() => {
                invalidateSource();
                setFileChoice("skip");
              }}
            >
              {siteFiles ? "Remove site files" : "Not now"}
            </Button>
          )}
        </div>
      </div>
    </div>
  );
  const notices = (
    <>
      {error && (
        <p role="alert">
          {error}{" "}
          {error === domainCreationMessage.limit && (
            <Button
              type="button"
              variant="link"
              onClick={() => openCloudSubscription(environmentId)}
            >
              View plans
            </Button>
          )}
        </p>
      )}
      {onBack && (
        <Button type="button" variant="link" disabled={busy} onClick={onBack}>
          Choose another website
        </Button>
      )}
    </>
  );
  const pickedFirst = !editing && !cloudDomain && !inline;
  const catalogStatus =
    current && (!catalog || catalog.state === "loading") ? (
      <p role="status" className="text-sm text-muted-foreground">
        Loading your AmICited domains…
      </p>
    ) : current && catalog?.state === "failed" ? (
      <p role="alert" className="text-sm text-muted-foreground">
        Could not load your AmICited domains.{" "}
        <Button type="button" variant="link" onClick={() => void retry(current.id, true)}>
          Retry
        </Button>
      </p>
    ) : (
      !cloud && blockNotice
    );
  const body =
    editing && !inline ? (
      <>
        {current && <LockedDomain workspace={current} hostname={editing.hostname} />}
        <div className="grid gap-1.5">
          <Label htmlFor={brandId}>Brand name</Label>
          <Input
            id={brandId}
            value={brand}
            disabled={busy}
            onChange={(event) => {
              setBrandEdited(true);
              setBrand(event.target.value);
            }}
          />
        </div>
        <div className="am-domain-options">
          <div>
            <div className="am-domain-line">
              <span className="flex-1 font-medium">Platform</span>
              {platformLine}
            </div>
            {platformPicker && <div className="px-3 pb-3">{platformPicker}</div>}
          </div>
          {siteFilesRow}
          {environmentId && (
            <>
              <DomainSection
                label="Brand profile"
                summary=""
                open={section === "brand"}
                locked={false}
                onOpenChange={(value) => setSection(value ? "brand" : null)}
              >
                <p className="text-sm text-muted-foreground">
                  Shared with your assistant in chats for this website.
                </p>
                {profileFields.map(([field, label]) => (
                  <Label key={field} className="flex flex-col items-stretch">
                    {label}
                    <Textarea
                      rows={2}
                      maxLength={400}
                      value={brandProfile[field]}
                      onChange={(event) =>
                        setBrandProfile({ ...brandProfile, [field]: event.currentTarget.value })
                      }
                    />
                  </Label>
                ))}
              </DomainSection>
              <DomainSection
                label="Chat defaults"
                summary=""
                open={section === "chat"}
                locked={false}
                onOpenChange={(value) => setSection(value ? "chat" : null)}
              >
                <DomainChatDefaults
                  projectId={editing.projectId}
                  environmentId={environmentId}
                  hasSiteFolder={!!editing.siteFiles}
                />
              </DomainSection>
            </>
          )}
        </div>
      </>
    ) : (
      <>
        {cloudDomain
          ? current && <LockedDomain workspace={current} hostname={cloudDomain.hostname} />
          : !websiteSetup && workspaceField}
        {pickedFirst && current
          ? domainPicker
          : !cloudDomain && (
              <>
                {newFields}
                {catalogStatus}
              </>
            )}
        {websiteValid && platformLine}
        {platformPicker}
        {websiteValid && !openOnly && canSubmitSource && (
          <div className="am-domain-options">{siteFilesRow}</div>
        )}
      </>
    );
  if (inline) {
    const form = (
      <form id="amicited-onboarding-domain" className="flex flex-col gap-4" onSubmit={submit}>
        {body}
        {notices}
      </form>
    );
    return websiteSetup ? (
      <WebsiteSetup
        {...websiteSetup}
        {...(desktopOnly ? { market: undefined } : {})}
        website={website}
        workspace={workspaceField}
        workspaceId={current?.id}
        form={form}
        paid={current?.access === "full"}
        ready={ready}
        busy={busy}
      />
    ) : (
      form
    );
  }
  const title = editing ? "Edit domain" : "New domain";
  return (
    <Dialog open={open} onOpenChange={closeDialog}>
      <DialogPopup aria-label={title} className="max-w-lg">
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="am-domain-pane flex flex-col gap-4">
              {body}
              {notices}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => closeDialog(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              {busy ? "Saving…" : editing ? "Save domain" : cloud ? "Use domain" : "Create domain"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

/** The workspace, and the domain when it is already chosen, which this dialog cannot change. */
function LockedDomain({ workspace, hostname }: { workspace: AccountWorkspace; hostname?: string }) {
  return (
    <div className="am-domain-locked">
      <div className="am-domain-row">
        <span className="am-domain-avatar" aria-hidden="true">
          {workspace.name.charAt(0).toUpperCase()}
        </span>
        <span className="min-w-0 flex-1 truncate">{workspace.name}</span>
        <Badge variant="outline">{workspace.plan}</Badge>
        <LockIcon aria-label="Workspace can't be changed" />
      </div>
      {hostname && (
        <div className="am-domain-row">
          <span className="am-domain-avatar" aria-hidden="true">
            <DomainLogo
              key={hostname}
              hostname={hostname}
              className="size-4 object-contain"
              fallback={hostname.charAt(0).toUpperCase()}
            />
          </span>
          <span className="min-w-0 flex-1 truncate">{hostname}</span>
          <LockIcon aria-label="Domain can't be changed" />
        </div>
      )}
    </div>
  );
}
const connections =
  (import.meta.hot?.data.domainConnections as Map<string, Connection> | undefined) ??
  new Map<string, Connection>();
if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.domainConnections = connections;
  });
export type DomainLink = "linked" | "locked" | "unknown";
// A failing request still has an account behind it; only a missing or rejected sign-in locks a domain.
function domainLink(connection: Connection | undefined): DomainLink {
  if (!connection) return "unknown";
  if (connection.state === "connected") return "linked";
  return connection.state === "error" && connection.kind !== "auth" ? "linked" : "locked";
}
/** Whether each domain has an AmICited account behind it, for views that span domains. */
export function useDomainLinks(
  destination: EnvironmentId | null | undefined,
  projectIds: ReadonlyArray<string>,
): ReadonlyMap<string, DomainLink> {
  const read = useAtomCommand(statusCommand);
  const ids = projectIds.join("\n");
  const links = useSyncExternalStore(subscribe, () =>
    projectIds.map((id) => domainLink(connections.get(`${destination}:${id}`))).join(","),
  ).split(",");
  const refresh = useEffectEvent((destination: EnvironmentId) => {
    for (const projectId of projectIds)
      void read({ environmentId: destination, input: { projectId } }).then((result) => {
        connections.set(
          `${destination}:${projectId}`,
          result._tag === "Success"
            ? result.value
            : {
                state: "error",
                kind: "network",
                message: "Could not read this domain’s AmICited connection.",
              },
        );
        listeners.forEach((listener) => listener());
      });
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Connection state lives in the destination server's keyring.
  useEffect(() => {
    if (destination && ids) refresh(destination);
  }, [destination, ids]);
  return new Map(
    projectIds.map((id, index) => {
      const link = links[index];
      return [id, link === "linked" || link === "locked" ? link : "unknown"];
    }),
  );
}
export function useDomainConnection(
  destination: EnvironmentId | null | undefined,
  projectId: string | null | undefined,
) {
  const run = useAtomCommand(connectionCommand);
  const read = useAtomCommand(statusCommand);
  const key = `${destination}:${projectId}`;
  const connection = useSyncExternalStore(subscribe, () => connections.get(key) ?? null);
  const setConnection = (value: Connection) => {
    connections.set(key, value);
    listeners.forEach((listener) => listener());
  };
  const update = useEffectEvent(async (action: "status" | "oauth" | "disconnect") => {
    if (!destination || !projectId) return;
    if (action === "oauth") setConnection({ state: "connecting" });
    const result =
      action === "status"
        ? await read({ environmentId: destination, input: { projectId } })
        : await run({ environmentId: destination, input: { projectId, action } });
    setConnection(
      result._tag === "Success"
        ? result.value
        : {
            state: "error",
            kind: "network",
            message: "Could not read this domain’s AmICited connection.",
          },
    );
  });
  const applyEvidence = useEffectEvent((value: Connection) => setConnection(value));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Capture fixtures exercise real domain settings without a production account.
  useEffect(() => {
    if (!import.meta.env.DEV || !destination || !projectId) return;
    const evidence = (event: Event) => applyEvidence((event as CustomEvent<Connection>).detail);
    window.addEventListener("amicited-cloud-evidence", evidence);
    return () => window.removeEventListener("amicited-cloud-evidence", evidence);
  }, [destination, projectId]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Connection state lives in the destination server's keyring.
  useEffect(() => {
    if (destination && projectId) void update("status");
  }, [destination, projectId]);
  return { connection, update, setConnection };
}
export function DomainConnection({
  domain,
  destination,
  quiet = false,
  onboarding = false,
}: {
  onboarding?: boolean;
  domain: Domain;
  destination: EnvironmentId;
  quiet?: boolean;
}) {
  const { connection, update, setConnection } = useDomainConnection(destination, domain.projectId);
  const { rows, refresh } = useDomains(destination);
  const reuse = useAtomCommand(reuseCommand);
  const canConnect = useAtomValue(connectionCommand.permissionAtom(destination));
  const canReuse = useAtomValue(reuseCommand.permissionAtom(destination));
  const source = useSyncExternalStore(subscribe, () =>
    rows.find(
      (row) =>
        row.projectId !== domain.projectId &&
        connections.get(`${destination}:${row.projectId}`)?.state === "connected",
    ),
  );
  useSubscriptionRefresh(destination, domain.projectId, setConnection);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const connected = connection?.state === "connected";
  const command = useAtomCommand(connectionCommand);
  const [chooseAccount, setChooseAccount] = useState(false);
  if (domain.workspaceId) {
    const tracked = domain.domainId ? "In AmICited" : "Not in AmICited yet";
    if (quiet) return domain.domainId ? null : <span>{tracked}</span>;
    return <span className="text-xs text-muted-foreground">{tracked}</span>;
  }
  const connectionPanel = connection && (
    <fieldset disabled={!canConnect}>
      <AmicitedConnectPanel
        connection={connection}
        inline={onboarding}
        connectLabel={source ? "Connect a different account" : "Connect AmICited (free)"}
        ui={{
          Button,
          Input,
          Row: SettingsRow,
          ...(onboarding ? {} : { Group: SettingsGroup }),
          Disclosure: CloudDisclosure,
        }}
        onChange={setConnection}
        openExternal={(url) => {
          if (url === "https://app.flowhunt.io/amicited/subscription")
            openCloudSubscription(destination, domain.projectId);
          else void createLocalApi().shell.openExternal(url);
        }}
        actions={{
          connectOAuth: async () => {
            const result = await command({
              environmentId: destination,
              input: { projectId: domain.projectId, action: "oauth" },
            });
            if (result._tag !== "Success") throw new Error("Connection failed");
            return result.value;
          },
          connectApiKey: async (apiKey) => {
            const result = await command({
              environmentId: destination,
              input: { projectId: domain.projectId, action: "oauth", apiKey },
            });
            if (result._tag !== "Success") throw new Error("Connection failed");
            return result.value;
          },
          disconnect: async () => {
            const result = await command({
              environmentId: destination,
              input: { projectId: domain.projectId, action: "disconnect" },
            });
            if (result._tag !== "Success") throw new Error("Disconnect failed");
            return result.value;
          },
        }}
      />
    </fieldset>
  );
  if (onboarding) return connectionPanel;
  if (quiet)
    return (
      <>
        <DomainConnectionWarning
          hostname={domain.hostname}
          canConnect={canConnect}
          storageKey={`amicited.domain-warning.${destination}.${domain.projectId}`}
          connection={connection}
          onConnect={() => (source ? setChooseAccount(true) : void update("oauth"))}
          onCancel={() => void update("disconnect")}
          ui={{ Button }}
        />
        <Dialog open={chooseAccount} onOpenChange={setChooseAccount}>
          <DialogPopup>
            <DialogHeader>
              <DialogTitle>
                Connect AmICited for <DomainName hostname={domain.hostname} />
              </DialogTitle>
            </DialogHeader>
            <DialogPanel>
              {source && (
                <Button
                  variant="outline"
                  onClick={() => {
                    void reuse({
                      environmentId: destination,
                      input: { projectId: domain.projectId, sourceProjectId: source.projectId },
                    }).then(async (result) => {
                      if (result._tag === "Success") {
                        setConnection(result.value);
                        await refresh();
                        setChooseAccount(false);
                      } else
                        setConnection({
                          state: "error",
                          kind: "network",
                          message: "Could not use that account. Please try connecting again.",
                        });
                    });
                  }}
                >
                  Use the account connected to <DomainName hostname={source.hostname} />
                </Button>
              )}
              <Button
                variant="ghost"
                onClick={() => {
                  setChooseAccount(false);
                  void update("oauth");
                }}
              >
                Connect a different account
              </Button>
            </DialogPanel>
          </DialogPopup>
        </Dialog>
      </>
    );
  return (
    <>
      <div className="flex flex-wrap items-center justify-end gap-2">
        <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <span
            className={
              connected
                ? "size-1.5 rounded-full bg-success-foreground"
                : "size-1.5 rounded-full bg-muted-foreground"
            }
          />
          {connected
            ? "Connected"
            : connection?.state === "connecting"
              ? "Connecting…"
              : "Not connected"}
        </span>
        {connected ? (
          <Button
            size="xs"
            variant="outline"
            disabled={!canConnect}
            onClick={() => void update("disconnect")}
          >
            Disconnect
          </Button>
        ) : source ? (
          <Button
            size="xs"
            variant="outline"
            disabled={!canReuse}
            onClick={() => {
              void reuse({
                environmentId: destination,
                input: { projectId: domain.projectId, sourceProjectId: source.projectId },
              }).then(async (result) => {
                if (result._tag === "Success") {
                  setConnection(result.value);
                  await refresh();
                } else
                  setConnection({
                    state: "error",
                    kind: "network",
                    message: "Could not use that account. Please try again.",
                  });
              });
            }}
          >
            Use the account connected to <DomainName hostname={source.hostname} />
          </Button>
        ) : (
          <Button size="xs" disabled={!canConnect} onClick={() => setDetailsOpen(true)}>
            Connect
          </Button>
        )}
        <Button size="xs" variant="outline" onClick={() => setDetailsOpen(true)}>
          Connection details
        </Button>
      </div>
      <Dialog open={detailsOpen} onOpenChange={setDetailsOpen}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              AmICited for <DomainName hostname={domain.hostname} />
            </DialogTitle>
          </DialogHeader>
          <DialogPanel>{connectionPanel}</DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

// Reuses T3's project-scoped "New threads" defaults; these rows save as soon as they change.
function DomainChatDefaults({
  projectId,
  environmentId,
  hasSiteFolder,
}: {
  projectId: string;
  environmentId: EnvironmentId;
  hasSiteFolder: boolean;
}) {
  const groups = useSettingsProjectGroups();
  const group = groups.find((candidate) =>
    candidate.memberProjects.some(
      (member) => member.id === projectId && member.environmentId === environmentId,
    ),
  );
  if (!group) return null;
  return (
    <SettingsScopeProvider
      search={{ project: group.projectKey, machine: environmentId }}
      onChange={() => {}}
    >
      <ProjectDefaultsSettings category="project" showWorkspace={hasSiteFolder} />
    </SettingsScopeProvider>
  );
}
export function DomainsSettings({ onAdd }: { onAdd(): void }) {
  const { rows, environmentId, readFailed } = useDomains();
  const projects = useProjects();
  const domains = rows.filter((domain) =>
    projects.some(
      (project) => project.id === domain.projectId && project.environmentId === environmentId,
    ),
  );
  return (
    <SettingsSection
      title="Domains"
      headerAction={
        <Button size="xs" variant="outline" onClick={onAdd}>
          Add domain
        </Button>
      }
    >
      {readFailed && (
        <SettingsRow
          title={<span role="status">Couldn't read your domains.</span>}
          description="Try again to load their details."
        />
      )}
      {!readFailed && domains.length === 0 && (
        <SettingsRow title="No domains yet" description="Add a website to start a chat about it." />
      )}
      {domains.map((domain) => (
        <SettingsRow
          key={domain.projectId}
          title={
            <span className="flex min-w-0 items-center gap-2">
              <DomainLogo
                key={domain.hostname}
                hostname={domain.hostname}
                className="size-4 shrink-0 rounded-[25%] object-contain"
                fallback={<Globe className="size-4 shrink-0 text-muted-foreground" />}
              />
              <span className="truncate">{domain.hostname}</span>
            </span>
          }
          description={
            <Tooltip>
              <TooltipTrigger render={<span className="block truncate" />}>
                {[
                  domain.brand,
                  domain.framework ?? (domain.cms !== "unknown" ? cmsLabel(domain.cms) : ""),
                  domain.siteFiles ? displayFolder(domain.siteFiles) : "No site files",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </TooltipTrigger>
              <TooltipPopup>{domain.siteFiles ?? "Site files: Not connected"}</TooltipPopup>
            </Tooltip>
          }
          control={
            environmentId ? (
              <div className="flex items-center gap-2">
                <DomainConnection domain={domain} destination={environmentId} />
                <DomainProjectActions domain={domain} destination={environmentId} />
              </div>
            ) : null
          }
        />
      ))}
    </SettingsSection>
  );
}

const migrations = new Map<string, Promise<void>>();
export function DomainMigration() {
  const { environmentId, refresh } = useDomains();
  const read = useAtomCommand(list);
  const create = useAtomCommand(projectEnvironment.createNew);
  const register = useAtomCommand(save);
  const migrate = useEffectEvent(async () => {
    if (!environmentId || !readBrand()) return;
    const action = async () => {
      const existing = await read({ environmentId, input: undefined });
      if (existing._tag !== "Success") throw new Error("Could not read your domains.");
      if (existing.value.length) return;
      const brand = readBrand();
      if (!brand) return;
      const domain = normalizeDomain(brand.website, brand.name);
      const retryKey = `amicited.domain-migration.${environmentId}.${domain.hostname}`;
      let projectId = localStorage.getItem(retryKey);
      if (!projectId) {
        const created = await create({ environmentId, input: { name: domain.hostname } });
        if (created._tag !== "Success") throw new Error("Could not migrate your saved website.");
        projectId = created.value.projectId;
        localStorage.setItem(retryKey, projectId);
      }
      const saved = await register({
        environmentId,
        input: {
          projectId,
          website: domain.hostname,
          brand: domain.brand,
        },
      });
      if (saved._tag !== "Success") throw new Error("Could not save your first domain.");
      localStorage.removeItem(retryKey);
      localStorage.removeItem("amicited.brand");
      await refresh();
    };
    let pending = migrations.get(environmentId);
    if (!pending) {
      pending = action();
      migrations.set(environmentId, pending);
    }
    try {
      await pending;
    } catch (error) {
      migrations.delete(environmentId);
      toastManager.add({
        type: "error",
        title: error instanceof Error ? error.message : "Could not migrate your website.",
      });
    }
  });
  if (!readBrand()) return null;
  return (
    <section>
      <p>We found a website from an older version on this computer.</p>
      <Button onClick={() => void migrate()}>Add to AmICited</Button>
    </section>
  );
}

function DomainProjectActions({
  domain,
  destination,
}: {
  domain: Domain;
  destination: EnvironmentId;
}) {
  const project = useProject(scopeProjectRef(destination, ProjectId.make(domain.projectId)));
  const update = useOrchestrationCommand(projectEnvironment.update);
  const remove = useOrchestrationCommand(projectEnvironment.delete);
  const [editing, setEditing] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  if (!project) return null;
  return (
    <>
      <Menu>
        <MenuTrigger
          aria-label={`Domain actions for ${domain.hostname}`}
          render={<Button variant="ghost" size="icon-xs" />}
        >
          <MoreHorizontal />
        </MenuTrigger>
        <MenuPopup>
          <MenuItem onClick={() => setEditing(true)}>Edit domain</MenuItem>
          <MenuItem
            onClick={() => {
              setTitle(project.title);
              setRenaming(true);
            }}
          >
            Rename domain
          </MenuItem>
          <MenuItem
            onClick={() =>
              void update({
                environmentId: destination,
                input: { projectId: project.id, archived: !project.archivedAt },
              })
            }
          >
            {project.archivedAt ? "Restore domain" : "Archive domain"}
          </MenuItem>
          <MenuItem
            variant="destructive"
            onClick={() => {
              void (async () => {
                if (
                  !(await createLocalApi().dialogs.confirm(
                    `Remove ${domain.hostname} and its chats? Files in its folders are kept.`,
                    { variant: "destructive", confirmLabel: "Remove domain" },
                  ))
                )
                  return;
                const siteProjects =
                  domain.chatProjects?.filter(({ projectId }) => projectId !== project.id) ?? [];
                for (const item of [...siteProjects, { projectId: project.id }]) {
                  const result = await remove({
                    environmentId: destination,
                    input: { projectId: ProjectId.make(item.projectId), force: true },
                  });
                  if (result._tag !== "Success") {
                    toastManager.add({ type: "error", title: "Could not remove this domain" });
                    return;
                  }
                }
              })();
            }}
          >
            Remove domain
          </MenuItem>
        </MenuPopup>
      </Menu>
      {editing && (
        <NewDomainDialog
          open
          onOpenChange={setEditing}
          destination={destination}
          editing={domain}
        />
      )}
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>Rename domain</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void update({
                  environmentId: destination,
                  input: { projectId: project.id, title: title.trim() },
                }).then((result) => {
                  if (result._tag === "Success") setRenaming(false);
                });
              }}
            >
              <Input
                aria-label="Domain name"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
              />
              <Button type="submit">Save</Button>
            </form>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function DomainIcon({
  domain,
  group,
}: {
  domain: Domain;
  group: React.ComponentProps<typeof SidebarProjectFolderHeader>["group"];
}) {
  return (
    <DomainLogo
      key={domain.hostname}
      hostname={domain.hostname}
      className="size-4 shrink-0 rounded-[25%] object-contain"
      fallback={<ProjectFavicon project={group} className="size-4 shrink-0" />}
    />
  );
}

export function DomainFolderHeader({
  domain,
  destination,
  ...props
}: React.ComponentProps<typeof SidebarProjectFolderHeader> & {
  domain: Domain;
  destination: EnvironmentId;
}) {
  return (
    <SidebarProjectFolderHeader
      {...props}
      icon={<DomainIcon domain={domain} group={props.group} />}
      newThreadLabel="New chat"
      keepChevron
      pinNewThread
      emphasizeName
      actions={<DomainProjectActions domain={domain} destination={destination} />}
    />
  );
}

function DomainHint({ website }: { website: string }) {
  let hostname = "";
  try {
    hostname = normalizeDomain(website).hostname;
  } catch {
    /* Incomplete input. */
  }
  return hostname && hostname !== website.trim() ? (
    <p role="status" className="text-xs text-muted-foreground">
      Detected · <DomainName hostname={hostname} />
    </p>
  ) : null;
}
