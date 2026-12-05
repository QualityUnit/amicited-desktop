# Product analytics

AmICited Desktop reports product usage to FlowHunt's GA4 "product usage" property, the same
property and event schema FlowHunt's backend uses for every product. Its BigQuery export is where
growth is measured, so Desktop must use FlowHunt's vocabulary instead of its own.

## Delivery goes through FlowHunt

The server posts daily counts to FlowHunt, which forwards them with its own
`ProductUsageRecorder`:

```
POST {AMICITED_FLOWHUNT_URL or https://api.flowhunt.io}/v2/amicited/desktop/usage
Authorization: Bearer <desktop account token>
{ report_id, app: "amicited_desktop", workspace_id, day: "yyyymmdd",
  active?: { at, feature_group, feature, client, channel },
  features: [{ feature_group, feature, client, channel, count, error_count }] }
```

The [report schema](../../apps/server/src/amicited/ProductUsage.ts) is the contract. FlowHunt
checks that the signed-in user belongs to `workspace_id`, ignores a `report_id` it has seen,
adds `features` into that day's counters, and claims `workspace_active` for the workspace,
`amicited_desktop` and day when `active` is present. It answers 2xx when stored and 400, 413 or
422 for a report that retrying cannot fix. Desktop retries everything else.

We do not post to the Measurement Protocol or the server-side GTM endpoint directly. Both would
need the API secret in a shipped binary or an open endpoint, so anyone could write fake usage
into the source of truth. Going through FlowHunt also means one Redis lock decides
`workspace_active` for desktop actions and for FlowHunt's own `amicited_desktop` events, and
FlowHunt fills `plan`, `is_internal` and `actor_user_id` from its database.

## What counts

GA4 `client_id` is the workspace UUID, so usage is counted only for the selected workspace of a
live account sign-in, read when the action happens. Signed out, nothing is counted; there is no
install-level fallback, because it would show up as an extra workspace in Active users.

[The mapping](../../apps/server/src/amicited/ProductUsage.ts) turns the server's existing
`AnalyticsService.record` events into `feature_used` rows. An unmapped event counts nothing, so a
new upstream `record` call stays local until someone maps it. Values come only from closed enums,
tool names and provider kinds.

FlowHunt already counts every AmICited MCP call made with the desktop sign-in as
`cloud_sync`, and sends `product_signup` on the first desktop consent. Desktop never counts
either. That is why the cloud proxy tools (`amicited_cloud_call`, `amicited_cloud_discover`) and
[RPCs](../../apps/server/src/amicited/FeatureUsage.ts) that only forward to cloud tools are left
out. A local AI Visibility run is counted as a run; the uploads it makes are FlowHunt's.

## Delivery timing

Counts are upserted into SQLite per UTC day, workspace and feature (`amicited_usage_*`, own
migration track). Every 15 minutes, and on quit, the server seals pending counts into reports,
each with a fixed `report_id`, before sending them. A send whose answer was lost is retried with the same
id, so it cannot count twice. Reports survive quit, sleep and offline days until 71 hours after
their day ends, then are dropped: FlowHunt stamps a day at 23:59:59 UTC and the Measurement
Protocol refuses events older than 72 hours.

One day can reach FlowHunt in several reports, and FlowHunt may roll a day up before a late
report lands, so one workspace, day and feature can produce several `feature_used` events.
Queries must `SUM(count)`, never count events.

## Opt-out

The **Usage analytics** setting, `T3CODE_TELEMETRY_ENABLED` (users write
`AMICITED_TELEMETRY_ENABLED`) and the managed policy gate both counting and sending. While any
of them is off, nothing is counted and the next flush discards what is queued. A desktop launch
still waiting for shell consent counts nothing but keeps the queue. Dev-runner servers and the CI
archive smoke test turn telemetry off.

Upstream's event emitters and `recordOwners` stay in place so weekly merges stay local to
`AnalyticsService.ts`. Owner reports, boot heartbeats, per-provider-turn events and token or
model measurements have no slot in the schema and are not sent.
