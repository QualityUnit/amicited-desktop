import { McpServerApprovalMode, PROVIDER_DISPLAY_NAMES } from "@t3tools/contracts";

import { useSettingsScope } from "../components/settings/SettingsScopeContext";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { searchableSetting } from "../components/settings/settingsSearch";
import {
  useScopedSettings,
  useUpdateScopedSettings,
} from "../components/settings/useScopedSettings";
import { Button } from "../components/ui/button";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useEnvironmentProviders } from "../state/environments";
import { mcpApprovalRows, type McpApprovalProvider } from "./mcpApprovals.logic";

const MODE_LABELS = {
  inherit: "Use chat's permission mode",
  ask: "Ask every time",
  allow: "Allow without asking",
} satisfies Record<McpServerApprovalMode, string>;

const providerList = new Intl.ListFormat("en");

export function McpApprovalSettings({ marketer = false }: { marketer?: boolean }) {
  const { environment } = useSettingsScope();
  const providersByEnvironment = useEnvironmentProviders();
  const approvals = useScopedSettings((settings) => settings.mcpServerApprovals);
  const updateSettings = useUpdateScopedSettings();
  if (!environment) return null;

  const policy = environment.serverConfig?.managedPolicy;
  const managedReason = (server: string) => {
    if (!policy) return undefined;
    // A dot within the provider's server name is part of the key.
    const locked =
      policy.lockedSettings.includes("mcpServerApprovals") ||
      policy.lockedSettings.includes(`mcpServerApprovals.${server}`);
    return locked ? `Managed by ${policy.organization}.` : undefined;
  };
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
      <p className="px-3 py-3 text-xs leading-normal text-muted-foreground sm:px-4">
        Connected apps can still ask you to confirm actions such as spending credits or deleting
        workspace data. Administrator policies still apply. Changes apply to new chats and to the
        next message in existing Claude chats.
      </p>
      {rows.map(
        ({
          server,
          label,
          builtIn,
          mode,
          isDefault,
          unsupported,
          unconfigured,
          skipsAskInFullAccess,
        }) => (
          <SettingsRow
            key={server}
            title={<span className="wrap-anywhere">{label}</span>}
            serverScoped
            managed={managedReason(server)}
            description={builtIn ? "Built in" : undefined}
            status={
              <>
                {isDefault && <div>Default</div>}
                {unsupported.length > 0 && (
                  <div>
                    {listNames(unsupported)} can’t apply this setting and will use the chat’s
                    permission mode.
                  </div>
                )}
                {unconfigured.length > 0 && <div>Not connected in {listNames(unconfigured)}.</div>}
                {skipsAskInFullAccess.length > 0 && (
                  <div>{listNames(skipsAskInFullAccess)} doesn’t ask in Full access chats.</div>
                )}
                {builtIn && mode === "ask" && <div>Scheduled checks wait for your OK.</div>}
              </>
            }
            control={
              <div className="flex w-full flex-col items-end gap-1.5">
                <Select<McpServerApprovalMode>
                  value={mode}
                  items={MODE_LABELS}
                  onValueChange={(value) => {
                    if (value !== null) updateSettings({ mcpServerApprovals: { [server]: value } });
                  }}
                >
                  <SelectTrigger size="sm" aria-label={`Tool approvals for ${label}`}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup align="end" alignItemWithTrigger={false}>
                    {McpServerApprovalMode.literals.map((value) => (
                      <SelectItem key={value} value={value}>
                        {MODE_LABELS[value]}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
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
        ),
      )}
    </SettingsSection>
  );
}
