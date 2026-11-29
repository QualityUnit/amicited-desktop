import { createFileRoute } from "@tanstack/react-router";
import { ThreadId } from "@t3tools/contracts";

import { AgentsPage } from "../amicited/AgentsPage";

export const Route = createFileRoute("/_chat/agents")({
  validateSearch: (search: Record<string, unknown>) =>
    typeof search.draftChat === "string" && search.draftChat.trim()
      ? { draftChat: ThreadId.make(search.draftChat) }
      : {},
  component: AgentsRoute,
});

function AgentsRoute() {
  const { draftChat } = Route.useSearch();
  return <AgentsPage {...(draftChat ? { draftChat } : {})} />;
}
