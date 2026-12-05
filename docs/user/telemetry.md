# Product usage data

While you are signed in to an AmICited account, AmICited Desktop counts how often your workspace
uses its features each day and sends those daily counts to FlowHunt. FlowHunt adds them to its
Google Analytics 4 product usage property, next to your workspace's AmICited cloud usage, under
your workspace ID. Counts cover agent requests and runs by provider (for example Codex or Claude),
local tool calls, AI Visibility runs, and actions such as forking a thread or running an audit,
with how many of each failed. Nothing is counted while you are signed out.

Counts do not include prompts, responses, file contents, model names, token counts,
authentication tokens, conversation IDs, or anything you type.

Counts wait on your computer until they are sent, usually within 15 minutes while you are online.
Counts that cannot be sent within about three days are discarded.

FlowHunt handles this data under its [privacy policy](https://www.flowhunt.io/privacy-policy/).

## Turn usage data off

Usage data is on by default. To turn it off, open **Settings → Maintenance → Privacy** and turn off
**Usage analytics**. The switch applies to the selected environment's server. While it is off,
nothing is counted or sent, and counts the server has not sent yet are discarded.

You can also set `AMICITED_TELEMETRY_ENABLED=false` in the server's environment before starting
it. The web app in a browser, including one the `amicited` CLI opens, does not read this variable.
The desktop app reads `AMICITED_TELEMETRY_ENABLED` from your shell profile (for example `~/.zshrc`)
on macOS and Linux, so export it there and restart the app. On Windows, set it as a user
environment variable.

An administrator can turn usage data off for every user on a machine with a
[managed policy](./managed-policy.md#other-capabilities).

## Export diagnostics to your own receiver

To send traces, metrics, or logs to an OpenTelemetry receiver, open
**Settings > Maintenance > Diagnostics**, select an environment, and enter each signal's OTLP HTTP
endpoint under **OpenTelemetry export** (for example `http://localhost:4318/v1/traces`). Save, then
restart that environment's server. The receiver must be reachable from the server's machine.
**Test** sends an empty export from the server to check an endpoint before or after you save it;
saved endpoints are checked when the section opens. Checks send authentication headers only to
the signal's currently running endpoint and do not follow redirects. To check a new endpoint
that requires authentication, save it and restart the server first.

`AMICITED_OTLP_*_URL` and standard `OTEL_EXPORTER_OTLP_*` environment variables override the saved
settings. An overridden signal shows **Set by environment** and names the variable that set it, and its
**Test** checks the running endpoint instead of the field. For endpoints saved here or set with `AMICITED_OTLP_*_URL`, set `AMICITED_OTLP_HEADERS` for
receivers that need authentication and `AMICITED_OTLP_PROTOCOL=http/protobuf` for receivers that do
not accept JSON. An endpoint set with `OTEL_EXPORTER_OTLP_*` takes its headers and protocol from
`OTEL_EXPORTER_OTLP_HEADERS` and `OTEL_EXPORTER_OTLP_PROTOCOL` instead.
