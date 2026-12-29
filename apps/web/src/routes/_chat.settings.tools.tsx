import { createFileRoute } from "@tanstack/react-router";
import { McpTools } from "../amicited/McpTools";
import { SettingsPageContainer } from "../components/settings/settingsLayout";

export const Route = createFileRoute("/_chat/settings/tools")({
  component: () => (
    <SettingsPageContainer>
      <McpTools />
    </SettingsPageContainer>
  ),
});
