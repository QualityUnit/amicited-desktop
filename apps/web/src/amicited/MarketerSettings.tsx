/* oxlint-disable shadcn/no-unknown-classes -- am-settings sizes rows; the marketing package owns it. */
import { useState, type ComponentType, type ReactNode } from "react";
import { useNavigate } from "@tanstack/react-router";
import {
  BotIcon,
  GlobeIcon,
  InfoIcon,
  MessageSquareTextIcon,
  PaletteIcon,
  PlugIcon,
  Settings2Icon,
  ShieldCheckIcon,
} from "lucide-react";
import { MAX_INTERFACE_FONT_SIZE, MIN_INTERFACE_FONT_SIZE } from "@t3tools/contracts/settings";
import { ProviderDriverKind } from "@t3tools/contracts";

import { AppRouteModal, AppRouteModalClose } from "../components/AppRouteModal";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import {
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
} from "../components/ui/sidebar";
import { Button } from "../components/ui/button";
import { Switch } from "../components/ui/switch";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import { validateSettingsScopeSearch } from "../components/settings/settingsScope";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { WorkspacePageContainer } from "../components/WorkspacePageContainer";
import { ScopedSwitch } from "../components/settings/ScopedSwitch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { NotificationSettings } from "../components/settings/NotificationSettings";
import { ThemeLibrary } from "../components/settings/ThemeSettings";
import { StorageCleanupSections } from "../components/settings/StorageSettings";
import { AboutSettingsPanel } from "../components/settings/SettingsPanels";
import { OpenSourceLicensesPanel } from "../components/settings/OpenSourceLicenses";
import { ProviderInstanceIcon } from "../components/chat/ProviderInstanceIcon";
import { useTheme } from "../hooks/useTheme";
import { useCustomThemes } from "../hooks/useCustomThemes";
import { isElectron } from "../env";
import { isMacPlatform } from "../lib/utils";
import { managedTelemetryOffMessage, usePrimaryManagedPolicy } from "../state/managedPolicy";
import { useEnvironmentProviders, usePrimaryEnvironmentId } from "../state/environments";
import { getOnboardingProviderState } from "../onboarding/providerReadiness.logic";
import { effectiveMarketingAssistant } from "../marketingAssistant";
import { DomainsSettings, NewDomainDialog } from "../marketingDomains";
import { LocalProjectsSettings, NewProjectDialog } from "../marketingProjects";
import { TrialOffersRow } from "../rpc/amicitedCloud";
import { McpTools } from "./McpTools";
import { McpWarning } from "./McpWarning";
import { McpApprovalSettings } from "./McpApprovalSettings";
import { WorkerSettingsSection } from "./workers/WorkerSettings";
import {
  AccountAvatar,
  AccountSettings,
  OlderWebsites,
  useAmicitedAccount,
} from "./amicitedAccount";

type Section = {
  readonly path: string;
  readonly label: string;
  readonly Icon: ComponentType;
  readonly Panel: ComponentType;
};

const ACCOUNT_PATH = "/settings/account";

// Marketer sections reuse upstream paths so existing links and the modal routing keep working.
const SECTION_GROUPS: ReadonlyArray<ReadonlyArray<Section>> = [
  [
    { path: "/settings/general", label: "General", Icon: Settings2Icon, Panel: GeneralPanel },
    {
      path: "/settings/appearance",
      label: "Appearance",
      Icon: PaletteIcon,
      Panel: AppearancePanel,
    },
    { path: "/settings/chat", label: "Chat", Icon: MessageSquareTextIcon, Panel: ChatPanel },
    { path: "/settings/tools", label: "Tools", Icon: PlugIcon, Panel: ToolsPanel },
    { path: "/settings/providers", label: "AI assistant", Icon: BotIcon, Panel: AssistantPanel },
    {
      path: "/settings/projects",
      label: "Domains & projects",
      Icon: GlobeIcon,
      Panel: DomainsPanel,
    },
  ],
  [
    {
      path: "/settings/maintenance",
      label: "Privacy & data",
      Icon: ShieldCheckIcon,
      Panel: PrivacyPanel,
    },
    { path: "/settings/about", label: "About", Icon: InfoIcon, Panel: AboutSettingsPanel },
  ],
];
const SECTIONS = SECTION_GROUPS.flat();
const DETAIL_PAGES: Readonly<
  Record<string, { parent: string; label: string; Panel: ComponentType }>
> = {
  [ACCOUNT_PATH]: { parent: ACCOUNT_PATH, label: "Account", Panel: AccountPanel },
  "/settings/open-source-licenses": {
    parent: "/settings/about",
    label: "Open source licenses",
    Panel: OpenSourceLicensesPanel,
  },
};

// Upstream panels that bring their own page container and need no settings scope.
const UNSCOPED_PANELS = new Set<ComponentType>([AboutSettingsPanel, OpenSourceLicensesPanel]);

function MarketerPage({ children }: { children: ReactNode }) {
  return (
    <div className="topbar-scroll-fade scrollbar-gutter-both flex-1 overflow-y-auto">
      <WorkspacePageContainer className="gap-8">{children}</WorkspacePageContainer>
    </div>
  );
}

function resolveSection(path: string) {
  const section = SECTIONS.find((candidate) => candidate.path === path);
  if (section) return { active: section.path, label: section.label, Panel: section.Panel };
  const detail = DETAIL_PAGES[path];
  if (detail) return { active: detail.parent, label: detail.label, Panel: detail.Panel };
  // Developer-only settings paths have no marketer page; they open General.
  const general = SECTIONS[0]!;
  return { active: general.path, label: general.label, Panel: general.Panel };
}

export function MarketerSettingsDialog({ path }: { path: string }) {
  const navigate = useNavigate();
  const { current } = useAmicitedAccount();
  const section = resolveSection(path);
  const open = (to: string) =>
    void navigate({ to, hash: "", replace: true, hashScrollIntoView: false });
  return (
    <AppRouteModal label="Settings">
      <div className="relative flex min-h-0 flex-1">
        <nav
          aria-label="Settings sections"
          className="flex w-56 shrink-0 flex-col border-e bg-sidebar text-sidebar-foreground max-md:w-14"
        >
          <SidebarContent>
            <SidebarGroup>
              <div className="flex flex-col gap-4">
                <McpWarning />
                {SECTION_GROUPS.map((group) => (
                  <SidebarMenu key={group[0]!.path}>
                    {group.map(({ path: to, label, Icon }) => (
                      <SidebarMenuItem key={to}>
                        <SidebarMenuButton
                          isActive={section.active === to}
                          aria-current={section.active === to ? "page" : undefined}
                          onClick={() => open(to)}
                        >
                          <Icon />
                          <span className="truncate max-md:sr-only">{label}</span>
                        </SidebarMenuButton>
                      </SidebarMenuItem>
                    ))}
                  </SidebarMenu>
                ))}
              </div>
            </SidebarGroup>
          </SidebarContent>
          {current && (
            <SidebarFooter>
              <SidebarMenu>
                <SidebarMenuItem>
                  <SidebarMenuButton
                    size="lg"
                    isActive={section.active === ACCOUNT_PATH}
                    aria-current={section.active === ACCOUNT_PATH ? "page" : undefined}
                    aria-label="Account"
                    onClick={() => open(ACCOUNT_PATH)}
                  >
                    <AccountAvatar className="size-7 text-xs" />
                    <span className="flex min-w-0 flex-col max-md:sr-only">
                      <span className="truncate text-sm">{current.userName || current.email}</span>
                      <span className="truncate text-xs text-muted-foreground">
                        {current.email}
                      </span>
                    </span>
                  </SidebarMenuButton>
                </SidebarMenuItem>
              </SidebarMenu>
            </SidebarFooter>
          )}
        </nav>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          <header className="flex h-12 shrink-0 items-center gap-3 border-b ps-5 pe-2">
            <WorkspaceBreadcrumb ariaLabel="Settings breadcrumb">
              <WorkspaceBreadcrumbItem>Settings</WorkspaceBreadcrumbItem>
              <WorkspaceBreadcrumbSeparator />
              <WorkspaceBreadcrumbItem current className="truncate">
                {section.label}
              </WorkspaceBreadcrumbItem>
            </WorkspaceBreadcrumb>
            <div className="ms-auto flex shrink-0 items-center">
              <AppRouteModalClose />
            </div>
          </header>
          <div key={path} className="am-settings flex min-h-0 flex-1 flex-col">
            {UNSCOPED_PANELS.has(section.Panel) ? (
              <section.Panel />
            ) : (
              // Marketer settings always apply to this computer, so no scope picker is shown.
              <SettingsScopeProvider
                search={validateSettingsScopeSearch({})}
                onChange={() => {}}
                singleEnvironment={section.Panel === AssistantPanel}
              >
                <section.Panel />
              </SettingsScopeProvider>
            )}
          </div>
        </div>
      </div>
    </AppRouteModal>
  );
}

function ToolsPanel() {
  return (
    <MarketerPage>
      <McpTools marketer />
    </MarketerPage>
  );
}

function AccountPanel() {
  return (
    <MarketerPage>
      <AccountSettings />
    </MarketerPage>
  );
}

const TIME_FORMATS = { locale: "System default", "12-hour": "12-hour", "24-hour": "24-hour" };
const QUIT_MODES = {
  direct: "Quit right away",
  hold: "Hold to quit",
  "double-click": "Press twice",
};

function GeneralPanel() {
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  return (
    <MarketerPage>
      <WorkerSettingsSection />
      <SettingsSection title="Notifications">
        <NotificationSettings />
        <SettingsRow
          title="In-app notifications"
          description="Show messages for chat updates and AI Visibility sign-ins. For alerts while Desktop is in the background, choose notifications above."
          control={
            <Switch
              checked={settings.inAppNotificationsEnabled}
              onCheckedChange={(checked) => update({ inAppNotificationsEnabled: checked })}
              aria-label="In-app notifications"
            />
          }
        />
      </SettingsSection>
      <SettingsSection title="Confirmations">
        <SettingsRow
          title="Confirm before archiving"
          description="Click archive twice before a chat moves to the archive."
          control={
            <Switch
              checked={settings.confirmThreadArchive}
              onCheckedChange={(checked) => update({ confirmThreadArchive: Boolean(checked) })}
              aria-label="Confirm before archiving"
            />
          }
        />
        <SettingsRow
          title="Confirm before deleting"
          description="Ask before a chat and its history are deleted."
          control={
            <Switch
              checked={settings.confirmThreadDelete}
              onCheckedChange={(checked) => update({ confirmThreadDelete: Boolean(checked) })}
              aria-label="Confirm before deleting"
            />
          }
        />
        {isElectron && (
          <SettingsRow
            title="Quit shortcut"
            description="What the quit shortcut does."
            control={
              <Select
                value={settings.confirmQuit}
                onValueChange={(value) => {
                  if (value === "direct" || value === "hold" || value === "double-click")
                    update({ confirmQuit: value });
                }}
              >
                <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Quit shortcut">
                  <SelectValue>{QUIT_MODES[settings.confirmQuit]}</SelectValue>
                </SelectTrigger>
                <SelectPopup align="end" alignItemWithTrigger={false}>
                  {Object.entries(QUIT_MODES).map(([value, label]) => (
                    <SelectItem hideIndicator key={value} value={value}>
                      {label}
                    </SelectItem>
                  ))}
                </SelectPopup>
              </Select>
            }
          />
        )}
      </SettingsSection>
      <SettingsSection title="Display">
        <SettingsRow
          title="Time format"
          description="System default follows your computer's clock."
          control={
            <Select
              value={settings.timestampFormat}
              onValueChange={(value) => {
                if (value === "locale" || value === "12-hour" || value === "24-hour")
                  update({ timestampFormat: value });
              }}
            >
              <SelectTrigger size="sm" className="w-full sm:w-40" aria-label="Time format">
                <SelectValue>{TIME_FORMATS[settings.timestampFormat]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(TIME_FORMATS).map(([value, label]) => (
                  <SelectItem hideIndicator key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
      <SettingsSection title="Help">
        <SettingsRow
          title="Setup guide"
          description="Review website and tracking setup."
          control={
            <Button
              size="xs"
              variant="outline"
              onClick={() => window.dispatchEvent(new Event("amicited-run-setup"))}
            >
              Run setup again
            </Button>
          }
        />
        <TrialOffersRow />
      </SettingsSection>
    </MarketerPage>
  );
}

function AppearancePanel() {
  const theme = useTheme();
  const customThemes = useCustomThemes();
  const [importOpen, setImportOpen] = useState(false);
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  return (
    <MarketerPage>
      <SettingsSection title="Colors & themes" variant="plain" hideTitle>
        <ThemeLibrary
          appearanceMode={theme.appearanceMode}
          customThemes={customThemes}
          initialAppearance={theme.resolvedTheme}
          refreshTheme={theme.refreshTheme}
          isImportOpen={importOpen}
          setAppearanceMode={theme.setAppearanceMode}
          setTheme={theme.setTheme}
          setThemeHalf={theme.setThemeHalf}
          theme={theme.theme}
          themeHalves={theme.themeHalves}
          onImportOpenChange={setImportOpen}
        />
      </SettingsSection>
      <SettingsSection title="Text">
        <SettingsRow
          title="Text size"
          description="Adjust the text size in this app."
          control={
            <Select
              value={settings.fontSizeInterface}
              onValueChange={(fontSizeInterface) => {
                if (fontSizeInterface !== null) update({ fontSizeInterface });
              }}
            >
              <SelectTrigger size="sm" aria-label="Text size">
                <SelectValue>{settings.fontSizeInterface} px</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Array.from(
                  { length: MAX_INTERFACE_FONT_SIZE - MIN_INTERFACE_FONT_SIZE + 1 },
                  (_, index) => MIN_INTERFACE_FONT_SIZE + index,
                ).map((size) => (
                  <SelectItem key={size} value={size}>
                    {size} px
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
    </MarketerPage>
  );
}

function ChatPanel() {
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const mod = isMacPlatform(navigator.platform) ? "⌘" : "Ctrl";
  const shortcuts = {
    enter: "Enter",
    "mod-enter-multiline": `${mod} + Enter for longer messages`,
    "mod-enter": `${mod} + Enter always`,
  };
  return (
    <MarketerPage>
      <SettingsSection title="Sending">
        <SettingsRow
          title="Send with"
          description="Choose when Enter sends a message or starts a new line."
          control={
            <Select
              value={settings.sendShortcut}
              onValueChange={(value) => {
                if (value === "enter" || value === "mod-enter-multiline" || value === "mod-enter")
                  update({ sendShortcut: value });
              }}
            >
              <SelectTrigger size="sm" className="w-auto min-w-0 max-w-full" aria-label="Send with">
                <SelectValue>{shortcuts[settings.sendShortcut]}</SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                {Object.entries(shortcuts).map(([value, label]) => (
                  <SelectItem hideIndicator key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          }
        />
        <SettingsRow
          title="While the assistant works"
          description="Wait and send your message next, or send it now to change what the assistant is doing."
          control={
            <Select
              value={settings.followUpBehavior}
              onValueChange={(value) => {
                if (value === "queue" || value === "steer") update({ followUpBehavior: value });
              }}
            >
              <SelectTrigger
                size="sm"
                className="w-auto min-w-0"
                aria-label="While the assistant works"
              >
                <SelectValue>
                  {settings.followUpBehavior === "queue" ? "Send next" : "Send now"}
                </SelectValue>
              </SelectTrigger>
              <SelectPopup align="end" alignItemWithTrigger={false}>
                <SelectItem hideIndicator value="queue">
                  Send next
                </SelectItem>
                <SelectItem hideIndicator value="steer">
                  Send now
                </SelectItem>
              </SelectPopup>
            </Select>
          }
        />
      </SettingsSection>
    </MarketerPage>
  );
}

function AssistantPanel() {
  const environmentId = usePrimaryEnvironmentId();
  const all = useEnvironmentProviders();
  const providers = environmentId ? (all.get(environmentId) ?? []) : [];
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const selection = effectiveMarketingAssistant(settings, providers);
  const provider = providers.find((candidate) => candidate.instanceId === selection?.instanceId);
  const label = provider?.driver === "codex" ? "ChatGPT" : provider ? "Claude" : null;
  const model = provider?.models.find((candidate) => candidate.slug === selection?.model);
  return (
    <MarketerPage>
      <SettingsSection title="AI assistant">
        <SettingsRow
          title={
            <span className="flex items-center gap-2">
              {provider && (
                <ProviderInstanceIcon
                  driverKind={ProviderDriverKind.make(provider.driver)}
                  displayName={label ?? ""}
                  iconClassName="size-4"
                />
              )}
              {label ?? "No assistant connected"}
            </span>
          }
          description={
            provider && getOnboardingProviderState(provider) === "ready"
              ? `Uses your ${label} subscription · ${model?.name ?? selection?.model ?? "Default model"}`
              : "Connect your ChatGPT or Claude subscription to chat and run checks."
          }
          control={
            <Button
              size="xs"
              variant="outline"
              onClick={() => window.dispatchEvent(new Event("amicited-assistant-setup"))}
            >
              {provider ? "Change" : "Connect"}
            </Button>
          }
        />
        <SettingsRow
          serverScoped
          settingKeys={["autoResumeLimitedThreads"]}
          title="Resume after usage limits"
          description="When your plan's limit resets, paused chats continue on their own."
          control={
            <ScopedSwitch
              settingKeys={["autoResumeLimitedThreads"]}
              checked={settings.autoResumeLimitedThreads}
              onCheckedChange={(checked) => update({ autoResumeLimitedThreads: Boolean(checked) })}
              aria-label="Resume after usage limits"
            />
          }
        />
      </SettingsSection>
      <McpApprovalSettings marketer />
    </MarketerPage>
  );
}

function DomainsPanel() {
  const [adding, setAdding] = useState<"domain" | "project" | null>(null);
  return (
    <MarketerPage>
      <NewDomainDialog
        open={adding === "domain"}
        onOpenChange={(open) => setAdding(open ? "domain" : null)}
      />
      <NewProjectDialog
        open={adding === "project"}
        onOpenChange={(open) => setAdding(open ? "project" : null)}
      />
      <DomainsSettings onAdd={() => setAdding("domain")} />
      <LocalProjectsSettings onAdd={() => setAdding("project")} />
      <OlderWebsites />
    </MarketerPage>
  );
}

function PrivacyPanel() {
  const settings = useScopedSettings();
  const update = useUpdateScopedSettings();
  const telemetryOff = managedTelemetryOffMessage(usePrimaryManagedPolicy());
  return (
    <MarketerPage>
      <SettingsSection title="Privacy">
        <SettingsRow
          serverScoped
          settingKeys={["usageAnalyticsEnabled"]}
          title="Usage analytics"
          description="Send anonymous data about which features you use. Never includes your messages, files or prompts."
          status={telemetryOff}
          control={
            <ScopedSwitch
              settingKeys={["usageAnalyticsEnabled"]}
              checked={telemetryOff === undefined && settings.usageAnalyticsEnabled}
              disabled={telemetryOff !== undefined}
              onCheckedChange={(checked) => update({ usageAnalyticsEnabled: Boolean(checked) })}
              aria-label="Usage analytics"
            />
          }
        />
      </SettingsSection>
      <StorageCleanupSections />
    </MarketerPage>
  );
}
