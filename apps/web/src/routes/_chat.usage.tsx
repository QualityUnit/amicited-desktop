import { createFileRoute } from "@tanstack/react-router";
import { useWorkspaceMode } from "@amicited/ui-marketing";

import { UsagePage } from "../components/usage/UsagePage";

// AmICited extension: marketer mode renders Usage over its current page from the marketing boundary.
function UsageRoute() {
  return useWorkspaceMode() === "marketer" ? null : <UsagePage />;
}

export const Route = createFileRoute("/_chat/usage")({
  validateSearch: (search: Record<string, unknown>): { tab?: "workers" } =>
    search.tab === "workers" ? { tab: "workers" } : {},
  component: UsageRoute,
});
