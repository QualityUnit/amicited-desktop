import { Lock } from "lucide-react";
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
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import { useEnvironmentProviders } from "../state/environments";
import { mcpApprovalRows, type McpApprovalProvider } from "./mcpApprovals.logic";
import { approvalSettingLock, type ToolApprovalTarget } from "./toolApprovalActions";

const MODE_LABELS = {
  inherit: "Use chat's permission mode",
  ask: "Ask every time",
  allow: "Allow without asking",
} satisfies Record<McpServerApprovalMode, string>;

const CONFIRMATION_FAMILIES = [
  ["checks", "Checks that use credits"],
  ["changes", "Changes to your workspace"],
] as const;

const CONFIRMATION_LABELS = {
  ask: MODE_LABELS.ask,
  allow: MODE_LABELS.allow,
};

const providerList = new Intl.ListFormat("en");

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
      <p className="px-3 py-3 text-xs leading-normal text-muted-foreground sm:px-4">
        Connected apps can still ask you to confirm actions such as spending credits or deleting
        workspace data. Administrator policies still apply. Connection preferences are applied to
        future tool approvals and to the next message in existing Claude chats.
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
          <Fragment key={server}>
            <SettingsRow
              title={<span className="wrap-anywhere">{label}</span>}
              serverScoped
              managed={managedReason({ kind: "mcp", key: server })}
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
                <div className="flex w-full flex-col items-end gap-1.5">
                  <Select<McpServerApprovalMode>
                    value={mode}
                    items={MODE_LABELS}
                    onValueChange={(value) => {
                      if (value !== null)
                        updateSettings({ mcpServerApprovals: { [server]: value } });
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
            {builtIn && (
              <div className="px-3 sm:px-4">
                <h3 className="pt-2.5 pb-0.5 text-xs font-medium text-muted-foreground">
                  AmICited confirms
                </h3>
                {CONFIRMATION_FAMILIES.map(([key, label]) => (
                  <div key={key} className="border-border [&+&]:border-t">
                    <SettingsRow
                      className="min-h-11 px-0 py-2 sm:px-0"
                      title={label}
                      serverScoped
                      managed={managedReason({ kind: "amicited", key })}
                      control={
                        <div className="flex w-max max-w-full flex-wrap items-center justify-end gap-1.5">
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
                          <div className="w-max shrink-0">
                            <Select<AmicitedConfirmationMode>
                              value={confirmations[key] ?? "ask"}
                              items={CONFIRMATION_LABELS}
                              onValueChange={(value) => {
                                if (value !== null)
                                  updateSettings({ amicitedConfirmations: { [key]: value } });
                              }}
                            >
                              <SelectTrigger size="sm" aria-label={label}>
                                <SelectValue />
                              </SelectTrigger>
                              <SelectPopup align="end" alignItemWithTrigger={false}>
                                <SelectItem value="ask">{CONFIRMATION_LABELS.ask}</SelectItem>
                                <SelectItem value="allow">{CONFIRMATION_LABELS.allow}</SelectItem>
                              </SelectPopup>
                            </Select>
                          </div>
                        </div>
                      }
                    />
                  </div>
                ))}
                <div className="flex min-h-11 items-center justify-between gap-2 border-t border-border text-sm">
                  <span>Deletes</span>
                  <span className="flex items-center gap-1.5 text-body text-muted-foreground">
                    <Lock aria-hidden className="size-[13px]" />
                    Always asks
                  </span>
                </div>
              </div>
            )}
          </Fragment>
        ),
      )}
    </SettingsSection>
  );
}
