import { createFileRoute } from "@tanstack/react-router";
import { ConnectionsHub } from "../amicited/ConnectionsHub";

export const Route = createFileRoute("/_chat/marketing-settings")({
  validateSearch: (search: Record<string, unknown>): { connect?: string; app?: string } => ({
    ...(typeof search.connect === "string" ? { connect: search.connect } : {}),
    ...(search.connect === "ai-visibility" && typeof search.app === "string"
      ? { app: search.app }
      : {}),
  }),
  component: ConnectionsHub,
});
