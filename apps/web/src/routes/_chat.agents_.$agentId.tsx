import { createFileRoute } from "@tanstack/react-router";
import { ScheduledTaskId } from "@t3tools/contracts";

import { AgentsPage } from "../amicited/AgentsPage";

export const Route = createFileRoute("/_chat/agents_/$agentId")({
  component: AgentDetailRoute,
});

function AgentDetailRoute() {
  return <AgentsPage agentId={ScheduledTaskId.make(Route.useParams().agentId)} />;
}
