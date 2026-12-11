# Product analytics

AmICited Desktop reports product usage to FlowHunt's GA4 "product usage" property, the same
property and event schema FlowHunt's backend uses for every product. Its BigQuery export is where
growth is measured, so Desktop must use FlowHunt's vocabulary instead of its own.

## Delivery goes through FlowHunt, one request per occurrence

Each occurrence is one request, sent when it happens:

```
POST {AMICITED_FLOWHUNT_URL in dev builds, else https://api.flowhunt.io}/v2/amicited/desktop/usage
Authorization: Bearer <desktop account token>
{ event_id, workspace_id, occurred_at, feature_group, feature, client, channel, active, error }
```

[`UsageEvent`](../../apps/server/src/amicited/ProductUsage.ts) is the whole body; FlowHunt
refuses extra fields. FlowHunt derives the app and actor from the sign-in, checks workspace
access, refuses events from the future or older than 72 hours, and sends one GA4 Measurement
Protocol event. Desktop never aggregates, stores or batches usage, and never holds a GA4 secret.
Posting to GA4 or the server-side GTM endpoint from the app would put the secret in a shipped
binary or leave an open endpoint, so anyone could write fake usage into the source of truth.

Labels must not contain whitespace, control characters, `@` or `://`, and are cut at 100
characters. An occurrence whose group or feature fails that is not sent; an invalid `client` or
`channel` is sent empty.

## Retries

A dropped connection, timeout, 408, 429 or 5xx is retried a few times over about two minutes
with the same body, so the same `event_id` and `occurred_at`; FlowHunt drops replayed ids. Any
other answer is final, including 202 `{"accepted": false}`, which means collection is off.
Retries live only in memory: an occurrence still retrying at quit is lost, and there is no
backfill. Two identical occurrences get two ids.

## What counts

GA4 `client_id` is the workspace UUID, so usage is reported only for the selected workspace of a
live account sign-in, read when the action happens. Signed out, or without a token, nothing is
sent; there is no install-level fallback, because it would show up as an extra workspace in
Active users.

[The mapping](../../apps/server/src/amicited/ProductUsage.ts) turns the server's existing
`AnalyticsService.record` events into occurrences. An unmapped event sends nothing, so a new
upstream `record` call stays local until someone maps it. Values come only from closed enums,
tool names and provider kinds.

FlowHunt already counts every AmICited MCP call made with the desktop sign-in as `cloud_sync`,
and sends `product_signup` on the first desktop consent. Desktop never reports either. That is
why the cloud proxy tools (`amicited_cloud_call`, `amicited_cloud_discover`) and
[RPCs](../../apps/server/src/amicited/FeatureUsage.ts) that only forward to cloud tools are left
out. A local AI Visibility run is reported as a run; the uploads it makes are FlowHunt's.

Every occurrence is a request, so tight loops must stay out. Successful tool calls are reported
only for handoffs and AmICited's own tools; agents poll T3's status and read tools many times a
minute.

## Opt-out

The **Usage analytics** setting, `T3CODE_TELEMETRY_ENABLED` (users write
`AMICITED_TELEMETRY_ENABLED`) and the managed policy gate every attempt, so turning usage data
off also stops pending retries. A desktop launch still waiting for shell consent sends nothing.
Dev-runner servers and the CI archive smoke test turn telemetry off.

Upstream's event emitters, `flush` and `recordOwners` stay in place so weekly merges stay local
to `AnalyticsService.ts`. Owner reports, boot heartbeats, per-provider-turn events and token or
model measurements have no slot in the schema and are not sent.
