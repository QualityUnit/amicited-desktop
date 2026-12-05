// Product usage for FlowHunt's GA4 "product usage" property. Each occurrence is one request to
// FlowHunt, which derives the app and actor from the sign-in and forwards it to GA4; the app never
// holds a GA4 secret.
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";

import { AmicitedCloud } from "./Cloud.ts";

const MAX_LABEL_LENGTH = 100;
// A failed send of one occurrence is tried this many more times, 2 s apart and doubling (about
// two minutes in all), with the same event id and time. Nothing is kept across a restart.
const MAX_RETRIES = 6;
// These answers mean the server never handled the request; anything else 4xx is final.
const RETRYABLE_STATUSES = new Set([408, 429]);

/** One occurrence, in the backend's `feature_used` vocabulary. */
export interface UsageFeature {
  readonly feature_group: string;
  readonly feature: string;
  readonly client: string;
  readonly channel: string;
  /** Proof the workspace is in use; FlowHunt turns the first one a day into `workspace_active`. */
  readonly active: boolean;
  readonly error: boolean;
}

type Properties = Readonly<Record<string, unknown>>;
const text = (properties: Properties, key: string) => {
  const value = properties[key];
  return typeof value === "string" ? value.slice(0, MAX_LABEL_LENGTH) : "";
};
const count = (
  feature_group: string,
  feature: string,
  options: { client?: string; channel?: string; active?: boolean; error?: boolean } = {},
): UsageFeature => ({
  feature_group,
  feature: feature.slice(0, MAX_LABEL_LENGTH),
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
 * What one analytics event reports. Unlisted events report nothing, so a new `record` call
 * sends nothing until it is mapped here. Values come from closed enums, tool names and
 * provider kinds the server defines; no prompt, path, id or free text is read.
 */
export function usageFeatures(event: string, properties: Properties = {}): readonly UsageFeature[] {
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

// FlowHunt refuses labels that could carry free text, URLs or email addresses.
const isLabel = (value: string) =>
  !value.includes("@") && !value.includes("://") && /^[\x21-\x7e]*$/.test(value);

/** The body FlowHunt's desktop usage endpoint accepts: one occurrence, nothing else. */
export const UsageEvent = Schema.Struct({
  event_id: Schema.String,
  workspace_id: Schema.String,
  occurred_at: Schema.String,
  feature_group: Schema.String,
  feature: Schema.String,
  client: Schema.String,
  channel: Schema.String,
  active: Schema.Boolean,
  error: Schema.Boolean,
});
export type UsageEvent = typeof UsageEvent.Type;
const encodeEvent = Schema.encodeEffect(Schema.fromJsonString(UsageEvent));

/** The event for one occurrence, or undefined when a name is not a label FlowHunt accepts. */
export function usageEvent(
  feature: UsageFeature,
  ids: { readonly eventId: string; readonly workspaceId: string; readonly occurredAt: string },
): UsageEvent | undefined {
  if (!feature.feature_group || !feature.feature) return undefined;
  if (!isLabel(feature.feature_group) || !isLabel(feature.feature)) return undefined;
  return {
    event_id: ids.eventId,
    workspace_id: ids.workspaceId,
    occurred_at: ids.occurredAt,
    feature_group: feature.feature_group,
    feature: feature.feature,
    client: isLabel(feature.client) ? feature.client : "",
    channel: isLabel(feature.channel) ? feature.channel : "",
    active: feature.active,
    error: feature.error,
  };
}

/** The signed-in AmICited workspace and its token; usage is reported only for a workspace. */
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

class RetryableSend extends Schema.TaggedError<RetryableSend>()("RetryableSend", {}) {}

/**
 * Posts one occurrence. A dropped connection, timeout, 408, 429 or 5xx is retried with the same
 * body; any other answer ends it, including `accepted: false` (collection is off). `allowed` is
 * checked before every attempt, so an opt-out or sign-out stops pending retries.
 */
export const sendEvent = Effect.fn("ProductUsage.sendEvent")(
  function* (event: UsageEvent, allowed: Effect.Effect<boolean>) {
    const account = yield* ProductUsageAccount;
    const http = yield* HttpClient.HttpClient;
    const body = yield* encodeEvent(event);
    const attempt = Effect.gen(function* () {
      if (!(yield* allowed)) return;
      const token = yield* account.token(event.workspace_id);
      if (token === undefined) return;
      const response = yield* HttpClientRequest.post(account.endpoint).pipe(
        HttpClientRequest.bearerToken(token),
        HttpClientRequest.bodyText(body, "application/json"),
        http.execute,
        Effect.timeout("10 seconds"),
        Effect.mapError(() => new RetryableSend()),
      );
      if (response.status >= 500 || RETRYABLE_STATUSES.has(response.status))
        return yield* new RetryableSend();
    });
    yield* attempt.pipe(
      Effect.retry({
        schedule: Schedule.exponential("2 seconds"),
        times: MAX_RETRIES,
      }),
    );
  },
  (effect) => Effect.ignore(effect),
);
