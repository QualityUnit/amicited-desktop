import {
  BUILT_IN_MCP_SERVER,
  McpConnectionError,
  mcpApprovalServerName,
  type McpConnection,
  type McpConnectionRequest,
  type ProviderInstanceId,
  type ThreadId,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

type Report = Pick<McpConnection, "name" | "status">;
type Action = (request: McpConnectionRequest) => Effect.Effect<string | null, Error | string>;
interface Session {
  readonly id: string;
  readonly action: Action;
  readonly rows: readonly McpConnection[];
}

export const makeMcpConnections = Effect.gen(function* () {
  const sessions = yield* SubscriptionRef.make<ReadonlyMap<ThreadId, Session>>(new Map());
  const open = Effect.fn("McpConnections.open")(function* (
    instanceId: ProviderInstanceId,
    threadId: ThreadId,
    action: Action,
  ) {
    // A replacement process may serve the same thread while the old one drains.
    const id = `${threadId}:${yield* Random.next}`;
    yield* SubscriptionRef.update(sessions, (current) =>
      new Map(current).set(threadId, { id, action, rows: [] }),
    );
    const report = (reports: readonly Report[]) =>
      SubscriptionRef.update(sessions, (current) => {
        if (current.get(threadId)?.id !== id) return current;
        const rows = reports
          .filter(({ name }) => name.trim() && mcpApprovalServerName(name) !== BUILT_IN_MCP_SERVER)
          .map((row) => ({
            session: id,
            threadId,
            instanceId,
            name: row.name,
            status: row.status,
          }));
        return new Map(current).set(threadId, { id, action, rows });
      });
    const close = SubscriptionRef.update(sessions, (current) => {
      if (current.get(threadId)?.id !== id) return current;
      const next = new Map(current);
      next.delete(threadId);
      return next;
    });
    return { report, close };
  });
  const connect = Effect.fn("McpConnections.connect")(function* (input: McpConnectionRequest) {
    const session = [...(yield* SubscriptionRef.get(sessions)).values()].find(
      (entry) => entry.id === input.session,
    );
    const row = session?.rows.find((row) => row.name === input.name);
    if (
      !row ||
      !session ||
      row.status === "disabled" ||
      (input.action === "sign-in" && row.status !== "needs-auth")
    ) {
      return yield* new McpConnectionError({
        message: "This connection changed. Check the current server status and try again.",
      });
    }
    const failure = () =>
      new McpConnectionError({
        message: "The assistant could not connect. Check the server configuration and try again.",
      });
    const url = yield* session
      .action(input)
      .pipe(Effect.timeout("30 seconds"), Effect.mapError(failure));
    if (url !== null) {
      const parsed = URL.parse(url);
      if (
        !parsed ||
        !["https:", "http:"].includes(parsed.protocol) ||
        parsed.username ||
        parsed.password
      )
        return yield* failure();
    }
    return url;
  });
  const changes = SubscriptionRef.changes(sessions).pipe(
    Stream.map((current) => [...current.values()].flatMap((entry) => entry.rows)),
    Stream.changes,
  );
  return { open, connect, changes };
});
