import { WorkspaceModeControl } from "@amicited/ui-marketing";
import { Switch } from "../components/ui/switch";

import { createFileRoute, useNavigate } from "@tanstack/react-router";

import { GeneralSettingsPanel } from "../components/settings/SettingsPanels";

const renderModeSwitch = (checked: boolean, onCheckedChange: (checked: boolean) => void) => (
  <Switch aria-label="Developer features" checked={checked} onCheckedChange={onCheckedChange} />
);
function SettingsGeneralRoute() {
  const navigate = useNavigate();
  return (
    <>
      <GeneralSettingsPanel
        workspaceModeControl={
          <WorkspaceModeControl
            control={(checked, change) =>
              renderModeSwitch(checked, (next) => {
                change(next);
                if (!next) void navigate({ to: "/home" });
              })
            }
          />
        }
      />
    </>
  );
}

export const Route = createFileRoute("/_chat/settings/general")({
  validateSearch: (search: Record<string, unknown>): { section?: "workspaces" } =>
    search.section === "workspaces" ? { section: "workspaces" } : {},
  component: SettingsGeneralRoute,
});
