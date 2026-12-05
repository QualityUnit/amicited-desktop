// Product usage for FlowHunt's GA4 "product usage" property, sent through FlowHunt's backend in
// its schema. Desktop counts per workspace, UTC day and feature; FlowHunt adds plan, is_internal
// and actor and owns the workspace_active lock it shares with its own events.
import * as Clock from "effect/Clock";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as SqlClient from "effect/sql/SqlClient";

import { AmicitedCloud } from "./Cloud.ts";

const USAGE_APP = "amicited_desktop";
const MAX_PARAM_LENGTH = 100;
// FlowHunt forwards a report to GA4 in batches of 25; this only bounds one request body.
const MAX_FEATURES_PER_REPORT = 100;
const DAY_MS = 86_400_000;
// The Measurement Protocol refuses events older than 72 hours; FlowHunt stamps a day's
// counts at 23:59:59 UTC, so a day is sendable until 71 hours after it ends.
const MAX_REPORT_AGE_MS = 71 * 3_600_000;
// These answers refuse the report itself; retrying cannot help.
const REJECTED_STATUSES = new Set([400, 413, 422]);

/** One counted thing, in the backend's `feature_used` vocabulary. */
export interface UsageCount {
  readonly feature_group: string;
  readonly feature: string;
  readonly client: string;
  readonly channel: string;
  /** Proof the workspace is in use that day; feeds `workspace_active`. */
  readonly active: boolean;
  readonly error: boolean;
}

type Properties = Readonly<Record<string, unknown>>;
const text = (properties: Properties, key: string) => {
  const value = properties[key];
  return typeof value === "string" ? value.slice(0, MAX_PARAM_LENGTH) : "";
};
const count = (
  feature_group: string,
  feature: string,
  options: { client?: string; channel?: string; active?: boolean; error?: boolean } = {},
): UsageCount => ({
  feature_group,
  feature: feature.slice(0, MAX_PARAM_LENGTH),
  client: options.client ?? "",
  channel: options.channel ?? "",
  active: options.active ?? false,
  error: options.error ?? false,
});
const failed = (status: string) => status === "failed" || status === "error";

// FlowHunt counts these as `cloud_sync` when they reach its AmICited MCP; counting them here
// too would report the same call twice.
const CLOUD_PROXY_TOOLS = new Set(["amicited_cloud_call", "amicited_cloud_discover"]);

/**
 * What one analytics event counts. Unlisted events count nothing, so a new `record` call
 * sends nothing until it is mapped here. Values come from closed enums, tool names and
 * provider kinds the server defines; no prompt, path, id or free text is read.
 */
export function usageCounts(event: string, properties: Properties = {}): readonly UsageCount[] {
  const surface = text(properties, "surface");
  switch (event) {
    case "client.turn.requested":
      return [count("agent", "turn_requested", { client: surface, active: true })];
    case "client.thread.started":
      return [
        count("agent", "thread_started", {
          client: surface,
          channel: text(properties, "workspaceStrategy"),
          active: true,
        }),
      ];
    case "feature.used":
      return text(properties, "feature")
        ? [
            count("feature", text(properties, "feature"), {
              client: surface,
              channel: text(properties, "variant"),
              active: true,
            }),
          ]
        : [];
    case "provider.request.completed":
      return [
        count("agent_run", text(properties, "provider") || "unknown", {
          channel: text(properties, "requestKind"),
          active: true,
          error: failed(text(properties, "terminalStatus")),
        }),
      ];
    case "mcp.tool.invoked": {
      const tool = text(properties, "tool");
      if (!tool || CLOUD_PROXY_TOOLS.has(tool)) return [];
      return [
        count("local_tool", tool, {
          client: text(properties, "callerProvider"),
          error: text(properties, "outcome") === "error",
        }),
      ];
    }
    case "mcp.delegated_task.finished":
      return [
        count("delegated_task", text(properties, "targetProvider") || "unknown", {
          client: text(properties, "callerProvider"),
          channel: text(properties, "status"),
          error: failed(text(properties, "status")),
        }),
      ];
    case "chatgpt.auth.completed":
    case "chatgpt.transfer.completed":
      return [
        count(
          "setup",
          event === "chatgpt.auth.completed" ? "chatgpt_sign_in" : "chatgpt_transfer",
          {
            channel: text(properties, "outcome"),
            error: text(properties, "outcome") === "failed",
          },
        ),
      ];
    case "amicited.visibility.run":
      return [
        count("ai_visibility", "run", {
          channel: text(properties, "trigger"),
          active: text(properties, "trigger") !== "schedule",
          error: ["interrupted", "missed"].includes(text(properties, "outcome")),
        }),
      ];
    case "amicited.agent.run":
    case "amicited.audit.run":
      return [
        count(event === "amicited.agent.run" ? "amicited_agent" : "audit", "run", {
          channel: text(properties, "trigger"),
          active: text(properties, "trigger") === "manual",
          error: text(properties, "outcome") === "failed",
        }),
      ];
    default:
      return [];
  }
}

const isoAt = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
const utcDay = (ms: number) => isoAt(ms).slice(0, 10).replaceAll("-", "");
const dayEnd = (day: string) =>
  Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8))) +
  DAY_MS -
  1_000;

const FeatureRow = Schema.Struct({
  feature_group: Schema.String,
  feature: Schema.String,
  client: Schema.String,
  channel: Schema.String,
  count: Schema.Number,
  error_count: Schema.Number,
});
/** The body FlowHunt's desktop usage endpoint accepts. `report_id` makes a retry a no-op. */
export const UsageReport = Schema.Struct({
  report_id: Schema.String,
  app: Schema.Literal(USAGE_APP),
  workspace_id: Schema.String,
  day: Schema.String,
  active: Schema.optionalKey(
    Schema.Struct({
      at: Schema.String,
      feature_group: Schema.String,
      feature: Schema.String,
      client: Schema.String,
      channel: Schema.String,
    }),
  ),
  features: Schema.Array(FeatureRow),
});
export type UsageReport = typeof UsageReport.Type;
const encodeReport = Schema.encodeEffect(Schema.fromJsonString(UsageReport));

/** The signed-in AmICited workspace and its token; usage is counted only for a workspace. */
export class ProductUsageAccount extends Context.Service<
  ProductUsageAccount,
  {
    readonly workspace: Effect.Effect<string | undefined>;
    readonly token: (workspaceId: string) => Effect.Effect<string | undefined>;
    readonly endpoint: string;
  }
>()("t3/amicited/ProductUsage/ProductUsageAccount") {}

export const accountLayer = Layer.effect(
  ProductUsageAccount,
  Effect.gen(function* () {
    const cloud = yield* AmicitedCloud;
    const flowhunt = (yield* Config.String("AMICITED_FLOWHUNT_URL").pipe(Config.withDefault("")))
      .trim()
      .replace(/\/+$/, "");
    return ProductUsageAccount.of({
      workspace: Effect.promise(async () => cloud.account?.usageWorkspace().catch(() => undefined)),
      token: Effect.fn("ProductUsageAccount.token")((workspaceId: string) =>
        Effect.promise(async () =>
          cloud.account
            ?.client(workspaceId)
            .accountAccessToken()
            .catch(() => undefined),
        ),
      ),
      endpoint: `${flowhunt || "https://api.flowhunt.io"}/v2/amicited/desktop/usage`,
    });
  }),
);

export type FlushOutcome = "sent" | "pending" | "empty";

/**
 * Daily counters in SQLite, sealed into reports with a fixed id before each send so a retry
 * after a lost answer cannot count twice. Counts survive quit, sleep and offline days until
 * they are 71 hours past their day.
 */
export const makeStore = Effect.fn("ProductUsage.makeStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_usage_migrations (migration_id INTEGER PRIMARY KEY)`;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if ((yield* sql`SELECT 1 FROM amicited_usage_migrations WHERE migration_id = 1`).length)
        return;
      yield* sql`CREATE TABLE amicited_usage_counts (day TEXT NOT NULL, workspace_id TEXT NOT NULL, feature_group TEXT NOT NULL, feature TEXT NOT NULL, client TEXT NOT NULL, channel TEXT NOT NULL, count INTEGER NOT NULL, error_count INTEGER NOT NULL, PRIMARY KEY (day, workspace_id, feature_group, feature, client, channel))`;
      yield* sql`CREATE TABLE amicited_usage_active (day TEXT NOT NULL, workspace_id TEXT NOT NULL, at INTEGER NOT NULL, feature_group TEXT NOT NULL, feature TEXT NOT NULL, client TEXT NOT NULL, channel TEXT NOT NULL, reported INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (day, workspace_id))`;
      yield* sql`CREATE TABLE amicited_usage_reports (id TEXT PRIMARY KEY, day TEXT NOT NULL, workspace_id TEXT NOT NULL, body TEXT NOT NULL)`;
      yield* sql`INSERT INTO amicited_usage_migrations VALUES (1)`;
    }),
  );

  const add = Effect.fn("ProductUsage.add")(function* (
    workspaceId: string,
    counts: readonly UsageCount[],
  ) {
    if (counts.length === 0) return;
    const now = yield* Clock.currentTimeMillis;
    const day = utcDay(now);
    yield* sql.withTransaction(
      Effect.forEach(
        counts,
        (c) =>
          Effect.gen(function* () {
            const errors = c.error ? 1 : 0;
            yield* sql`INSERT INTO amicited_usage_counts VALUES (${day}, ${workspaceId}, ${c.feature_group}, ${c.feature}, ${c.client}, ${c.channel}, 1, ${errors}) ON CONFLICT DO UPDATE SET count = count + 1, error_count = error_count + ${errors}`;
            if (c.active)
              yield* sql`INSERT OR IGNORE INTO amicited_usage_active (day, workspace_id, at, feature_group, feature, client, channel) VALUES (${day}, ${workspaceId}, ${now}, ${c.feature_group}, ${c.feature}, ${c.client}, ${c.channel})`;
          }),
        { discard: true },
      ),
    );
  });

  const seal = Effect.fn("ProductUsage.seal")(function* (newId: Effect.Effect<string>) {
    const now = yield* Clock.currentTimeMillis;
    // A report too old for GA4 goes now; nothing else can make it sendable.
    const oldest = utcDay(now - MAX_REPORT_AGE_MS - DAY_MS);
    const stale = (day: string) => now - dayEnd(day) > MAX_REPORT_AGE_MS;
    const reports = yield* sql<{
      id: string;
      day: string;
    }>`SELECT id, day FROM amicited_usage_reports`;
    for (const report of reports.filter((r) => stale(r.day)))
      yield* sql`DELETE FROM amicited_usage_reports WHERE id = ${report.id}`;
    yield* sql`DELETE FROM amicited_usage_active WHERE day < ${oldest}`;
    const counts = yield* sql<{
      day: string;
      workspace_id: string;
      feature_group: string;
      feature: string;
      client: string;
      channel: string;
      count: number;
      error_count: number;
    }>`SELECT * FROM amicited_usage_counts ORDER BY day, workspace_id`;
    const active = yield* sql<{
      day: string;
      workspace_id: string;
      at: number;
      feature_group: string;
      feature: string;
      client: string;
      channel: string;
    }>`SELECT day, workspace_id, at, feature_group, feature, client, channel FROM amicited_usage_active WHERE reported = 0`;
    const groups = new Map<string, { day: string; workspace: string }>();
    for (const row of [...counts, ...active])
      groups.set(`${row.day} ${row.workspace_id}`, { day: row.day, workspace: row.workspace_id });
    const sealed: Array<{ id: string; day: string; workspace: string; body: string }> = [];
    for (const [key, { day, workspace }] of groups) {
      if (stale(day)) continue;
      const features = counts
        .filter((row) => `${row.day} ${row.workspace_id}` === key)
        .map(({ day: _day, workspace_id: _workspace, ...feature }) => feature);
      const first = active.find((row) => `${row.day} ${row.workspace_id}` === key);
      for (
        let start = 0;
        start === 0 || start < features.length;
        start += MAX_FEATURES_PER_REPORT
      ) {
        const id = yield* newId;
        const body = yield* encodeReport({
          report_id: id,
          app: USAGE_APP,
          workspace_id: workspace,
          day,
          ...(first && start === 0
            ? {
                active: {
                  at: isoAt(first.at),
                  feature_group: first.feature_group,
                  feature: first.feature,
                  client: first.client,
                  channel: first.channel,
                },
              }
            : {}),
          features: features.slice(start, start + MAX_FEATURES_PER_REPORT),
        });
        sealed.push({ id, day, workspace, body });
      }
    }
    yield* sql.withTransaction(
      Effect.gen(function* () {
        for (const report of sealed)
          yield* sql`INSERT INTO amicited_usage_reports VALUES (${report.id}, ${report.day}, ${report.workspace}, ${report.body})`;
        yield* sql`DELETE FROM amicited_usage_counts`;
        yield* sql`UPDATE amicited_usage_active SET reported = 1 WHERE reported = 0`;
      }),
    );
  });

  const pending = sql<{
    id: string;
    workspace_id: string;
    body: string;
  }>`SELECT id, workspace_id, body FROM amicited_usage_reports ORDER BY day, id`;
  const remove = (id: string) => sql`DELETE FROM amicited_usage_reports WHERE id = ${id}`;
  const clear = sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`DELETE FROM amicited_usage_counts`;
      yield* sql`DELETE FROM amicited_usage_reports`;
      yield* sql`DELETE FROM amicited_usage_active`;
    }),
  );
  return { add, seal, pending, remove, clear };
});

/** Seals what was counted and sends every report it can; stops at the first retryable failure. */
export const flushReports = Effect.fn("ProductUsage.flushReports")(function* (
  store: Effect.Success<ReturnType<typeof makeStore>>,
  newId: Effect.Effect<string>,
) {
  const account = yield* ProductUsageAccount;
  const http = yield* HttpClient.HttpClient;
  yield* store.seal(newId);
  const reports = yield* store.pending;
  if (reports.length === 0) return "empty" satisfies FlushOutcome;
  for (const report of reports) {
    const token = yield* account.token(report.workspace_id);
    if (token === undefined) return "pending" satisfies FlushOutcome;
    const response = yield* HttpClientRequest.post(account.endpoint).pipe(
      HttpClientRequest.bearerToken(token),
      HttpClientRequest.bodyText(report.body, "application/json"),
      http.execute,
      Effect.timeout("10 seconds"),
      Effect.option,
    );
    if (response._tag === "None") return "pending" satisfies FlushOutcome;
    const status = response.value.status;
    if (status >= 200 && status < 300) {
      yield* store.remove(report.id);
    } else if (REJECTED_STATUSES.has(status)) {
      yield* Effect.logWarning("FlowHunt refused a product usage report", { status });
      yield* store.remove(report.id);
    } else {
      return "pending" satisfies FlushOutcome;
    }
  }
  return "sent" satisfies FlushOutcome;
});
