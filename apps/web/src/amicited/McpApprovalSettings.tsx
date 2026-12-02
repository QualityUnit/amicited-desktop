import { SignalMark } from "@amicited/ui-marketing";
import { Coins, Github, Hand, Lock, MessageCircle, Pencil, Plug, Trash2, Zap } from "lucide-react";
import { Fragment } from "react";
import {
  McpServerApprovalMode,
  PROVIDER_DISPLAY_NAMES,
  type AmicitedConfirmationMode,
} from "@t3tools/contracts";

import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { searchableSetting } from "../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { Button } from "../components/ui/button";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { useEnvironmentProviders } from "../state/environments";
import { mcpApprovalRows, type McpApprovalProvider } from "./mcpApprovals.logic";
import { approvalSettingLock, type ToolApprovalTarget } from "./toolApprovalActions";

const MODES = {
  inherit: {
    label: "Chat mode",
    description: "Use chat's permission mode",
    Icon: MessageCircle,
    selectedColor: "text-muted-foreground",
  },
  ask: { label: "Ask", description: "Ask every time", Icon: Hand, selectedColor: "text-primary" },
  allow: {
    label: "Allow",
    description: "Allow without asking",
    Icon: Zap,
    selectedColor: "text-success-foreground",
  },
} satisfies Record<McpServerApprovalMode, object>;

const CONFIRMATION_MODES = ["ask", "allow"] as const;

const CONFIRMATION_FAMILIES = [
  ["checks", "Checks that use credits", Coins],
  ["changes", "Changes to your workspace", Pencil],
  ["platformConnections", "Platform connection changes", Plug],
] as const;

const providerList = new Intl.ListFormat("en");

function ApprovalModes<Mode extends McpServerApprovalMode>({
  label,
  modes,
  value,
  onChange,
}: {
  label: string;
  modes: readonly Mode[];
  value: Mode;
  onChange: (mode: Mode) => void;
}) {
  return (
    <ToggleGroup
      aria-label={label}
      className="max-w-full flex-wrap"
      value={[value]}
      onValueChange={([nextValue]) => {
        const next = modes.find((mode) => mode === nextValue);
        if (next !== undefined && next !== value) onChange(next);
      }}
    >
      {modes.map((mode) => {
        const { label, description, Icon, selectedColor } = MODES[mode];
        return (
          <Toggle key={mode} value={mode} title={description}>
            <Icon aria-hidden="true" className={value === mode ? selectedColor : undefined} />
            {label}
          </Toggle>
        );
      })}
    </ToggleGroup>
  );
}

function ServerIcon({
  server,
  label,
  builtIn,
}: {
  server: string;
  label: string;
  builtIn: boolean;
}) {
  if (builtIn) return <SignalMark size={30} face={false} />;
  return (
    <span
      aria-hidden="true"
      className="grid size-[30px] shrink-0 place-items-center rounded-lg bg-primary/10 text-xs font-semibold text-primary"
    >
      {server === "github" ? (
        <Github className="size-4" />
      ) : server === "linear" ? (
        <svg viewBox="0 0 24 24" fill="currentColor" className="size-4">
          <path d="M2.886 4.18A11.982 11.982 0 0 1 11.82 0C18.544 0 24 5.37 24 12c0 3.4-1.435 6.47-3.74 8.65L2.886 4.18ZM1.817 5.626l16.556 16.556c-.524.33-1.075.62-1.65.866L.951 7.277c.247-.575.537-1.126.866-1.65ZM.322 9.163l14.515 14.515c-.71.172-1.443.282-2.195.322L0 11.358a12 12 0 0 1 .322-2.195Zm-.17 4.862 9.823 9.824a12.02 12.02 0 0 1-9.824-9.824Z" />
        </svg>
      ) : (
        label
          .split(/[\s.]+/, 2)
          .map((word) => Array.from(word)[0])
          .join("")
          .toUpperCase()
      )}
    </span>
  );
}

export function McpApprovalSettings({ marketer = false }: { marketer?: boolean }) {
  const { environment } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProviders();
  const approvals = useScopedSettings((settings) => settings.mcpServerApprovals);
  const confirmations = useScopedSettings((settings) => settings.amicitedConfirmations);
  const updateSettings = useUpdateScopedSettings();
  if (!environment) return null;

  const policy = environment.serverConfig?.managedPolicy;
  const managedReason = (target: ToolApprovalTarget) =>
    policy && approvalSettingLock(policy.lockedSettings, target)
      ? `Managed by ${policy.organization}.`
      : undefined;
  const rows = mcpApprovalRows(
    approvals,
    providersByEnvironment.get(environment.environmentId) ?? [],
  );
  const providerName = ({ driver, displayName }: McpApprovalProvider) => {
    if (marketer && driver === "codex") return "ChatGPT";
    if (marketer && driver === "claudeAgent") return "Claude";
    return displayName ?? PROVIDER_DISPLAY_NAMES[driver] ?? driver;
  };
  const listNames = (providers: readonly McpApprovalProvider[]) =>
    providerList.format([...new Set(providers.map(providerName))]);

  return (
    <SettingsSection {...searchableSetting("tool-approvals")}>
      {rows.map(
        (
          {
            server,
            label,
            builtIn,
            mode,
            isDefault,
            unsupported,
            unconfigured,
            skipsAskInFullAccess,
          },
          index,
        ) => {
          const managed = managedReason({ kind: "mcp", key: server });
          return (
            <Fragment key={server}>
              {index === 1 && (
                <h3 className="px-3 pt-3 pb-1 text-xs font-medium text-muted-foreground sm:px-4">
                  Connected apps
                </h3>
              )}
              <SettingsRow
                title={
                  <span className="flex items-center gap-2.5">
                    <ServerIcon server={server} label={label} builtIn={builtIn} />
                    <span className="wrap-anywhere">{label}</span>
                  </span>
                }
                serverScoped
                managed={managed}
                status={
                  <>
                    {builtIn && <div>Built in</div>}
                    {managed && (
                      <div className="flex items-center gap-1">
                        <Lock aria-hidden="true" className="size-3" />
                        {managed}
                      </div>
                    )}
                    {unsupported.length > 0 && (
                      <div>
                        {listNames(unsupported)} can’t apply this setting and will use the chat’s
                        permission mode.
                      </div>
                    )}
                    {unconfigured.length > 0 && (
                      <div>Not connected in {listNames(unconfigured)}.</div>
                    )}
                    {skipsAskInFullAccess.length > 0 && (
                      <div>{listNames(skipsAskInFullAccess)} doesn’t ask in Full access chats.</div>
                    )}
                    {builtIn && mode === "ask" && <div>Scheduled checks wait for your OK.</div>}
                  </>
                }
                control={
                  <div className="flex min-w-0 flex-col items-start gap-1.5 @min-[32rem]/settings-row:items-end">
                    <ApprovalModes
                      label={`Tool approvals for ${label}`}
                      modes={McpServerApprovalMode.literals}
                      value={mode}
                      onChange={(value) =>
                        updateSettings({ mcpServerApprovals: { [server]: value } })
                      }
                    />
                    {!isDefault && (
                      <Button
                        size="xs"
                        variant="ghost-muted"
                        aria-label={`Restore default for ${label}`}
                        onClick={() => updateSettings({ mcpServerApprovals: { [server]: null } })}
                      >
                        Restore default
                      </Button>
                    )}
                  </div>
                }
              />
              {builtIn && (
                <div className="mx-3 mb-2 rounded-lg bg-muted/50 sm:mx-4">
                  <h4 className="px-3 pt-3 text-xs font-medium text-muted-foreground">
                    AmICited also confirms
                  </h4>
                  {CONFIRMATION_FAMILIES.map(([key, label, Icon]) => (
                    <SettingsRow
                      key={key}
                      className="px-3 py-2 sm:px-3"
                      title={
                        <span className="flex items-center gap-2">
                          <Icon
                            aria-hidden="true"
                            className="size-4 shrink-0 text-muted-foreground"
                          />
                          {label}
                        </span>
                      }
                      description={
                        key === "platformConnections"
                          ? "Switching to a different account or property can erase imported history."
                          : undefined
                      }
                      serverScoped
                      managed={managedReason({ kind: "amicited", key })}
                      control={
                        <div className="flex min-w-0 flex-wrap items-center gap-1.5 @min-[32rem]/settings-row:justify-end">
                          <ApprovalModes<AmicitedConfirmationMode>
                            label={label}
                            modes={CONFIRMATION_MODES}
                            value={confirmations[key] ?? "ask"}
                            onChange={(value) =>
                              updateSettings({ amicitedConfirmations: { [key]: value } })
                            }
                          />
                          {confirmations[key] !== undefined && (
                            <Button
                              size="xs"
                              variant="ghost-muted"
                              aria-label={`Restore default for ${label}`}
                              onClick={() =>
                                updateSettings({ amicitedConfirmations: { [key]: null } })
                              }
                            >
                              Restore default
                            </Button>
                          )}
                        </div>
                      }
                    />
                  ))}
                  <div className="flex min-h-10 flex-wrap items-center justify-between gap-2 px-3 py-2 text-sm">
                    <span className="flex items-center gap-2">
                      <Trash2
                        aria-hidden="true"
                        className="size-4 shrink-0 text-muted-foreground"
                      />
                      Deletes
                    </span>
                    <span className="inline-flex items-center gap-1.5 rounded-lg bg-background px-2.5 py-1 text-xs text-muted-foreground">
                      <Lock aria-hidden="true" className="size-3.5" />
                      Always asks
                    </span>
                  </div>
                </div>
              )}
            </Fragment>
          );
        },
      )}
      <p className="border-t px-3 py-3 text-xs leading-normal text-muted-foreground sm:px-4">
        Chat mode follows the chat’s permission mode. Connected apps can still ask you to confirm
        actions such as spending credits or deleting workspace data. Changes apply to future tool
        approvals and to the next message in existing Claude chats.
      </p>
    </SettingsSection>
  );
}
