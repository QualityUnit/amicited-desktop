import { useNavigate } from "@tanstack/react-router";
import { SettingsIcon, TriangleAlertIcon } from "lucide-react";
import type { McpConnection } from "@t3tools/contracts";
import { useMcpConnections } from "../rpc/amicitedMcp";
import { SidebarMenu, SidebarMenuButton, SidebarMenuItem } from "../components/ui/sidebar";

export function needsMcpAttention(row: McpConnection) {
  return row.status === "needs-auth" || row.status === "failed";
}

export function McpSettingsIcon() {
  const { rows } = useMcpConnections();
  return (
    <>
      <SettingsIcon />
      {rows.some(needsMcpAttention) && (
        <span
          aria-hidden
          className="absolute right-1 top-1 size-2 rounded-full bg-warning ring-2 ring-sidebar"
        />
      )}
    </>
  );
}

export function McpWarning() {
  const { rows } = useMcpConnections();
  const navigate = useNavigate();
  const count = new Set(
    rows.filter(needsMcpAttention).map((row) => JSON.stringify([row.instanceId, row.name])),
  ).size;
  if (!count) return null;
  const message =
    count === 1 ? "1 MCP server needs attention" : `${count} MCP servers need attention`;
  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <SidebarMenuButton
          size="lg"
          aria-label={message}
          title={message}
          onClick={() => void navigate({ to: "/settings/tools", replace: true })}
        >
          <div className="text-warning">
            <TriangleAlertIcon className="size-4" />
          </div>
          <div className="whitespace-normal leading-tight max-md:sr-only">{message}</div>
        </SidebarMenuButton>
      </SidebarMenuItem>
    </SidebarMenu>
  );
}
