import type { McpConnection, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import type * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import type * as CodexClient from "effect-codex-app-server/client";
import type * as CodexSchema from "effect-codex-app-server/schema";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";

type Connections = McpProviderSessions.McpProviderSessions["Service"]["connections"];
type Status = McpConnection["status"];
type Startup = CodexSchema.V2McpServerStatusUpdatedNotification;

function codexMcpStatus(update: Startup): Status | null {
  switch (update.status) {
    case "ready":
      return "connected";
    case "starting":
      return "pending";
    case "cancelled":
      return null;
    case "failed":
      return update.failureReason === "reauthenticationRequired" ||
        update.error?.includes("mcp login")
        ? "needs-auth"
        : "failed";
  }
}

export const trackCodexMcp = Effect.fn("CodexMcpConnections.track")(function* (
  client: CodexClient.CodexAppServerClient["Service"],
  connections: Connections,
  instanceId: ProviderInstanceId,
) {
  const scope = yield* Scope.Scope;
  const live = new Map<string, Effect.Success<ReturnType<Connections["open"]>>>();
  // Startup can arrive before thread/start returns the native ID.
  const states = new Map<string, Map<string, Status>>();
  const publish = (nativeId: string) =>
    live
      .get(nativeId)
      ?.report(Array.from(states.get(nativeId) ?? [], ([name, status]) => ({ name, status }))) ??
    Effect.void;
  const reload = Effect.suspend(() => client.request("config/mcpServer/reload", undefined));
  const attach = Effect.fn("CodexMcpConnections.attach")(function* (
    nativeId: string,
    threadId: ThreadId,
  ) {
    if (live.has(nativeId)) return;
    const session = yield* connections.open(instanceId, threadId, ({ name, action }) =>
      action === "sign-in"
        ? client
            .request("mcpServer/oauth/login", { threadId: nativeId, name })
            .pipe(Effect.map((reply) => reply.authorizationUrl))
        : reload.pipe(Effect.as(null)),
    );
    live.set(nativeId, session);
    yield* publish(nativeId);
  });
  const detach = Effect.fn("CodexMcpConnections.detach")(function* (nativeId: string) {
    const session = live.get(nativeId);
    live.delete(nativeId);
    states.delete(nativeId);
    if (session) yield* session.close;
  });
  yield* Effect.addFinalizer(() =>
    Effect.forEach(live.values(), (session) => session.close, { discard: true }),
  );
  yield* client.handleServerNotification("mcpServer/startupStatus/updated", (update) =>
    Effect.suspend(() => {
      const id = update.threadId;
      if (!id) return Effect.void;
      const servers = states.get(id) ?? new Map<string, Status>();
      const status = codexMcpStatus(update);
      if (status === null) servers.delete(update.name);
      else servers.set(update.name, status);
      if (!live.has(id) && !states.has(id) && states.size >= live.size + 64) {
        const oldest = [...states.keys()].find((key) => !live.has(key));
        if (oldest) states.delete(oldest);
      }
      states.set(id, servers);
      return publish(id);
    }),
  );
  yield* client.handleServerNotification("mcpServer/oauthLogin/completed", (result) =>
    result.success ? reload.pipe(Effect.ignore, Effect.forkIn(scope), Effect.asVoid) : Effect.void,
  );
  return { attach, detach };
});
