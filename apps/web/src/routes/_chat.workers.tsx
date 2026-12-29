import { createFileRoute } from "@tanstack/react-router";

import { WorkersPage } from "../amicited/workers/WorkersPage";

export const Route = createFileRoute("/_chat/workers")({
  component: WorkersPage,
});
