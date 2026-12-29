import type { McpConnection, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { ClaudeAgentSdkQuerySession } from "../orchestration-v2/Adapters/ClaudeAdapterV2.ts";

export const decodeMcpAuth = Schema.decodeUnknownEffect(
  Schema.Struct({
    authUrl: Schema.optional(Schema.String),
    requiresUserAction: Schema.optional(Schema.Boolean),
  }),
);

interface ClaudeServer {
  readonly name: string;
  readonly status: string;
  readonly source?: string;
  readonly scope?: string;
}

function claudeMcpReports(servers: readonly ClaudeServer[]) {
  return servers.flatMap((server): Pick<McpConnection, "name" | "status">[] => {
    if (server.scope === "claudeai" || server.source === "claudeai") return [];
    const { name, status } = server;
    switch (status) {
      case "connected":
      case "failed":
      case "needs-auth":
      case "disabled":
      case "pending":
        return [{ name, status }];
      default:
        return [];
    }
  });
}

export const trackClaudeMcp = Effect.fn("ClaudeMcpConnections.track")(function* (
  query: Pick<ClaudeAgentSdkQuerySession, "mcpServerStatus" | "connectMcp">,
  connections: McpProviderSessions.McpProviderSessions["Service"]["connections"],
  instanceId: ProviderInstanceId,
  threadId: ThreadId,
) {
  let pending = false;
  let revision = 0;
  const session = yield* connections.open(
    instanceId,
    threadId,
    Effect.fn("ClaudeMcpConnections.connect")(function* ({ name, action }) {
      if (!query.connectMcp) return yield* Effect.fail("MCP controls are unavailable");
      const url = yield* query.connectMcp(name, action);
      if (url === null) yield* refresh;
      return url;
    }),
  );
  const report = (servers: readonly ClaudeServer[]): Effect.Effect<void> => {
    revision++;
    const rows = claudeMcpReports(servers);
    pending = rows.some((row) => row.status === "pending");
    return session.report(rows);
  };
  const refresh = Effect.gen(function* () {
    const start = ++revision;
    const servers = yield* query.mcpServerStatus.pipe(Effect.timeout("5 seconds"));
    if (revision === start) yield* report(servers);
  });
  return {
    report,
    close: session.close,
    settle: () => (pending ? refresh.pipe(Effect.ignore) : undefined),
  };
});
