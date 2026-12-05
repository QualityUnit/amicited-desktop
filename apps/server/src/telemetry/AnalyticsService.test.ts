import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HostProcess from "@t3tools/shared/HostProcess";

import type { ManagedPolicyDocument } from "@t3tools/contracts";

import * as ProductUsage from "../amicited/ProductUsage.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

const WORKSPACE = "6f1c8a62-0d4e-4c9b-9a51-3d2f7e8b1c00";
const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(ProductUsage.UsageEvent));

interface Sent {
  readonly authorization: string | undefined;
  readonly raw: string;
  readonly event: ProductUsage.UsageEvent;
}

/**
 * A FlowHunt endpoint that answers each request with the next of `answers` (the last one
 * repeats) and hands every request to `sent` as it arrives.
 */
const flowhunt = Effect.fn(function* (answers: ReadonlyArray<number>, accepted = true) {
  const sent = yield* Queue.unbounded<Sent>();
  let index = 0;
  const client = HttpClient.make((request) =>
    Effect.gen(function* () {
      if (request.body._tag === "Uint8Array") {
        const raw = new TextDecoder().decode(request.body.body);
        yield* Queue.offer(sent, {
          authorization: request.headers.authorization,
          raw,
          event: decodeEvent(raw),
        });
      }
      const status = answers[Math.min(index, answers.length - 1)] ?? 202;
      index += 1;
      return HttpClientResponse.fromWeb(
        request,
        new Response(JSON.stringify({ accepted }), { status }),
      );
    }),
  );
  return { client, sent };
});

const usageLayer = (
  client: HttpClient.HttpClient,
  options: {
    readonly workspace?: string | undefined;
    readonly token?: string | undefined;
    readonly env?: Record<string, unknown>;
    readonly policy?: ManagedPolicyDocument;
  } = {},
) =>
  AnalyticsService.layer.pipe(
    Layer.provide(
      ConfigProvider.layer(
        ConfigProvider.fromUnknown({ T3CODE_TELEMETRY_ENABLED: true, ...options.env }),
      ),
    ),
    Layer.provide(
      Layer.mergeAll(
        Layer.succeed(HttpClient.HttpClient, client),
        ManagedPolicy.layerTest(options.policy),
        Layer.succeed(
          ProductUsage.ProductUsageAccount,
          ProductUsage.ProductUsageAccount.of({
            workspace: Effect.succeed("workspace" in options ? options.workspace : WORKSPACE),
            token: () => Effect.succeed("token" in options ? options.token : "desktop-token"),
            endpoint: "http://flowhunt.test/v2/amicited/desktop/usage",
          }),
        ),
      ),
    ),
    Layer.provideMerge(ServerSettings.layerTest()),
  );

const record = (event: string, properties?: Readonly<Record<string, unknown>>) =>
  Effect.flatMap(AnalyticsService.AnalyticsService, (analytics) =>
    analytics.record(event, properties),
  );
const turn = record("client.turn.requested", { surface: "desktop" });
/** Runs every pending retry: the longest backoff is 64 s, so an hour covers them all. */
const waitOutRetries = TestClock.adjust("1 hour");

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AnalyticsService", (it) => {
  it.effect("sends nothing while usage data is off or account consent is missing", () =>
    Effect.gen(function* () {
      const policy = { schemaVersion: 1, organization: "Example Corp" } as const;
      for (const options of [
        { env: { T3CODE_TELEMETRY_ENABLED: false } },
        { policy: { ...policy, limits: { telemetry: false } } },
        { workspace: undefined },
        { token: undefined },
      ]) {
        const endpoint = yield* flowhunt([202]);
        yield* Effect.gen(function* () {
          yield* turn;
          yield* waitOutRetries;
        }).pipe(Effect.provide(usageLayer(endpoint.client, options)));
        assert.equal(yield* Queue.size(endpoint.sent), 0, JSON.stringify(options));
      }

      const endpoint = yield* flowhunt([202]);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* settings.updateSettings({ usageAnalyticsEnabled: false }).pipe(Effect.orDie);
        yield* turn;
        yield* waitOutRetries;
      }).pipe(Effect.provide(usageLayer(endpoint.client)));
      assert.equal(yield* Queue.size(endpoint.sent), 0);
    }),
  );

  it.effect("waits for desktop shell consent before sending", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING: "1" };
      const endpoint = yield* flowhunt([202]);
      yield* Effect.gen(function* () {
        yield* turn;
        env.T3CODE_TELEMETRY_ENABLED = "false";
        delete env.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING;
        yield* turn;
        env.T3CODE_TELEMETRY_ENABLED = "true";
        yield* record("feature.used", { feature: "thread.fork" });
        const sent = yield* Queue.take(endpoint.sent);
        assert.equal(sent.event.feature, "thread.fork");
        yield* waitOutRetries;
      }).pipe(
        Effect.provide(usageLayer(endpoint.client)),
        Effect.provideService(HostProcess.Environment, env),
      );
      assert.equal(yield* Queue.size(endpoint.sent), 0);
    }),
  );

  it.effect("sends each occurrence as its own flat event with only the contract's fields", () =>
    Effect.gen(function* () {
      const endpoint = yield* flowhunt([202]);
      const secrets = {
        prompt: "SECRET-PROMPT write my launch post",
        threadId: "thread-SECRET-ID",
        cwd: "/home/someone/SECRET-PATH",
        accessToken: "SECRET-TOKEN",
        model: "SECRET-MODEL",
        inputTokens: 98765,
      };
      const [first, second, tool] = yield* Effect.gen(function* () {
        yield* record("client.turn.requested", { surface: "desktop", ...secrets });
        yield* record("client.turn.requested", { surface: "desktop", ...secrets });
        yield* record("mcp.tool.invoked", {
          tool: "issue_upsert",
          callerProvider: "codex",
          outcome: "error",
          ...secrets,
        });
        return [
          yield* Queue.take(endpoint.sent),
          yield* Queue.take(endpoint.sent),
          yield* Queue.take(endpoint.sent),
        ];
      }).pipe(Effect.provide(usageLayer(endpoint.client)));

      assert.notEqual(first?.event.event_id, second?.event.event_id);
      assert.deepEqual(
        { ...first?.event, event_id: "", occurred_at: "" },
        {
          event_id: "",
          workspace_id: WORKSPACE,
          occurred_at: "",
          feature_group: "agent",
          feature: "turn_requested",
          client: "desktop",
          channel: "",
          active: true,
          error: false,
        },
      );
      assert.match(first?.event.occurred_at ?? "", /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/);
      assert.include(tool?.event, {
        feature_group: "local_tool",
        feature: "issue_upsert",
        error: true,
      });
      for (const sent of [first, second, tool]) {
        assert.equal(sent?.authorization, "Bearer desktop-token");
        assert.notMatch(sent?.raw ?? "", /SECRET|98765/);
        // No aggregate fields: no app, day, report_id, features, count or error_count.
        assert.deepEqual(Object.keys(JSON.parse(sent?.raw ?? "{}") as object).sort(), [
          "active",
          "channel",
          "client",
          "error",
          "event_id",
          "feature",
          "feature_group",
          "occurred_at",
          "workspace_id",
        ]);
      }
    }),
  );

  it.effect("retries a transient failure with the same event id and time, and nothing else", () =>
    Effect.gen(function* () {
      const endpoint = yield* flowhunt([503, 502, 202]);
      const attempts = yield* Effect.gen(function* () {
        yield* turn;
        const attempts = [yield* Queue.take(endpoint.sent)];
        yield* TestClock.adjust("2 seconds");
        attempts.push(yield* Queue.take(endpoint.sent));
        yield* TestClock.adjust("4 seconds");
        attempts.push(yield* Queue.take(endpoint.sent));
        // Accepted: no further retry, and no periodic flush sends anything later.
        yield* waitOutRetries;
        return attempts;
      }).pipe(Effect.provide(usageLayer(endpoint.client)));
      assert.equal(new Set(attempts.map((a) => a.raw)).size, 1);
      assert.equal(yield* Queue.size(endpoint.sent), 0);
    }),
  );

  it.effect("does not retry refusals or an endpoint with collection off", () =>
    Effect.gen(function* () {
      for (const [status, accepted] of [
        [400, true],
        [401, true],
        [403, true],
        [422, true],
        [202, false],
      ] as const) {
        const endpoint = yield* flowhunt([status], accepted);
        yield* Effect.gen(function* () {
          yield* turn;
          yield* Queue.take(endpoint.sent);
          yield* waitOutRetries;
        }).pipe(Effect.provide(usageLayer(endpoint.client)));
        assert.equal(yield* Queue.size(endpoint.sent), 0, `${status} ${accepted}`);
      }
    }),
  );
});
