import { createFileRoute, Navigate } from "@tanstack/react-router";
import { useWorkspaceMode } from "@amicited/ui-marketing";
import { MarketingHome } from "../marketing";
export const Route = createFileRoute("/_chat/home")({ component: HomeRoute });

function HomeRoute() {
  return useWorkspaceMode() === "developer" ? <Navigate to="/" replace /> : <MarketingHome />;
}
