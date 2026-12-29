import { expect, it } from "@effect/vitest";
import { ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as McpProviderSessions from "@t3tools/provider-core/server/McpProviderSessions";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { trackClaudeMcp } from "./ClaudeMcpConnections.ts";

it.effect("settles Claude startup, then checks the server again after browser sign-in", () =>
  Effect.gen(function* () {
    const { connections } = yield* McpProviderSessions.McpProviderSessions;
    const name = "calendar";
    const url = "https://example.test/authorize";
    let connected = false;
    const query = yield* trackClaudeMcp(
      {
        connectMcp: (server, action) =>
          Effect.sync(() => {
            if (server !== name) throw new Error("Wrong server");
            if (action === "sign-in") return url;
            connected = true;
            return null;
          }),
        mcpServerStatus: Effect.sync(
          () =>
            [
              {
                name,
                status: connected ? "connected" : "needs-auth",
                config: { type: "http", url: "https://private.example.test" },
              },
              { name: "internal", scope: "claudeai", status: "failed" },
            ] as const,
        ),
      },
      connections,
      ProviderInstanceId.make("claudeAgent"),
      ThreadId.make("chat"),
    );
    const snapshot = connections.changes.pipe(
      Stream.runHead,
      Effect.map((option) => (option._tag === "Some" ? option.value : [])),
    );
    yield* query.report([{ name, status: "pending" }]);
    yield* query.settle()!;
    const rows = yield* snapshot;
    expect(rows).toHaveLength(1);
    expect(rows[0]?.status).toBe("needs-auth");
    expect(rows[0]).not.toHaveProperty("config");
    const target = { session: rows[0]!.session, name };
    expect(yield* connections.connect({ ...target, action: "sign-in" })).toBe(url);
    expect((yield* snapshot)[0]?.status).toBe("needs-auth");
    yield* connections.connect({ ...target, action: "reconnect" });
    expect((yield* snapshot)[0]?.status).toBe("connected");
    yield* query.close;
    expect(yield* snapshot).toEqual([]);
  }).pipe(Effect.provide(McpProviderSessions.layer)),
);
