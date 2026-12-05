import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as HostProcess from "@t3tools/shared/HostProcess";

import type { ManagedPolicyDocument } from "@t3tools/contracts";

import * as ProductUsage from "../amicited/ProductUsage.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AnalyticsService from "./AnalyticsService.ts";

const WORKSPACE = "6f1c8a62-0d4e-4c9b-9a51-3d2f7e8b1c00";
const decodeReport = Schema.decodeUnknownSync(Schema.fromJsonString(ProductUsage.UsageReport));

interface Sent {
  readonly authorization: string | undefined;
  readonly raw: string;
  readonly report: ProductUsage.UsageReport;
}

/** A FlowHunt endpoint that answers `status.current` and keeps every body it was sent. */
const flowhunt = (initial: number) => {
  const status = { current: initial };
  const sent: Sent[] = [];
  const client = HttpClient.make((request) => {
    if (request.body._tag === "Uint8Array") {
      const raw = new TextDecoder().decode(request.body.body);
      sent.push({ authorization: request.headers.authorization, raw, report: decodeReport(raw) });
    }
    return Effect.succeed(
      HttpClientResponse.fromWeb(request, new Response(null, { status: status.current })),
    );
  });
  return { client, sent, status };
};

const usageLayer = (
  client: HttpClient.HttpClient,
  options: {
    readonly workspace?: string | undefined;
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
            token: () => Effect.succeed("desktop-token"),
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
const flush = Effect.flatMap(AnalyticsService.AnalyticsService, (analytics) => analytics.flush);
const queued = Effect.flatMap(SqlClient.SqlClient, (sql) =>
  Effect.map(
    Effect.all([
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM amicited_usage_counts`,
      sql<{ n: number }>`SELECT COUNT(*) AS n FROM amicited_usage_reports`,
    ]),
    ([[counts], [reports]]) => (counts?.n ?? 0) + (reports?.n ?? 0),
  ),
);
const total = (sent: readonly Sent[]) =>
  sent.flatMap((s) => s.report.features).reduce((sum, feature) => sum + feature.count, 0);

it.layer(Layer.mergeAll(NodeServices.layer, NodeCrypto.layer))("AnalyticsService", (it) => {
  it.effect("sends nothing while usage data is off by setting, environment or policy", () =>
    Effect.gen(function* () {
      const policy = { schemaVersion: 1, organization: "Example Corp" } as const;
      for (const options of [
        { env: { T3CODE_TELEMETRY_ENABLED: false } },
        { policy: { ...policy, limits: { telemetry: false } } },
      ]) {
        const endpoint = flowhunt(204);
        yield* Effect.gen(function* () {
          yield* record("client.turn.requested", { surface: "desktop" });
          yield* flush;
        }).pipe(Effect.provide(usageLayer(endpoint.client, options)));
        assert.deepEqual(endpoint.sent, []);
        assert.equal(yield* queued, 0);
      }

      // Turning the setting off drops what was queued, so turning it back on sends none of it.
      const endpoint = flowhunt(503);
      yield* Effect.gen(function* () {
        const settings = yield* ServerSettings.ServerSettingsService;
        yield* record("client.turn.requested", { surface: "desktop" });
        yield* flush;
        yield* settings.updateSettings({ usageAnalyticsEnabled: false }).pipe(Effect.orDie);
        yield* record("client.turn.requested", { surface: "desktop" });
        yield* flush;
        assert.equal(yield* queued, 0);
        endpoint.status.current = 204;
        yield* settings.updateSettings({ usageAnalyticsEnabled: true }).pipe(Effect.orDie);
        const before = endpoint.sent.length;
        yield* flush;
        assert.equal(endpoint.sent.length, before);
      }).pipe(Effect.provide(usageLayer(endpoint.client)));
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("waits for desktop shell consent before counting", () =>
    Effect.gen(function* () {
      const env: NodeJS.ProcessEnv = { T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING: "1" };
      const endpoint = flowhunt(204);
      yield* Effect.gen(function* () {
        yield* record("client.turn.requested");
        yield* flush;
        env.T3CODE_TELEMETRY_ENABLED = "false";
        delete env.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING;
        yield* record("client.turn.requested");
        yield* flush;
        env.T3CODE_TELEMETRY_ENABLED = "true";
        yield* record("feature.used", { feature: "thread.fork" });
        yield* flush;
      }).pipe(
        Effect.provide(usageLayer(endpoint.client)),
        Effect.provideService(HostProcess.Environment, env),
      );
      assert.deepEqual(
        endpoint.sent.flatMap((s) => s.report.features.map((f) => f.feature)),
        ["thread.fork"],
      );
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("counts nothing without a signed-in workspace", () =>
    Effect.gen(function* () {
      const endpoint = flowhunt(204);
      yield* Effect.gen(function* () {
        yield* record("client.turn.requested");
        yield* flush;
      }).pipe(Effect.provide(usageLayer(endpoint.client, { workspace: undefined })));
      assert.deepEqual(endpoint.sent, []);
      assert.equal(yield* queued, 0);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("sends only allowlisted fields, never prompts, paths, ids or tokens", () =>
    Effect.gen(function* () {
      const endpoint = flowhunt(204);
      const secrets = {
        prompt: "SECRET-PROMPT write my launch post",
        text: "SECRET-RESPONSE",
        threadId: "thread-SECRET-ID",
        projectId: "project-SECRET-ID",
        cwd: "/home/someone/SECRET-PATH",
        accessToken: "SECRET-TOKEN",
        model: "SECRET-MODEL",
        inputTokens: 98765,
      };
      yield* Effect.gen(function* () {
        yield* record("client.turn.requested", { surface: "desktop", ...secrets });
        yield* record("feature.used", { feature: "thread.fork", ...secrets });
        yield* record("provider.request.completed", {
          provider: "claudeAgent",
          requestKind: "user",
          terminalStatus: "completed",
          ...secrets,
        });
        yield* record("mcp.tool.invoked", {
          tool: "amicited_tracking",
          callerProvider: "codex",
          outcome: "ok",
          ...secrets,
        });
        yield* record("amicited.visibility.run", {
          trigger: "on_demand",
          outcome: "complete",
          ...secrets,
        });
        yield* flush;
      }).pipe(Effect.provide(usageLayer(endpoint.client)));

      assert.equal(endpoint.sent.length, 1);
      const [sent] = endpoint.sent;
      assert.equal(sent?.authorization, "Bearer desktop-token");
      assert.notMatch(sent?.raw ?? "", /SECRET|98765/);
      const body = JSON.parse(sent?.raw ?? "{}") as Record<string, unknown>;
      assert.deepEqual(Object.keys(body).sort(), [
        "active",
        "app",
        "day",
        "features",
        "report_id",
        "workspace_id",
      ]);
      for (const feature of sent?.report.features ?? [])
        assert.deepEqual(Object.keys(feature).sort(), [
          "channel",
          "client",
          "count",
          "error_count",
          "feature",
          "feature_group",
        ]);
      assert.equal(sent?.report.app, "amicited_desktop");
      assert.equal(sent?.report.workspace_id, WORKSPACE);
      assert.equal(sent?.report.day, "19700101");
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("sends a day's counts once, after a restart, with the same report id on retry", () =>
    Effect.gen(function* () {
      const offline = flowhunt(503);
      yield* Effect.gen(function* () {
        for (let i = 0; i < 3; i += 1)
          yield* record("client.turn.requested", { surface: "desktop" });
      }).pipe(Effect.provide(usageLayer(offline.client)));
      // The shutdown flush tried and failed; the counts stay queued for the next launch.
      assert.equal(offline.sent.length, 1);

      const online = flowhunt(204);
      yield* Effect.gen(function* () {
        yield* record("client.turn.requested", { surface: "desktop" });
        yield* record("client.turn.requested", { surface: "desktop" });
        yield* flush;
        yield* flush;
      }).pipe(Effect.provide(usageLayer(online.client)));

      assert.equal(online.sent[0]?.report.report_id, offline.sent[0]?.report.report_id);
      assert.equal(total(online.sent), 5);
      assert.equal(online.sent.filter((s) => s.report.active !== undefined).length, 1);
      assert.deepEqual(online.sent[0]?.report.active, {
        at: "1970-01-01T00:00:00.000Z",
        feature_group: "agent",
        feature: "turn_requested",
        client: "desktop",
        channel: "",
      });
      assert.equal(yield* queued, 0);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );

  it.effect("drops counts GA4 would refuse, 71 hours after their day ends", () =>
    Effect.gen(function* () {
      const offline = flowhunt(503);
      yield* record("client.turn.requested").pipe(Effect.provide(usageLayer(offline.client)));
      yield* TestClock.adjust("4 days");
      const online = flowhunt(204);
      yield* flush.pipe(Effect.provide(usageLayer(online.client)));
      assert.deepEqual(online.sent, []);
      assert.equal(yield* queued, 0);
    }).pipe(Effect.provide(Sqlite.layerMemory)),
  );
});
