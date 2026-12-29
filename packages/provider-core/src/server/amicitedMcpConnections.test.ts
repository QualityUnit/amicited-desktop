import { describe, expect, it } from "@effect/vitest";
import { BUILT_IN_MCP_SERVER, ProviderInstanceId, ThreadId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { makeMcpConnections } from "./amicitedMcpConnections.ts";

const instance = ProviderInstanceId.make("codex");
const thread = ThreadId.make("first");
const name = "calendar";
const login = "https://example.test/authorize";

describe("live MCP connections", () => {
  it.effect(
    "routes sign-in to the reporting chat and ignores a replaced process's late reports",
    () =>
      Effect.gen(function* () {
        const connections = yield* makeMcpConnections;
        const snapshot = connections.changes.pipe(
          Stream.runHead,
          Effect.map((option) => (option._tag === "Some" ? option.value : [])),
        );
        const first = yield* connections.open(instance, thread, () => Effect.succeed(login));
        const second = yield* connections.open(instance, ThreadId.make("other"), () =>
          Effect.die("wrong chat"),
        );
        yield* first.report([
          { name, status: "needs-auth" },
          { name: BUILT_IN_MCP_SERVER, status: "failed" },
          { name: BUILT_IN_MCP_SERVER + "-direct", status: "failed" },
        ]);
        yield* second.report([{ name, status: "connected" }]);
        const rows = yield* snapshot;
        expect(rows.map((row) => row.status)).toEqual(["needs-auth", "connected"]);
        const input = { name, session: rows[0]!.session, action: "sign-in" as const };
        expect(yield* connections.connect(input)).toBe(login);
        expect(yield* Effect.isFailure(connections.connect({ ...input, name: "another" }))).toBe(
          true,
        );
        const replacement = yield* connections.open(instance, thread, () => Effect.succeed(null));
        yield* replacement.report([{ name, status: "connected" }]);
        yield* first.report([{ name, status: "failed" }]);
        yield* first.close;
        expect(yield* Effect.isFailure(connections.connect(input))).toBe(true);
        expect((yield* snapshot).map((row) => row.status)).toEqual(["connected", "connected"]);
        yield* replacement.close;
        yield* second.close;
        expect(yield* snapshot).toEqual([]);
      }),
  );

  it.effect(
    "rejects unsafe authorization links and keeps provider error details off the wire",
    () =>
      Effect.gen(function* () {
        for (const result of [
          Effect.succeed("javascript:alert(1)"),
          Effect.fail("private token"),
        ]) {
          const connections = yield* makeMcpConnections;
          const live = yield* connections.open(instance, thread, () => result);
          yield* live.report([{ name, status: "needs-auth" }]);
          const rows = yield* Stream.runHead(connections.changes);
          if (rows._tag === "None") return yield* Effect.die("Missing snapshot");
          const error = yield* Effect.flip(
            connections.connect({ session: rows.value[0]!.session, name, action: "sign-in" }),
          );
          expect(error._tag).toBe("McpConnectionError");
          expect(error.message).not.toContain("private token");
        }
      }),
  );
});
