import {
  BUILT_IN_MCP_SERVER,
  effectiveMcpServerApproval,
  mcpApprovalServerName,
  type McpServerApprovals,
  type ServerProvider,
} from "@t3tools/contracts";

export function mcpServerDisplayName(server: string) {
  if (mcpApprovalServerName(server) === BUILT_IN_MCP_SERVER) return "AmICited";
  if (server === "github") return "GitHub";
  return server.charAt(0).toUpperCase() + server.slice(1).replaceAll(/[-_]/g, " ");
}

export type McpApprovalProvider = Pick<
  ServerProvider,
  "driver" | "displayName" | "enabled" | "mcpServers"
>;

export function mcpApprovalRows(
  approvals: McpServerApprovals,
  providers: readonly McpApprovalProvider[],
) {
  const enabled = providers.filter((provider) => provider.enabled);
  const unsupported = enabled.filter((provider) => provider.mcpServers === undefined);
  const supported = enabled.flatMap((provider) =>
    provider.mcpServers ? [{ provider, servers: new Set(provider.mcpServers.servers) }] : [],
  );
  const servers = new Set(Object.keys(approvals));
  for (const { servers: configured } of supported) {
    for (const server of configured) servers.add(server);
  }
  servers.delete(BUILT_IN_MCP_SERVER);

  return [BUILT_IN_MCP_SERVER, ...[...servers].sort((a, b) => a.localeCompare(b))].map((server) => {
    const builtIn = server === BUILT_IN_MCP_SERVER;
    const mode = effectiveMcpServerApproval(approvals, server);
    return {
      server,
      label: mcpServerDisplayName(server),
      builtIn,
      mode,
      isDefault: !Object.hasOwn(approvals, server),
      unsupported,
      unconfigured: builtIn
        ? []
        : supported.filter(({ servers }) => !servers.has(server)).map(({ provider }) => provider),
      // Codex skips the prompt when a thread's approval policy is `never`.
      skipsAskInFullAccess:
        mode === "ask"
          ? supported
              .filter(
                ({ provider, servers }) =>
                  provider.driver === "codex" && (builtIn || servers.has(server)),
              )
              .map(({ provider }) => provider)
          : [],
    };
  });
}
