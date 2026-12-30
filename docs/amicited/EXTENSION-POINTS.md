# AmICited extension points

Upstream files change only at small, self-contained extension points listed here.
No patch files are required; this supersedes section 2 of the specification.

- `apps/web/src/components/chat/ChatHeader.browser.test.tsx`: explicitly selects and restores developer mode for both rename cases.
- `apps/web/src/components/ui/sidebar.tsx`: exports `sidebarMenuButtonVariants` so the domain dialog's side navigation uses the Settings navigation row style outside a `SidebarProvider`.
- `apps/web/src/components/ChatView.browser.test.tsx`: verifies reserved drafts and marketer thread location, branch, PR and machine/provider metadata through the normal app root.

- `packages/client-runtime/src/state/commandPermissions.test.ts`: extends existing grant coverage to marketing runs.
- `packages/contracts/package.json`: dependency on the standalone marketing RPC definitions.
- `packages/contracts/src/clientRpcPermissions.ts`: guards marketing runs with the existing operate scope on clients.
- `packages/contracts/src/rpc.ts`: adds marketing methods to the authenticated WebSocket group, allowing existing clients to use their normal environment connection.
- `apps/server/package.json`: dependencies on local marketing tools and their contracts.
- `apps/server/src/observability/RpcInstrumentation.ts`: declares marketing RPC telemetry namespaces.
- `apps/server/src/ws.ts`: thin list/run handlers call the provider-aware MarketingTools Effect service.
- `apps/server/src/auth/RpcAuthorization.ts`: requires orchestration read for listing and orchestration operate for running tools.
- `apps/web/package.json`: dependencies on marketing UI and tool types.
- `apps/web/src/branding.ts`: sources the marketer-facing product name from one package constant.
- `apps/web/src/components/ChatView.tsx`: reads the shared workspace mode to hide branch controls (except for domains with a git site folder), terminal drawer, and developer panel launchers and mounts marketer composer context in the existing ContextStrip outside Host. A new marketer chat hides the thread details card.
- `apps/web/src/routeTree.gen.ts`: generated route registration for the marketing mounts.
- `knip.jsonc`: declares the scripted screenshot entry points.
- `scripts/lib/third-party-licenses.ts`: treats the fork’s @amicited packages as first-party while retaining their dependency notices.
- `scripts/lib/third-party-licenses.test.ts`: covers first-party exclusion in the existing notice-generation fixture.
- `scripts/release-smoke.ts`: copies the @amicited package manifests into the lockfile-free install fixture; add each new @amicited package there.
- `pnpm-lock.yaml`: workspace importer entries for the new packages and their consumers only.
- `.gitignore`: excludes local journey captures.
- `apps/server/src/telemetry/AnalyticsService.ts`: keeps upstream's `record` interface and opt-out gates, and replaces T3's PostHog delivery with one FlowHunt request per occurrence from `amicited/ProductUsage.ts`. `flush` and `recordOwners` do nothing. Nothing is sent while the `usageAnalyticsEnabled` server setting is off.
- `apps/server/src/telemetry/AnalyticsService.test.ts`: replaced by tests of the opt-out, missing account consent, the event's exact fields, one request per occurrence, and retries that reuse the event id only for transient failures.
- `apps/server/src/server.ts`: gives the analytics layer the shared server settings, and the same AmICited cloud layer RPC uses, for the signed-in workspace and its token.
- `apps/server/src/telemetry/FeatureUsage.ts`: merges the person-started AmICited RPCs from `amicited/FeatureUsage.ts` into the feature allowlist.
- `apps/server/src/mcp/McpHttpServer.ts`: also records successful calls of AmICited's own agent tools (`AMICITED_COUNTED_TOOLS` in `amicited/FeatureUsage.ts`), so product usage sees them.
- `docs/internals/product-analytics.md`: describes the GA4 product usage pipeline instead of T3's PostHog one.
- `apps/server/src/server.ts` and `apps/server/src/http.ts`: the local backend refuses foreign Host and Origin headers through `amicited/RequestOriginGuard.ts`, and packaged CORS names the desktop renderer instead of `*`, because no web client reaches it cross-origin since remote access was removed. Signed asset and webhook URLs stay open, since sandboxed previews and tunnels reach them.
- `packages/contracts/src/settings.ts`: adds `usageAnalyticsEnabled` (default on) to server settings and their patch.
- `apps/web/src/components/settings/SettingsPanels.tsx` and `settingsSearch.ts`: Privacy switch under Maintenance; usage-data copy names the product.
- `apps/web/src/components/onboarding/WelcomeWizard.tsx`: usage-data notice names the product and points to the switch.
- `apps/web/src/legalLinks.ts`: privacy policy is FlowHunt's.
- `packages/amicited-identity`: product identity constants shared by every rebrand; `src/index.ts` is identical on every branch, and each slice adds a sibling file.
- `apps/web/public/.well-known/*`: list no apps until AmICited hosts a web app domain.
- Brand artwork (binary or SVG replaced in place, same paths; on conflict keep ours and rerun `node scripts/amicited/render-brand-icons.ts`): `assets/{dev,nightly,prod}/**`, `apps/web/public` favicons and `apps/desktop/resources/dmg/dmg-background-*.svg`.
- `apps/web/src/components/T3Wordmark.tsx`: draws the AmICited bar mark under the upstream export name.
- `apps/web/src/components/ui/standalone-page.tsx`: the lockup next to the mark reads the product name.

New web adapter files (`src/marketing.tsx` and `routes/_chat.{home,tasks,marketing-settings,issues,visibility,prompts,settings.account,ad-library}.tsx`)
only bridge upstream environment RPC, routing and task creation to `@amicited/ui-marketing`.
Home Ask, New task and Fix it send through the upstream composer once it mounts.
Fix it uses the issue's domain. Custom instructions or an unavailable assistant
leave a draft for review.
`marketing.tsx` also mounts the one-time post-setup tour (`amicited/Spotlight.tsx`).
Marketer mode mounts no command palette. The tour finds its targets by
`data-spotlight` and the existing `data-sidebar-row` folder attribute, so no
upstream sidebar file changes.
The marketer sidebar footer mounts upstream's desktop update pill and architecture
warning, because marketer mode hides the upstream footer that carries them.

## Data, env and service isolation from T3 Code

AmICited must run beside a real T3 Code install without sharing anything. New
values come from `@amicited/identity` (`index.ts`, plus `env.ts` and `policy.ts`).

- Runtime entry points `apps/server/src/bin.ts`, `apps/desktop/src/main.ts`, `scripts/dev-runner.ts`, and `scripts/amicited/serve-web.ts` call `applyAmicitedEnv`. The dependency-free `scripts/npm-launcher/amicited.mjs` inlines the mapping. It drops inherited `T3CODE_*` and copies `AMICITED_X` to `T3CODE_X`. The `AMICITED_ENV_MAPPED` marker preserves the values AmICited sets for its children.
- Vite configs `apps/web/vite.config.ts`, `apps/desktop/vite.config.ts`, and `apps/server/vite.config.ts`, plus `apps/desktop/scripts/dev-electron.mjs`, `apps/server/scripts/dev-replay-agent.ts`, `apps/web/scripts/warm-dep-cache.ts`, `scripts/mock-update-server.ts`, `scripts/build-desktop-artifact.ts`, and `scripts/build-cli-archive.ts`, call `overlayAmicitedEnv` to preserve `T3CODE_*` supplied by CI, parent scripts, or shared test processes. `scripts/amicited/env-entrypoints.test.ts` requires entry points that mention `T3CODE_*` to call a mapping function or have an allowlist reason. `apps/desktop/scripts/electron-launcher.test.mjs` stubs the call where it runs `dev-electron.mjs` in a VM.
- Writers that start a fresh entry point use `AMICITED_*`: `apps/server/src/cloud/bootService.ts` (unit and plist), `apps/desktop/src/app/DesktopCliShim.ts`, `apps/server/src/cli/service.ts` and `apps/server/src/serviceLauncher.ts` (`service.env`), `apps/desktop/src/shell/DesktopShellEnvironment.ts` (login-shell names), and the scripts that launch the app (`scripts/amicited/*`, `scripts/smoke-*.ts`, `scripts/profile-startup.mjs`). `apps/desktop/scripts/electron-launcher.mjs` and `apps/desktop/src/backend/DesktopBackendConfiguration.ts` (WSL) forward the marker. `apps/server/src/terminal/Manager.ts` strips `AMICITED_*` from terminals as it strips `T3CODE_*`.
- Data home `~/.amicited`: `apps/server/src/os-jank.ts`, `apps/desktop/src/app/DesktopStatePaths.ts`, `apps/server/src/cli/browser.ts`, `packages/shared/src/devHome.ts`, `scripts/dev-runner.ts` and `apps/server/scripts/migrate-dev-db.ts` (dev seed source), `apps/server/src/device/*`, `apps/desktop/src/wsl/DesktopWslEnvironment.ts`, `apps/server/src/project/AgentSessionScanner.ts`, `scripts/install.{sh,ps1}`; project-local `.amicited/vcs.json` in `apps/server/src/vcs/VcsProjectConfig.ts`.
- Electron profile `amicited`/`amicited-dev` with no T3 profile or `Local State` copy: `apps/desktop/src/app/DesktopUserData.ts`; `apps/desktop/src/app/DesktopLegacyLocalStorage.ts` imports no V1 profile.
- Service, slices, IPC, caches, port: `apps/server/src/cloud/bootService.ts`, `serviceProtection.ts`, `apps/server/src/cli/update.ts`, `apps/server/src/process/agentScope.ts`, `packages/shared/src/desktopAppControl.ts`, `apps/desktop/src/compileCache.ts` (with `apps/desktop/vite.config.ts` inlining the identity package into the boot bundle), `apps/server/src/cliCompileCache.ts`, `apps/server/src/config.ts` and `apps/desktop/src/app/DesktopApp.ts` (port 3873).
- Managed policy locations and template identities: `packages/shared/src/managedPolicyFile.ts`, `apps/server/src/policy/policyTemplates.ts`, `apps/server/src/cli/policy.ts`.
- Messages that name an env var say `AMICITED_*`: `apps/server/src/cli/{config,up,automaticPort}.ts`, `apps/server/src/policy/managedLimits.ts`, `apps/server/src/preview/PreviewBrowserHost.ts`, `packages/shared/src/otelEnvironment.ts`, `packages/source-control-bitbucket/src/server/BitbucketApi.ts`.
- `.gitignore`: worktree dev state in `.amicited`. Manifests listed in `scripts/release-smoke.ts` and the consumers' `package.json` files depend on `@amicited/identity`.

## Tools and transports

`@amicited/tools-core` owns definitions, JSON Schemas, registry search and the
bounded runner. Tool modules live in `@amicited/tools`; `MarketingTools` in its
`service` export is the shared server capability. `amicited.tools.list` and
`amicited.tools.run` are authenticated WebSocket RPC methods. Local tools need
no cloud account. Results are returned to the caller; durable history is deferred.

`apps/server/src/mcp/toolkits/orchestrator/{tools,handlers}.ts` checks the AmICited
audit task ID before generic schedule edits or deletion. Users manage those
tasks in Issues settings.

Wave 1A registers MCP tools through `apps/server/src/mcp/McpHttpServer.ts`
and the toolkit/access definitions beside it. Upstream’s MCP toolkits attach
per-tool authorization metadata; registration must include those scopes and use
the same MarketingTools service. Do not bypass this with a second unauthenticated
MCP server. The registry already derives input/output JSON Schema for this hook.

The Promise-based portable runner and Node TLS adapter deliberately use native
clocks, cancellation and timers; their package tsconfigs disable the Effect-only
diagnostics for those APIs. The server service itself follows Effect conventions.

## Product decisions overriding the snapshot

An AmICited account is required to use the app; saved sessions remain usable offline.
There is no workspace switch: the sidebar lists the websites of every signed-in
workspace together. Each website belongs to the workspace picked when it was added,
and its cloud calls, plan and allowance come from that workspace. The saved current
workspace is only the default for new websites and projects. There are no local-only
websites: adding, adopting or editing an unlinked website creates or links its AmICited
domain before anything is saved, and a refused cloud call saves nothing. This supersedes the optional connection policy in the
specification snapshot.

Scheduled and unwatched AI-visibility checks run in hidden windows of the desktop app's
signed-in `connections` profile. A user who chooses Run and watch in AI Visibility
sees the active browser tab. This supersedes "no headless mode for logged-in profiles"
in the snapshot's safety rails for that profile only.

## Wave 1B marketer experience

The fenced role boundary in `apps/web/src/marketing.tsx` owns marketer navigation
and settings routing. It replaces the developer settings surface as a whole;
the product has no developer mode. The upstream surface stays in the code for
weekly merges and is selected only by tests and capture scripts (see
`docs/amicited/DESIGN.md`).

- `apps/web/src/routes/__root.tsx`: routes fresh local launches through website setup, returning launches to Home, and suppresses developer onboarding in marketer mode.
- `apps/web/src/routes/_chat.index.tsx`: prevents draft creation on the marketer landing path and shows loading feedback while developer mode opens the workspace.
- `apps/web/src/routes/_chat.new.tsx`: empty links open a task composer and invalid links offer recovery.
- `apps/web/src/components/onboarding/WelcomeWizard.tsx`: exports a provider-filtered connection step for direct marketer sign-in.
- `apps/web/src/components/ComposerPromptEditorTiptap.tsx` mounts remove controls beside inline file and image chips. Removal goes through the editor so Undo restores the attachment.
- `apps/web/src/components/chat/ChatComposer.tsx`: provides the marketer composer prompt and portals website and connection controls to that context strip in a thread, and only the assistant setup action on a new chat; disconnected assistants disable sending.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: friendly subscription label; the existing popup retains advanced model selection.
- `apps/web/src/components/chat/useThreadLifecycle.tsx`: labels completed marketer tasks Done.

Website and brand belong to the domain project in the server-owned metadata store.
Workspace folders and tasks use the existing authenticated project commands. The latest tool result is retained
for the current browser session; durable result history is still deferred.
The completed assistant response mounts the optional compact cloud offer after
the free result and summary. Local
tool results never require a cloud account.

## Wave 1A tools and provider integration

Wave 1A adds these fenced marketing integration seams:

- `apps/server/src/mcp/McpHttpServer.ts`: registers the authenticated marketing discovery/run toolkit with the same service as UI RPC.
- `apps/server/src/mcp/toolkits/marketing/{tools,handlers}.ts`: thin marketing discovery and execution adapters; execution uses scoped capability authorization with live-caller and client-access checks because it can consume the user's AI subscription.
- `apps/server/src/marketing/MarketingToolsLive.ts`: bridges the portable library to the selected provider instance's existing one-shot runner, resolving connection state on each invocation.
- `packages/provider-core/src/server/textGeneration.ts`: optional marketing text capability, leaving unsupported adapters explicit.
- `packages/provider-core/src/server/textGenerationOperations.ts`: exposes full marketing answers through the existing structured one-shot runner (no title truncation, no tools).
- `packages/provider-core/src/server/orchestrationInstructions.ts`: short shared marketing tool catalogue, delivered wherever existing orchestration instructions are injected.
- `packages/provider-opencode/src/server/textGeneration.ts`: admits marketing generation in existing typed error context.
- `apps/server/src/provider/AgentContextBudget.test.ts` and `agentContextBudget.json`: register the provider dependency and account for the catalogue and two MCP meta-tools.
- `evals/mcp-tool-use/run.ts`: imports the real marketing toolkit into the existing eval tool set.
- `scripts/amicited/journey-screenshots.ts`: captures website audit and disconnected AI visibility results in the isolated journey.

The generic marketing result renderer now expands nested results instead of showing
`[object Object]`. Its form omits blank optional values and decodes comma-separated
array inputs so the existing tool cards can submit optional source URLs and competitors.
Wave 1B supplies the marketer layout and result presentation.

Provider-backed tools use the configured text-generation model, with its exact
provider/model identity; they do not silently select another assistant. The shared
runner supports Claude, Codex, OpenCode and Antigravity; drivers without this
capability return `needs_provider`. SERP uses plain fetch to avoid taking over a
user's browser tab; blocked or changed Google layouts are explicit results. Site
checks are basic heuristics, not full standards validators. Sitemap indexes count
child sitemap entries rather than claiming a count of all pages. Visibility has no
live search and ranks only the supplied brand/competitors by first occurrence.

## Cloud connection (Wave 2)

`@amicited/cloud-client` owns the native loopback OAuth/PKCE flow, SDK streamable
HTTP client, workspace-key validation and refresh. The production endpoint is
`https://api.flowhunt.io/mcp/amicited`; tests use a local fake server. Credentials
use the existing `@napi-rs/keyring` dependency, partitioned by server state directory.
The existing ServerSecretStore writes restricted plaintext files, so it is
intentionally unsuitable for these tokens. Keyring failures never fall back to disk.
Workspace identity and plan are not invented from domain names or token contents.
Until the remote response supplies verified metadata, the connected workspace label
is generic and plan is absent. Summary returns normalized domains, raw analytics
and only numeric headline fields actually present; unknown metrics stay absent.

Additional upstream extension points:

- `packages/contracts/src/rpc.ts`: adds the five `amicited.cloud.*` methods from the new package.
- `packages/contracts/src/clientRpcPermissions.ts`: requires settings write for connect and disconnect.
- `packages/client-runtime/src/state/commandPermissions.test.ts`: covers destination grants for cloud connection changes.
- `apps/server/src/auth/RpcAuthorization.ts`: requires orchestration read for status and summary.
- `apps/server/src/observability/RpcInstrumentation.ts`: assigns cloud telemetry and suppresses credential-bearing connection traces.
- `apps/server/src/ws.ts`: forwards cloud RPC to the shared cloud service.
- `apps/server/src/server.ts`: supplies one cloud service to RPC and MCP.
- `apps/server/src/mcp/McpHttpServer.ts`: registers the authenticated cloud proxy toolkit.
- `apps/server/src/ws.test.ts`: supplies an inert cloud client to existing config-stream fixtures.
- `apps/server/src/provider/AgentContextBudget.test.ts`: supplies an inert cloud client for advertised-tool measurement.
- `apps/server/src/provider/agentContextBudget.json`: records the two additional proxy tools (908 bytes).
- `apps/web/src/amicited-cloud.browser.test.tsx`: tests unmounted components with the real web UI kit and asserts the consolidated work-row summary and collapsed technical failure details.
- Server, contracts and web package manifests plus `pnpm-lock.yaml`: add workspace dependencies only.

RPC names: `amicited.cloud.status`, `amicited.cloud.connectOAuth`,
`amicited.cloud.connectApiKey` (`{apiKey}`), `amicited.cloud.disconnect`,
`amicited.cloud.summary`. Connection methods return the discriminated connection
state, including plain-language errors. Summary returns connection, domains and,
when available, analytics and headlines. OAuth opens the browser on the server's
machine. A second
connection request sees `connecting`; disconnect cancels the pending callback.

Agents use existing provider-injected local MCP access. `amicited_cloud_discover`
proxies `list_toolsets`, `search_tools` and `describe_tool`.
`amicited_cloud_call` uses a real tool name and arguments. The server reads MCP
annotations; anything not explicitly read-only and non-destructive requires
approval and inherited full-access checks. No cloud token reaches providers.

### Completed mounts

`apps/web/src/rpc/amicitedCloud.tsx` mounts the cloud components through
`apps/web/src/marketing.tsx`. The adapter provides `ui={{Button, Input}}` using
marketing buttons and the web Input, plus a system-browser `openExternal(url)` callback:

- Completed assistant response: `AmicitedUpsellCard` props are `result`
  (`{tool,status,output?}`), `gate`, `ui`, `openExternal`, `onConnect`, optional
  `connected`. Create one stable `createUpsellGate(localStorage, sessionStorage)`
  from `@amicited/cloud-client/upsell`. Successful eligible results claim one
  offer per session; Not now persists seven days, and the AmICited settings action hides offers indefinitely.
  Mount after the final assistant message, once per run. `onConnect` navigates to the connection settings.
- AmICited page, connection slot: `AmicitedConnectPanel` props are
  `connection`, `actions={connectOAuth,connectApiKey,disconnect}`, `onChange`,
  `openExternal`, `ui`. Bind mutations through `createEnvironmentRpcCommand` and
  its destination `permissionAtom`; the server independently enforces settings
  write. Refresh status on entry and summary after connection changes.
- Home: `AmicitedConnectedBadge` props are `connection`, `domains` (domain names),
  optional `headlines` (`{label,value}[]`), `reportLink(): Promise<string>`,
  `openExternal`, `ui`. It renders only when connected. The report-link action
  uses `amicited.cloud.summary`'s optional `reportUrl`, obtained server-side from
  `CloudClient.reportLink`. If absent, reject the action so the badge shows its
  honest error state. No report URL is fabricated.

Browser-safe imports use `@amicited/cloud-client/model` and `/upsell`; the root
export contains Node networking and must stay on the server. The journey
harness captures the integrated mounts; component browser tests cover the UI and
fake HTTP fixtures cover auth. No live provider eval was run.
The existing MCP tool-use eval runner passed a one-case dry run; no paid model
was invoked.

Marketer Settings is its own dialog (`amicited/MarketerSettings.tsx`) laid out like
T3's: General, Appearance, Chat, AI assistant, Domains & projects, Privacy & data and About,
with the account avatar in the nav footer opening Account. Sections reuse the
upstream `/settings/*` paths; developer-only paths open General.
`routes/_chat.settings.tsx` renders nothing in marketer mode so the marketing
boundary can show this dialog over the page that opened it. The avatar comes from
FlowHunt `/v2/auth/me`, since OAuth userinfo has no picture. Connections stays its
own page at `/marketing-settings`. `routes/_chat.usage.tsx` does the same for
`/usage`, so marketers get T3's own Usage dialog (cost, tokens and plan limits)
from the sidebar footer. Home shows the cloud summary when connected
and a quiet connection link after a persisted first win otherwise.

- `apps/web/src/amicited/MarketerSettings.tsx` and `apps/web/src/components/settings/ProviderSettingsPanel.tsx`: mount the shared Tool approvals section in AI assistant and Providers settings for the selected environment.
- `apps/web/src/components/settings/settingsSearch.ts`: indexes Tool approvals under Providers as an environment setting.

## Issues and the daily audit

Issues replace the Tools page. Each connected domain gets one upstream scheduled
task, the daily audit, that walks every AmICited report and keeps that domain's
issues current through the issue MCP tools. Its first run, recognised by an empty
issue list, also starts the free checks and up to five tracked prompts. New
audits and agents inherit the project’s default permission mode. `CloudToolkit`
uses the calling thread’s mode for scheduled and interactive work alike.
Destructive AmICited calls still require confirmation. The built-in MCP server defaults to Allow.
Choosing Ask can pause unattended runs on Claude and on Codex threads that permit
approval requests. Codex Full access skips the provider prompt. An issue links
to at most one thread;
In progress and Ready for review are read from that thread, so only open, done
and dismissed are stored. AmICited tables run their own migration list
(`amicited_migrations`) inside the existing database, because upstream refuses
a recorded migration id whose name differs from its own.

- `packages/contracts/src/scheduledTask.ts`, `apps/server/src/scheduledTasks/Schedule.ts`: optional `catchUp` on fixed-time schedules runs a time missed while the machine was off or asleep once, instead of skipping it.
- `packages/contracts/src/{rpc,clientRpcPermissions}.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`, `packages/client-runtime/src/rpc/client.ts`: register `amicited.issues.*`.
- `apps/server/src/ws.ts`: thin issue handlers; connecting or disconnecting a domain turns its daily audit on or off. Saving, adopting or reading the status of a connected domain without an audit starts one, because websites joined through the account never pass the per-domain connect; an audit the user turned off stays off.
- `apps/server/src/server.ts`: provides the issues service and starts its settlement worker on the shared orchestration event sink. Explicit settlement completes linked open issues, while automatic settlement can move inactive threads out of the sidebar without completing their issues.
- `apps/server/src/mcp/McpHttpServer.ts`: registers `issues_list`, `issue_upsert`, `issue_link_thread` and `issue_set_status`; `agentContextBudget.json` records them.
- `packages/contracts/src/orchestratorMcp.ts` and `apps/server/src/mcp/OrchestratorMcpService.ts`: `t3_thread_wait` returns `needsUser` when it times out on a pending question or approval, so the Fix all chat can report it.
- `apps/web/src/components/chat/ChatComposer.tsx`: mounts four suggestions that fill the composer of an empty new chat, and the issue strip in an issue's thread.
- `apps/web/src/components/CommandPalette.tsx`: Open issues replaces Open Tools.
- `packages/contracts/src/ipc.ts`, `apps/desktop/src/{preload.ts,ipc/channels.ts,ipc/DesktopIpcHandlers.ts}`: optional open-at-login bridge so a missed audit runs at startup (XDG autostart on Linux).

## Launch branding

- `apps/web/index.html`: AmICited boot title and an animated splash that copies `AmICitedLoader`, with upstream attribution retained.
- `apps/desktop/package.json`: packaged product name is AmICited Desktop.
- `apps/desktop/src/app/DesktopEnvironment.ts`: AmICited window name with existing stage suffixes.
- `apps/desktop/src/app/DesktopAppIdentity.test.ts`, `apps/desktop/src/app/DesktopPreReadyPlatform.test.ts`: expect the AmICited name in the runtime name, About panel and Linux desktop entry.

## OS identity

The packaged app registers with the OS only under the constants in `@amicited/identity`
(`src/index.ts`, plus OS-only values in `src/os.ts`), so it never replaces, uninstalls or
takes deep links from a T3 Code install on the same machine.

- `scripts/build-desktop-artifact.ts`: app ID, product and artifact names, Info.plist usage text, protocols, Linux package, executable, `StartupWMClass`, maintainer, metainfo and doc paths; the update feed falls back to our repository.
- `apps/desktop/src/electron/ElectronProtocol.ts`, `apps/server/src/httpCors.ts`, `packages/shared/src/{remote,promptLinks,providerAuthReturnUrl}.ts`: the `amicited` scheme (`amicited-dev`, `amicited-preview`).
- `apps/desktop/src/app/{DesktopEnvironment,DesktopEarlyElectronStartup}.ts`: Windows AppUserModelID and the Linux desktop entry ID.
- `apps/desktop/resources/linux/com.amicited.desktop.metainfo.xml` (renamed), `apps/desktop/resources/installer.nsh`, `apps/desktop/scripts/electron-launcher.mjs`, `native/browser-secret/main.c`.
- `apps/desktop/gnome-extension/*`, `apps/desktop/src/snapShot/{KdeSnapShot,HyprlandSnapShot,GnomeCaptureSetup,LinuxSnapShot,linuxCaptureSession}.ts`: screen capture extension UUID, D-Bus names and helper paths under `~/.local/share/amicited`.

The marketer assistant picker saves the existing environment text-generation setting;
local tools resolve that selection per invocation. Tool inputs survive the connection
detour in session storage. No provider credentials are stored in the browser.

- `apps/web/src/modelSelection.test.ts`: covers selection of Claude for marketing generation when the saved default is Codex.
- `apps/web/src/amicited-cloud.browser.test.tsx`: supplies useful audit output to the existing successful-offer fixture.

## Marketer design scope (Wave 4)

- `apps/web/src/marketing.tsx`: supplies upstream Button, Input and Textarea through the portable UI context, only inside marketer mode and first run, and injects T3 work-log disclosures, breadcrumbs, settings groups/rows and category controls into the portable marketing UI.
- `apps/web/src/rpc/amicitedCloud.tsx`: uses the same injected Button for cloud controls and supplies native Collapsible and SettingsGroup to account connection controls.
- `apps/web/src/amicited-cloud.browser.test.tsx`: checks the actual marketer scope and developer-mode exclusion.
- `scripts/amicited/journey-screenshots.ts`: waits for bundled fonts and captures first-run and successful visibility dark states.

There is no upstream Card component in this checkout; marketer cards and section
heads remain semantic containers. Existing Switch, task composer and provider
connection primitives inherit T3’s tokens. No upstream UI-kit variants remain.

## Marketer task handoff and copy

- `apps/web/src/hooks/useHandleNewThread.ts` and its test: optional model selection and immediate-send intent seed an empty draft before navigation.
- `apps/web/src/components/ChatView.tsx`: hands an explicit marketer send intent to the existing composer send operation.
- `apps/web/src/components/chat/DraftHeroProjectHeading.tsx` and `DraftHeroHeadline.tsx`: gate task wording and the no-project escape on workspace mode.
- `apps/web/src/components/chat/ChatHeader.tsx`: adds marketer task breadcrumbs, the workspace label and the marketer workspace segment with the existing breadcrumb primitives.
- `apps/web/src/components/chat/ComposerFooterControls.tsx` and `apps/web/src/components/ComposerContextPermissions.tsx`: show the native access selector in marketer mode; server permission enforcement is unchanged.
- `apps/web/src/marketingNavigation.tsx`: routes standalone marketing UI events through TanStack Router.
- `apps/web/src/routes/__root.tsx`: mounts the navigation bridge for both onboarding and the marketer shell.
- `apps/web/src/components/onboarding/WelcomeWizard.tsx`: marketer-only connection progress and readiness copy, suppressing developer setup details.

## Last verified

Wave 9, 2026-11-06. Existing marketer extension files changed:

- `apps/web/src/marketing.tsx`: removes redundant connection text from General settings.
- `apps/web/src/routes/_chat.tasks.tsx`: whole-row task links, status tones and an empty state.
- `apps/web/src/rpc/amicitedCloud.tsx`: shared promotion eligibility, compact promotion rows and connection-page composition.
- `apps/web/src/amicited-cloud.browser.test.tsx`: connected and snoozed promotion regression rows.
- `scripts/amicited/journey-screenshots.ts`: seven 1344×1016 parity views and remembered sidebar collapse.

Focused tests (27), six package typechecks, focused lint and staged hooks passed.
The r7 journey produced 44 captures without an error capture. Upstream developer
components remain intact; these changes stay within the existing marketer mounts.

## Wave 10 verification

Last verified: 2026-11-06. The existing web extension points changed in this wave:
`src/marketing.tsx` renders recent results as measured dashboard rows;
`src/rpc/amicitedCloud.tsx` groups connection controls in one card;
`src/routes/_chat.tasks.tsx` gives pending input precedence in the status tone;
`src/amicited-cloud.browser.test.tsx` proves editing and a second tool run.
`scripts/amicited/journey-screenshots.ts` adds the revised-input run capture.
No server, provider, transport or upstream UI primitive changed.

## Wave 11 parity corrections

- `apps/web/src/marketing.tsx`: passes router hash separately to resolve the active portable tool pack.
- `apps/web/src/rpc/amicitedCloud.tsx`: removes the nested Home promotion divider wrapper.
- `apps/web/src/amicited-cloud.browser.test.tsx`: covers direct reruns, remembered Tools disclosure and visibility handoff context; updates the dark palette expectation.
- `scripts/amicited/journey-screenshots.ts`: captures writing/keyword fixtures and dark 1344 Home/audit, checks disclosure persistence, and waits for connection-page readiness.

## Cloud component port (Wave 13)

- `apps/web/src/amicited-cloud.browser.test.tsx`: loads the real Tailwind stylesheet for shell/token assertions.
- `apps/web/src/index.css`: imports the scoped cloud token stylesheet and registers the marketing component/evidence sources with Tailwind.
- `scripts/amicited/journey-screenshots.ts`: captures at deviceScaleFactor 2 and calls the font/computed-style evidence writer.

All component and typography changes remain in `@amicited/ui-marketing`.
The existing cloud and web adapters retain their behavior and free-tool gating.

## Wave 14 control variants

- `apps/web/src/marketing.tsx`: injects the existing kit primitives/tooltips and command palette callback; keeps assistant-enable error handling compatible with React Compiler.
- `apps/web/src/routes/_chat.tasks.tsx`: adds a compact list heading and opening affordance.
- `apps/web/src/rpc/amicitedCloud.tsx`: selects the dedicated variable-height promotional row layout.

The marketer adapter uses upstream variants. Provider adapters,
and contracts retain their existing behavior. Marketer navigation and results share
their web/desktop entry points.

The web marketing adapter supplies the T3 menu to result export and
authenticates the tool registry for marketer search;
its browser test covers sidebar, keyboard, tool, result and task navigation.
The patches/ policy remains an owner decision; this round does not change it.

## Chat-first marketer mode (Wave 18)

This supersedes the earlier dashboard landing and website-first flow above.

- `apps/web/src/routes/__root.tsx`: fresh marketer launches enter chat without website onboarding.
- `apps/web/src/marketing.tsx`: opens an upstream draft in the implicit workspace; supplies recent chats and existing subscription connection.
- `apps/web/src/components/chat/DraftHeroHeadline.tsx`: a new marketer chat shows `amicited/NewChatWelcome.tsx`: one plain headline and a small mascot resting on the composer, which leaves once there is a draft.
- `apps/web/src/components/chat/ChatComposer.tsx`: optional website/connection row; hands a preserved prompt to the selected assistant after connection.
- `apps/web/src/components/chat/ChatHeader.tsx`: marketer New chat title.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: plain assistant name, including the Replay development provider; permissions remain available in the footer when a model has no effort controls.
- `apps/web/src/components/chat/MessagesTimeline.logic.ts`: carries marketing outputs on folded work groups.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: shows compact results beneath a folded work group in marketer mode.
- `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`: renders the same card inside expanded tool activity.
- `apps/web/src/rpc/amicitedCloud.tsx`: existing promotion gate in chat and quiet connected chip.
- `apps/server/scripts/dev-replay-agent.ts`: adds a free marketing scenario alongside upstream scenarios.

`marketingChat.tsx` is a thin web adapter to the package-owned result card. The
assistant identity bridge records driver identity separately from instance IDs;
the offer compares friendly assistant names against the measured scope.

- `apps/web/src/components/chat/MessagesTimeline.tsx`: opts marketer mode into keeping marketing-result turns unfolded and shows cloud approval history without a matching tool row at the timeline end. Developer mode retains upstream folding.
- `apps/web/src/components/ChatView.tsx`: pins pending cloud approvals beside child thread approvals above the composer in both modes so folding or virtualizing tool rows cannot hide a decision.
- `apps/web/src/components/chat/useComposerSend.ts`: preserves user text and adds website context separately on the first message.
- `apps/web/src/components/chat/MessagesTimeline.logic.test.ts`: covers keeping results visible and refreshing completed folded entries.
- `apps/web/src/components/ChatView.browser.test.tsx`: extends the existing draft fixture with marketer mode while retaining developer assertions.
- `apps/web/src/amicited-cloud.browser.test.tsx`: replaces retired dashboard assertions with compact-card, result-context and chat-sidebar coverage.
- `apps/web/src/components/chat/ComposerControlsBar.tsx`: friendly disconnected assistant label in marketer mode.

## Chat polish seams

- `apps/web/src/components/Sidebar.tsx`: marketer mode omits project scopes, folders and developer chrome while retaining upstream history, search and actions.
- `apps/web/src/components/sidebar/SidebarThreadRow.tsx`: marketer rows omit Git and worktree metadata.
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: renders the compact offer after a completed assistant response for its marketing run.
- `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`: plain-language marketing approval with inspectable original details.
- `apps/server/src/orchestration-v2/ProviderTurnStartService.ts`: projects each message’s current website and report context into provider instructions, preserving stored user text.
- `apps/web/src/marketingContext{,.test}.ts`: typed adapter for first-message website context and focused projection coverage.
- `apps/server/scripts/dev-replay-agent.ts`: exposes controlled marketing failure and approval evidence scenarios.

The existing composer, model-picker and work-log seams use reactive workspace mode.
Agent marketing calls provide the calling thread’s model selection to the shared
service; standalone RPC calls continue to use the explicit environment default.

## Wave 20 review fixes

- `apps/web/src/components/chat/ThreadNow.tsx`: suppresses message-sync chrome in marketer mode.
- `apps/web/src/components/chat/ThreadErrorBanner.tsx`: suppresses the duplicate sign-in banner when the transcript offers recovery.
- `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`: renders named marketing requests as tool cards with explicit permission buttons.
- `apps/web/src/amicited-cloud.browser.test.tsx`: asserts the failure reason is visible before opening raw details.
- `apps/server/src/marketing/MarketingToolsLive.test.ts`: verifies website and report context projection, including rejected URL schemes.

Existing chat-header, composer, timeline and provider-turn seams preserve T3’s header, distinguish assistant management from sending, and forward the current report and website separately from the user's text. The isolated native capture harness can reuse a stopped journey home to render the authenticated audit without spending another turn.

- `apps/server/scripts/dev-replay-agent.ts`: adds controlled sign-in failure and non-audit approval scenarios for the marketer journey.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: names marketing integration groups, hides marketer reasoning and approval timers.
- `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`: presents only the latest marketer authentication recovery and hides reasoning.

Report questions use `marketingContext` with the environment/thread identity, including
hash-routed Electron windows. Dispatch retains the summary until the server accepts
the message, then clears it. History reads shell summaries only. Approval cards require
an unambiguous same-thread/run execution or native request reference.

- `apps/server/scripts/dev-replay-agent.test.ts`: verifies the controlled sign-in failure crosses the real provider protocol.

Wave 22 uses the existing marketer sidebar and timeline seams for hover actions,
archived chat restoration, scoped resend, provider headings and audit-section
folding. `apps/web/src/hooks/useThreadActions.ts` adds an optional forced
confirmation for marketer deletions. `packages/contracts/src/orchestrationV2.ts`
and `apps/server/src/orchestration-v2/ProjectionStore.ts` expose one optional
marketing-check failure flag on shell rows without loading chat items in history.
`evals/mcp-tool-use/cases/marketing.ndjson` exercises direct audit selection and
preservation of the tool's evidence limits using the existing evaluator.
`apps/server/src/provider/agentContextBudget.json` records the measured marketing
catalog/instruction growth; its normal CI budget label still applies.
`apps/web/src/amicited-cloud.browser.test.tsx` follows the marketer details label.

- `apps/web/src/components/ChatMarkdown.tsx` and its browser tests: marketer mode leaves file names as inline code and bypasses workspace file-link detection.
- `apps/web/src/hooks/useThreadActions.ts`: optional marketer deletion copy and action label through the existing confirmation path.
- `packages/contracts/src/ipc.ts`, `apps/web/src/confirmDialog.ts`, and `apps/web/src/components/ConfirmDialogHost.tsx`: optional confirmation action label, retaining upstream defaults.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: quiet marketer thinking state until visible answer content, suppressed during approvals.
- `apps/web/src/marketingRecovery.browser.test.tsx`: drives the actual marketer recovery component across the authentication boundary and successful retry.
- `apps/server/scripts/dev-replay/marketing_transcript.ndjson`: gives the controlled marketing scenario an initial thinking interval for capture.

- `apps/web/src/components/ChatMarkdown.permissions.browser.test.tsx`: explicitly selects developer mode for workspace file-action permission cases.

Wave 24 keeps marketing instructions out of developer turns: the existing
`apps/web/src/components/chat/useComposerSend.ts` context seam marks marketer
messages, including those without a website. `@amicited/tools-core` supplies
marketing guidance only for that context; the generic
`packages/provider-core/src/server/orchestrationInstructions.ts` no longer
contains it. `apps/server/src/provider/agentContextBudget.json` reflects the
smaller developer context. `ProjectionStore.ts` normalizes native MCP result
envelopes in SQL and memory; its existing parity table covers structured and
text-wrapped failures and partial results. The controlled marketing Replay
fixture now supplies partial coverage for UI evidence.

- `apps/web/src/components/ui/sidebar.tsx`: adds the thread row size for a full-width native selection surface with inset content.
- `apps/web/src/components/ui/table.tsx`: adds `size="lg"`, a `text-sm` table for the AI Visibility prompt list; the default stays `text-xs`.
- `apps/web/src/components/sidebar/SidebarChrome.tsx`: optional brand slot lets marketer mode reuse the complete T3 header backdrop and height.
- `apps/web/src/components/sidebar/SidebarThreadHeader.tsx`: optional labels and project-action visibility reuse T3 search and icon actions for chats and archives.
- `apps/web/src/index.css`: scans marketer components and registers their aliases to existing T3 tokens; no secondary palette.

The old marketer button/input variants and font/colour overrides are removed.
Marketer approvals use `WorkLogRow` and `ComposerPendingApprovalActions`;
marketing results use `WorkLogButton` and `WorkLogDetails` through the UI adapter.

- `apps/web/src/marketingChat.tsx`: connects report questions and uses composer approval actions.
- `apps/web/src/components/chat/ComposerPendingApprovalActions.tsx`: optional ghost decline control for marketer approvals, preserving the default upstream presentation.
- `apps/web/src/marketingOffer.browser.test.tsx`: supplies the report-question hook at its mocked subscription boundary.

- `apps/web/src/components/AppSidebarLayout.tsx`: shares the existing macOS fullscreen-aware title-bar inset hook with the marketer boundary. The marketer shell keeps the inset in full screen, where the traffic lights slide over the collapsed sidebar toggle.
- `apps/web/src/rpc/amicitedCloud.tsx`: accepts connection-tool offers through the existing trial card and persistent promotion gate.
- `apps/web/src/marketingOffer.browser.test.tsx`: extends the existing offer table to connection results and hidden offers.
- `apps/server/scripts/dev-replay-agent.ts`: registers the controlled hidden-offer marketing scenario.

`amicited_connection` uses the existing cloud service and provider-injected local
MCP toolkit. Connected calls name `amicited_cloud_discover` and `amicited_cloud_call`,
which remain attached for Claude and Codex without exposing credentials.
Disconnected calls describe measured visibility and tracking;
connection actions require a first useful local result. The latest marketer
message carries the browser's offer preferences; a hidden or snoozed preference
suppresses suggestions. Existing chats retain their submitted preference until
the next message. Developer messages carry no marketing promotion context.

Wave 30 keeps existing cloud RPC and toolkit seams and adds:

- `apps/web/src/components/chat/ComposerModelEffort.tsx`: marketer footer exposes the native access selector and omits workflow controls.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: hides Replay in production marketer mode.
- `apps/web/src/components/chat/TimelineWorkEntryRow.tsx`: sends cloud tool results through the marketer renderer.
- `evals/mcp-tool-use/run.ts`: includes real cloud proxy declarations in the evaluator.

- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: names completed marketing work from its actual results.
- `apps/server/src/provider/AgentContextBudget.test.ts` and `agentContextBudget.json`: measure the real discovery/call proxy declarations.
- `apps/web/src/amicited-cloud.browser.test.tsx`: exercises shared connect and cancellation without stale completion.
- `scripts/amicited/journey-screenshots.ts`: isolated MCP fixture captures alongside the existing journey.

## Cloud approvals and readable results

- `apps/server/src/ws.ts`, `packages/contracts/src/clientRpcPermissions.ts` and `apps/server/src/observability/RpcInstrumentation.ts`: settings-authorized cloud approval answers and access invalidation; agents cannot answer these through the cloud proxy.
- `apps/server/src/amicited/toolResult.ts`: maps package-owned JSON normalization failures to readable MCP errors and logs the cause.
- `apps/server/src/amicited/CloudToolkit.ts`: delegates approval to app-owned pending requests; ignores model approval flags.
- `apps/web/src/components/chat/MessagesTimeline.logic.ts`: includes cloud calls in compact results outside collapsed work groups.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: folds discovery into one compact result.
- `apps/server/scripts/dev-replay-agent.ts`: adds the controlled cloud site-health scenario.
- `apps/web/src/components/chat/MessagesTimeline.logic.test.ts`: covers cloud results in the existing completed-turn folding case.

Cloud MCP calls wait up to ten minutes for an app-owned decision and return the
actual result in that same call. Provider runtime responses require a native
provider request, so cloud requests use the bounded-wait fallback. Pending cards
are recovered from the server after remount; restart cancels them safely.

- `apps/server/src/auth/RpcAuthorization.ts`: permits orchestration readers to see pending cloud approvals; answering remains settings-write protected.
- `apps/web/src/components/chat/ChatComposer.tsx`: displays pending cloud requests at the normal composer approval location.
- `apps/web/src/marketing.tsx`: shows Needs your OK for threads waiting on a cloud decision.
- `packages/amicited-ui/src/marketing.css`: the collapsed rail is 48px; the upstream floating toggle keeps the fullscreen-aware native control inset independently of the rail width.

- `scripts/amicited/electron-screenshots.mjs`: disables the viewport resize overlay and compares matching sidebar title elements.
- `apps/web/src/marketingOffer.browser.test.tsx`: supplies the additional cloud adapter exports in the existing isolated mock.

- `apps/server/src/amicited/Cloud.ts`: cancels pending cloud calls on service shutdown and accepts a loopback MCP endpoint only when Replay capture is enabled.
- `apps/server/scripts/dev-replay-agent.ts`: opt-in live cloud capture calls the actual injected MCP tools and persists their returned results.
- `scripts/amicited/electron-screenshots.mjs`: uses the installed Electron binary and optionally captures the production OAuth login boundary in an isolated browser.

- `packages/client-runtime/src/rpc/client.ts`: registers the AmICited approval snapshot stream as a destination-environment subscription.

- `apps/web/src/rpc/amicitedApprovals.tsx`: isolated cloud approval adapter shared by work rows and the timeline fallback; `marketingApprovals.browser.test.tsx` verifies pushed updates and argument matching.

- `apps/web/src/components/chat/ComposerControlsBar.tsx`: pending cloud approvals replace the stale Replay step label with Needs your OK.

## Domain projects

Domain metadata and keyring routing belong to `@amicited/cloud-client` and are
stored separately from upstream project contracts. Domain folders use T3's
existing named-project service under the environment's T3 home. No patch files.

- `apps/web/src/marketingDomains.tsx`: environment RPC adapter, domain creation and project lifecycle controls; uses existing project commands and native dialog/settings components.
- `apps/web/src/marketing.tsx`: groups existing thread shells by domain project ID and shares SidebarProvider visibility with the upstream floating control.
- `apps/web/src/components/AppSidebarLayout.tsx`: exports the existing sidebar control with optional marketer action labels; keyboard/menu behavior is shared.
- `apps/web/src/components/sidebar/SidebarThreadHeader.tsx`: optional new-project label, keeping the upstream icon and tooltip.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`: optional connection status, actions and New chat label; marketer groups use the upstream project snapshot builder and folder header.
- `apps/web/src/components/DevReplayHost.tsx` and `vite-env.d.ts`: marketer captures prefer the current registered domain over the implicit scratch project. The dev console accepts an explicit runtime mode for permission evidence; its default stays supervised.
- `apps/server/src/project/ProjectService.ts`: optional onProjectDeleted lifecycle hook after the existing project deletion commits, shared by UI and MCP callers.
- `apps/server/src/server.ts`: provides the AmICited domain cleanup implementation through the project lifecycle hook.
- `apps/web/src/components/chat/{ChatComposer.tsx,useComposerSend.ts}` and `marketingChat.tsx`: thread project determines the website context and connection warning.
- `apps/server/src/amicited/{Cloud.ts,CloudToolkit.ts}` and `mcp/toolkits/marketing/handlers.ts`: project-scoped keyring clients and connection-tool status; approvals aggregate through the existing stream.
- `apps/server/src/ws.ts`: domain metadata and connection RPC forwarding, with existing-project validation.
- `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`: authorization and telemetry registration; credential-bearing calls are excluded from tracing.
- `apps/web/src/rpc/amicitedCloud.tsx`: domain settings and current-thread promotion actions.

The old browser website migrates into a first named project. The old keyring
credential moves to that first domain; it is cleared only after the destination
write succeeds. A durable migration marker protects later developer connections
from being migrated again. Metadata and local tools remain available if the
keyring is unavailable. Explicit account reuse shares a server-side credential reference
to avoid copying rotating OAuth refresh tokens. Disconnecting one shared domain
detaches it without revoking the other domain's credential. Grants and pending
approvals for that domain's bound threads are released. Starting a different
connection detaches a shared account first and clears the cached remote domain
ID. Chats without a registered domain create one before connecting.

Free discovery does not expose a workspace-domain list. Matching is learned
from a user-approved `list_domains` result, without an extra paid status probe.

- `apps/web/src/components/CommandPalette.tsx`: marketer Tools and AmICited navigation actions alongside the existing Settings action.

- `apps/web/src/components/chat/ChatHeader.tsx`: marketer breadcrumb uses the thread domain hostname.

## Domain CMS and site files

- `apps/web/src/marketingDomains.tsx`: T3 select and native folder picker; folder projects use the upstream project-create command and Git URLs use source-control clone with its existing progress stream and managed projects root.
- `apps/server/src/ws.ts`: authenticated folder-inspection RPC forwards to the AmICited site-files inspector. Metadata saves validate the connected path against the destination project root.
- `packages/contracts/src/clientRpcPermissions.ts` and `apps/server/src/observability/RpcInstrumentation.ts`: settings-write authorization and telemetry for inspection.
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: marketer changed-files row opens the existing turn diff.
- `evals/mcp-tool-use/run.ts`: CMS fixtures import the production domain instruction rather than copying it.

The domain keeps its original project ID for tracking, Cloud and settings. Site
folder changes record a separate project for new chats, so existing chats and
their checkpoints can resolve their original project root. The marketer
sidebar groups those projects under the same domain. Configure validates that
the chosen workspace is still signed in and checks its cloud catalog and allowance
before provisioning the local project.

- `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`: plain-language marketer edit/command headings alongside the unchanged native approval details and decisions.

`apps/web/src/marketingDomainStore.ts` and `@amicited/ui-marketing/mode` provide
dependency-light readers so project creation does not import the domain UI recursively.

Wave 39 site-file corrections:

- `packages/client-runtime/src/state/threadRequests.ts`: carries the related file-change paths into pending approvals.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`: prioritizes the hostname when a custom domain status is supplied.
- `apps/web/src/components/ChatView.tsx`: renders upstream diff panels in marketer mode with an explicit Close control.
- `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`: presents relative file names and compact outline approval actions, with raw details under More.
- `apps/web/src/components/chat/TimelineAssistantRows.tsx`: uses an aligned, underlined Review action.

- `apps/web/src/components/chat/ChatRightPanel.tsx`: accepts optional inline layout controls for the marketer diff close action; `RightPanelTabs.tsx` keeps its inline titlebar-controls reserve when they are passed, so the action sits left of the fixed maximize and panel toggles.

- `apps/web/src/components/DiffWorkerPoolProvider.tsx`: initializes both diff themes so a theme switch cannot render before its theme reaches the workers.

- `apps/web/src/components/RightPanelTabs.tsx` and `components/chat/ChatRightPanel.tsx`: optional add-menu visibility for the marketer review panel.
- `apps/server/src/orchestration-v2/RuntimePolicy.test.ts`: verifies selected access modes remain unchanged for site folders even when metadata is unavailable.

- `apps/web/src/filePathDisplay.ts`: optional workspace-label omission for marketer file rows and approvals, matching the review diff.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.browser.test.tsx`: verifies short hostnames fit at rest and visible status icons and actions do not overlap on hover or focus, for short and long hostnames.

- `apps/web/src/components/chat/MessagesTimeline.logic.ts`: optional folder-label omission for marketer work rows while retaining upstream label selection.

- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: passes marketer folder-label omission to live work-row labels.

## Thread context and sidebar parity

- `apps/web/src/components/AppSidebarLayout.tsx`: optional sidebar content and marketer control labels share the upstream resize rail, width persistence and native title-bar inset.
- `apps/web/src/components/Sidebar.tsx`: optional domain folder renderer, new-domain callback and header actions retain upstream search, keyboard navigation, lifecycle menus and Settled/Snoozed shelves.
- `apps/web/src/components/sidebar/SidebarThreadRow.tsx`: marketer rows retain native metadata and context menus, preserve marketer check/sign-in failures, map cloud approvals to Needs your OK, and accept a site-folder fallback or managed-folder location omission.
- `apps/web/src/components/ChatView.tsx`: marketer chats mount the saved upstream details card and header control only for site folders or linked PRs; managed domains omit Git/editor controls.
- `apps/web/src/components/threadActionMenu.logic.ts` and `hooks/useThreadActionMenu.ts`: linked threads offer Open pull request in both the sidebar and header menus.

- `apps/web/src/components/{Sidebar,AppSidebarLayout}.browser.test.tsx` and `components/ui/sidebar.browser.test.tsx`: cover marketer lifecycle menus and shelves, drag limits and saved width after remount.
- `apps/web/test/fakeEnvironment.ts`: optional shell metadata and socket snapshot refresh support full-app PR, location and recovery fixtures without external calls.

- `apps/web/src/components/chat/{ComposerFooterControls,ComposerModelEffort}.tsx` and `runtimeModeConfig.ts`: marketer composer and model picker expose upstream permissions with the Ask before acting label.
- `apps/web/src/contextMenuFallback.ts`: supports the shared external-link menu icon.
- `apps/web/src/components/chat/ThreadDetailsPanel.tsx`: marketer metadata rows retain location, branch, PR and Review while restricting Git/editor actions to Git site folders.
- `apps/web/src/hooks/useThreadActionMenu.test.ts`: explicitly retains developer wording for the upstream menu permission fixture.
- `apps/web/src/rpc/amicitedCloud.tsx`: cloud link actions use the native link button variant.

- `apps/web/src/components/chat/ComposerPermissionsSection.browser.test.tsx`: verifies the two labelled marketer access choices.
- `apps/server/src/mcp/toolkits/marketing/handlers.test.ts`: covers both access modes and read-only clients.
- `packages/provider-core/src/server/McpProviderSessions.ts` owns the live connection registry. The Claude and Codex adapters report status and bind recovery to the originating query or native thread. Their session finalizers retire the binding.
- `packages/contracts/src/{index,rpc,clientRpcPermissions}.ts`, `packages/client-runtime/src/rpc/client.ts`, and the server's `ws.ts`, `RpcAuthorization.ts` and `RpcInstrumentation.ts` expose the provider-management-only status stream and connection command.
- `apps/web/src/marketing.tsx` and `components/sidebar/SidebarChrome.tsx` mount the warning on Settings. `MarketerSettings.tsx`, `SettingsSidebarNav.tsx`, `settingsSearch.ts`, `SettingsScopeSentence.tsx` and the generated route tree expose the local Tools page in both modes.
- `packages/contracts/src/{amicitedMcpApprovals,index,server,settings}.ts`, `packages/shared/src/serverSettings{,.test}.ts`: define MCP approval settings and merge per-server updates and resets.
- `apps/server/src/policy/managedSettings.ts` and `apps/server/src/serverSettings.test.ts`: allow managed locks on the approval record or on a server, including names with dots.
- `apps/server/src/orchestration-v2/Adapters/{Claude,Codex}AdapterV2{,.test}.ts`: translate Inherit, Ask and Allow into provider rules at query or thread start. The built-in server defaults to Allow and AmICited owns its action confirmations.
- `apps/server/src/provider/{Claude,Codex}Provider.ts`, `apps/server/src/provider/ProviderRegistry.test.ts`, and `packages/provider-core/src/server/snapshotProbe.ts`: publish configured server names for the providers that support the setting. Codex names come from its `config/read`; Claude's are read from its MCP config files by `Drivers/ClaudeMcpServers.ts` (`ClaudeSkills.ts` exports its config-dir resolver), because asking Claude would start every server on each health probe.

- `apps/web/src/components/chat/useComposerSend.ts`: uses the shared effective composer mode before persisting thread settings and dispatching turns; developer policies remain unchanged.

- `apps/web/src/components/ChatView.tsx`: normalizes saved marketer access at the shared composer boundary for sends, continuations and queued work.
- `apps/web/src/components/chat/useComposerResume.ts`: persists next-turn settings before releasing a held queue, including queue-only resumes.
- `apps/web/src/marketingChat.tsx`: normalizes and saves the access mode before retrying a sign-in failure.
- `apps/server/scripts/dev-replay-agent.ts`: capture-only domain substitution keeps recorded tool rows consistent with the site-folder fixture.

## Inline tool approvals

- `packages/contracts/src/{amicitedMcpApprovals,settings}.ts`, `packages/shared/src/serverSettings{,.test}.ts`, and `apps/server/src/serverSettings.test.ts`: persist AmICited's checks, workspace changes, and platform connection changes preferences with independent resets and managed policy locks. Deletes have no preference.
- `apps/server/src/server.ts`: gives the cloud client access to the server's effective settings for its confirmation gate.
- `apps/server/src/provider/CodexMcpElicitation{,.test}.ts` and `apps/server/src/orchestration-v2/Adapters/CodexAdapterV2.ts`: recognize Codex's generic tool-call approval form and honor the current effective server preference during active turns.
- `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2{,.test}.ts`: describe native MCP permissions and apply an SDK session rule after explicit approval; Claude's ask and deny rules retain precedence.
- `packages/contracts/src/orchestrationV2.ts` and `packages/client-runtime/src/state/threadRequests.ts`: carry structured MCP tool information through the approval turn item and pending request selector.
- `apps/web/src/components/chat/{MessagesTimeline,TimelinePendingApprovalRow,TimelineWorkEntryRow,TimelineWorkGroupRows}.tsx`, `MessagesTimeline.logic.ts` and `timelineRowContext.ts`: mount the shared MCP approval card and keep resolved approval rows at their transcript position.
- `apps/web/src/components/settings/settingsSearch.ts`: indexes the AmICited confirmation families and deletes under Tool approvals.
- `apps/web/src/marketingChat.tsx`, `apps/web/src/rpc/amicitedApprovals.tsx`, and `apps/web/src/marketingApprovals.browser.test.tsx`: keep AmICited confirmations and their resolved rows attached to the corresponding marketer tool call when the call is visible.

## First-run setup

- `apps/web/src/components/onboarding/WelcomeWizard.tsx`: marketer setup reuses provider cards, the managed ChatGPT flow and the existing Claude installer/login command. Marketer commands run on click; developer setup retains command review.
- `apps/web/src/components/chat/ComposerControlsBar.tsx`: Choose assistant opens the shared setup dialog in marketer mode.
- `apps/web/src/hooks/useHandleNewThread.ts`: marketer scratch requests prefer the last registered domain; explicit domain requests keep their destination.
- `apps/server/src/amicited/Cloud.ts` and `ws.ts`: read/write the small AmICited setup file, outside browser profiles, through authenticated RPC.
- `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`, and `apps/server/src/observability/RpcInstrumentation.ts`: setup read scopes and guarded settings writes.
- `packages/client-runtime/src/state/commandPermissions.test.ts`: includes setup writes in destination permission checks.

`marketingSetup.tsx` owns first-run and repeat setup, including the assistant
step that first-run setup can't pass without a saved default, and `marketingDomains.tsx`
shares the same domain editor across setup, New domain and Edit domain.

- `apps/web/src/components/settings/CodexSetupSection.tsx`: optional marketer presentation names ChatGPT, explains setup state and omits CLI choices while preserving the managed install and browser sign-in path.

- `apps/web/src/components/chat/ProviderStatusBanner.tsx`: hides developer provider diagnostics in marketer mode, where assistant setup and the composer own recovery; developer behavior is unchanged.
- `apps/web/src/components/chat/ProviderStatusBanner.test.ts`: covers the mode boundary alongside existing provider status cases.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: the marketer docked composer uses the provider's full model display name.

- `apps/web/src/components/settings/ProviderAuthenticationSection.tsx`: corrects the shared browser sign-in helper wording.

## Local site previews

- `apps/server/src/amicited/SitePreview.ts` and `mcp/McpHttpServer.ts`: authenticated site-preview tools adapt T3's existing persistent terminal manager, with caller-thread ownership and Full access checks. No separate process manager.
- `apps/server/src/provider/AgentContextBudget.test.ts` and `agentContextBudget.json`: include the terminal adapter and its three advertised tools.
- `apps/web/src/components/ChatView.tsx`, `RightPanelTabs.tsx`, and `preview/agentOpenedPreviews.ts`: retain T3's panel toggle and Browser launcher in marketer mode and reveal agent-opened sites beside chat. `marketingSitePreview.tsx` adapts terminal metadata and existing log/close actions to the marketer status row.
- `apps/web/src/components/ChatView.browser.test.tsx` and `preview/agentOpenedPreviews.test.ts`: cover panel availability, hide/show and automatic browser reveal.
- `evals/mcp-tool-use/run.ts`: includes the site-preview tool definitions in marketer evals.

- `apps/web/test/fakeEnvironment.ts`: provides completed setup state so full-app marketer fixtures reach the chat.
- `apps/web/src/components/settings/ProjectDefaultsSettings.tsx`: optional `showWorkspace` lets the marketer Edit domain dialog reuse the project model defaults without the Local/New worktree row for domains with no site folder.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`: optional `keepChevron` stops the hover actions from covering the collapse chevron; marketer domain headers set it.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`: optional `icon` replaces the project favicon; marketer domain headers pass the site's favicon.
- New chat discovery in marketer mode: `SidebarProjectFolderHeader.tsx` takes an optional `pinNewThread` that keeps the New chat button visible at rest (domain headers set it), and `SidebarThreadHeader.tsx` takes an optional `hideNewThread` that drops the header pen. The New task pen opens a searchable picker for all registered domains.

- `apps/web/src/hooks/useHandleNewThread.ts`: marketer new chats resolve domain, environment and recommended assistant defaults before carry-over.
- `apps/web/src/components/chat/ProviderModelPicker.tsx`: optional effort suffix for the marketer assistant setup preview.
- `apps/web/src/components/settings/ProjectDefaultsSettings.tsx`: marketer domain model wording and recommended automatic defaults.

## Projects without a domain

Marketers can add a project with no website: a name and, optionally, a folder.
Without a folder the project gets a new managed folder like a domain does. The
project itself is upstream's; `@amicited/cloud-client/projects` keeps only which
projects were added this way and in which AmICited workspace, in
`amicited-projects.json` beside the domain metadata, so the sidebar can show them
without showing orphaned clones or other workspaces' projects. Chats in these
projects carry no website context.

- `apps/server/src/ws.ts` and `apps/server/src/amicited/AddProject.ts`: list and add handlers; a folder already used by a domain is refused.
- `apps/server/src/amicited/Cloud.ts`: project deletion also forgets the project.
- `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts`, `apps/server/src/observability/RpcInstrumentation.ts`: adding needs settings write and orchestration operate, like configuring a domain.
- `apps/web/src/hooks/useHandleNewThread.ts`: new chats in such a project stay there instead of moving to the last domain.
- `apps/web/src/components/chat/ChatHeader.tsx`, `ChatView.tsx`, `TimelinePendingApprovalRow.tsx`: the breadcrumb names the project, and a chosen folder counts as the site folder for thread details and approval copy.
- `apps/web/src/components/Sidebar.tsx`: the filter menu and empty state offer "Add domain or project"; they open one dialog whose first step chooses a domain or a project. `scripts/amicited/*` captures pick Domain there.
- `apps/web/test/fakeEnvironment.ts`: `withFakeLocalProjects` sets the project list.

## Domain favicons

`apps/server/src/amicited/DomainFavicons.ts` downloads each domain's live `/favicon.ico` once and sets it as the project's existing external `faviconPath` override, so every upstream project icon surface shows it without client changes. Icons the user picked, and a reset to Automatic, are kept.

- `apps/server/src/server.ts`: provides the domain favicon service with the runtime services, where project updates are available.
- `apps/server/src/ws.ts`: domain list starts a background favicon sync.
- `apps/server/src/amicited/Cloud.ts`: project deletion also removes the domain's saved favicon.
- `apps/server/src/ws.test.ts`: mocks the favicon service in the shared unused RPC services.

## CI runners

Upstream runs CI on Blacksmith. This repository has no Blacksmith runners, so a job
with a `blacksmith-*` label queues until GitHub cancels it a day later. Workflows we
run use GitHub-hosted labels:

- `.github/workflows/ci.yml` and `.github/workflows/release.yml` install the desktop package’s pinned Chromium headless shell for the Ad Library DOM test.
- `.github/workflows/ci.yml`: `runs-on` is `ubuntu-24.04` or `macos-26`; job timeouts are raised for the 4 vCPU hosted runners.
- `.github/workflows/windows-tests.yml`: `runs-on` is `windows-2025`.
- `.github/workflows/release.yml`: `runs-on` and the desktop `runner` inputs are `ubuntu-24.04`, `ubuntu-24.04-arm` or `macos-26`; preflight, test and bundle timeouts are raised. The `finalize` job runs in the `release` environment and opens a version bump PR with the workflow's `GITHUB_TOKEN` when upstream's Release App secrets are not set. `release-desktop.yml`: the packaging timeout is raised.
- `scripts/prepare-server-compile-cache.cjs`: an Intel macOS cache timeout under Rosetta discards partial bytecode and allows packaging to finish. `scripts/lib/server-compile-cache.test.ts` covers the fallback.

Workflows we do not run are also disabled in repository settings. That state is not
in the repository: `gh workflow list --all` shows it, and a workflow that arrives
with a merge starts enabled. After each merge, disable or convert anything new, and
check the files above kept their labels.

The workflows that publish, deploy, or use an outside account no longer target T3's
accounts, and each job is gated in the file as well. A job runs only in
`QualityUnit/amicited-desktop` and only when a maintainer sets its repository
variable to `true`, so enabling a workflow in settings does not start it:

| Variable                           | Workflows                                                                                        |
| ---------------------------------- | ------------------------------------------------------------------------------------------------ |
| `AMICITED_RELEASES_ENABLED`        | `release.yml` (with `release-desktop.yml`), `publish-aur.yml`                                    |
| `AMICITED_AUR_ENABLED`             | `publish-aur.yml` and the `publish_aur` release job, on top of the releases variable             |
| `AMICITED_NPM_ENABLED`             | the `publish_cli` release job (and so the Discord announcement), on top of the releases variable |
| `AMICITED_DESKTOP_PREVIEW_ENABLED` | `desktop-macos-preview.yml`, `desktop-macos-preview-publish.yml`                                 |

Inside a release, the marketing jobs also skip until `VERCEL_MARKETING_PROJECT` is set; it has
no default. Apart from `release.yml` and `release-desktop.yml`, these
workflows still use `blacksmith-*` runner labels; convert them before enabling one.
`pr-vouch.yml` stays disabled.

## Rebranded marketing site and docs

These upstream paths are rewritten for AmICited, not patched at a point. On an upstream merge,
keep our version and port only upstream changes that still apply to AmICited.

- `apps/marketing/**`: AmICited home, download and legal pages; values come from `@amicited/identity`.
- `docs/user/**`, `docs/README.md`, `README.md`,
  `CONTRIBUTING.md`, `.github/SECURITY.md`, `.github/ISSUE_TEMPLATE/*`,
  `.github/pull_request_template.md`. `LICENSE` adds our copyright line above T3 Tools' notice.

## Remote access and the mobile app are removed

Remote access between machines and the mobile app are deleted from this fork, not
disabled: T3 Connect (relay, Clerk sign-in, managed cloudflared tunnel), LAN and
Tailscale sharing, pairing links and QR codes, SSH environments and SSH device hosts,
peer links (Linked environments), guest links, the hosted web app, and `apps/mobile`
with its workflows, scripts, patches and docs. `infra/relay`, `packages/ssh` and
`packages/tailscale` are gone. The server listens only on loopback. Local MCP sign-in
for outside agents keeps one-time pairing codes.

The hosted web ChatGPT handoff is deleted with them: the desktop no longer answers the
`amicited://auth/codex` deep link (`apps/desktop/src/app/DesktopAppLinks.ts`), the web app no
longer reads a `#codex-auth=` delivery (`apps/web/src/providerAuthDelivery.ts`, `appInit.tsx`),
and Codex settings offer no desktop return link (`CodexSetupSection.tsx`).
`packages/shared/src/codexAuthHandoff.ts` keeps only request and callback validation, and
`codexAuthCallback.ts` never redirects the code elsewhere.

On an upstream merge, drop upstream changes to these areas: resolve modify/delete
conflicts by keeping the deletion, and remove any new upstream code that only serves
them. Shared code that upstream changes keeps its local-only shape here.

## The `amicited` CLI, releases and self-update

The CLI is `amicited`, built and released from `QualityUnit/amicited-desktop`. It never
downloads, installs or follows instructions from T3 Code's repository, npm package or site.
Names come from `@amicited/identity` (`index.ts`) and `@amicited/identity/cli` (`cli.ts`).

- `packages/shared/src/cliRelease.ts`: release repository, archive names (`amicited-<version>-<platform>`), the `AMICITED_RELEASE_BASE_URL` override, and the `amicited` key of the npm manifest. A `t3-*` release can never satisfy a lookup.
- `apps/server/src/cloud/{npmRelease,pinnedRuntime,selfUpdate,servicePreflight}.ts`, `apps/server/src/serviceLauncher.ts`, `apps/server/src/cli/{update,invocation}.ts`: the npm package, executable, launcher and `AMICITED_INSTALL_BIN_DIR` names. Launchers named `t3` are never read, repointed or pruned.
- `apps/server/src/binCli.ts` and `apps/server/src/cli/**`: the root command name, and help and message copy.
- `apps/server/package.json`: the `amicited` bin and repository. The workspace name stays `t3`: the Effect language service derives the `t3/...` service keys from it, and renaming it would rewrite about 200 of them.
- `apps/server/vite.config.ts`, `apps/server/scripts/cli.ts`, `scripts/build-cli-archive.ts`, `scripts/build-npm-launcher.ts`, `scripts/npm-launcher/amicited.mjs` (was `t3.mjs`), `scripts/npm-launcher/bin.mjs`, `scripts/build-desktop-artifact.ts` (WSL runtime): the executable, archive and npm package names.
- `scripts/install.sh`, `scripts/install.ps1`: our repository, `AMICITED_*` variables, `~/.amicited` and the `amicited` link.
- `apps/desktop/src/app/DesktopCliShim.ts`, `DesktopCliCommand.ts`: the launcher is `amicited` with its own marker, so the app never claims or removes T3 Code's `t3`.
- `apps/desktop/src/wsl/DesktopWslEnvironment.ts`, `apps/desktop/src/backend/DesktopBackendConfiguration.ts`: the WSL runtime executable name.
- `apps/web/src/appInit.tsx` starts `apps/web/src/components/DesktopUpdateAvailableToast.tsx`, the startup offer to update in one click. `downloadLocalUpdate` and `installLocalUpdate` moved from `SidebarUpdatePill.tsx` to `desktopUpdate.toast.tsx` so startup does not load the sidebar.
- `apps/desktop/src/app/DesktopStartupRecovery.ts`, `apps/web/src/components/desktopUpdate.logic.ts`, `apps/web/vite.config.ts`: release links fall back to our repository and download page; the restart prompt and Apple Silicon warning name the product.
- `apps/server/src/provider/ModelManifest.ts`: only the bundled manifest, unless `AMICITED_MODEL_MANIFEST_URL` names one to poll.
- `apps/server/src/provider/providerCompatibility.ts`: advisories match `UPSTREAM_T3_CODE_VERSION`, the T3 Code release this build is merged from. Update it with each weekly merge.
- `apps/server/src/triage/*`, `.github/triage/PLAYBOOK.md`: no remote playbook; source from our repository; reports go to support by email.
- `knip.jsonc`: the identity package keeps its shared manifest as written.
- `scripts/lib/cli-external-packages.ts`: `zod` stays staged for `@cursor/sdk` but is bundled, because the bundled MCP SDK imports it as ESM. AmICited server code loads `undici` and `@napi-rs/keyring` through `createRequire`, as upstream does.
- `scripts/build-desktop-artifact.ts`: a signed macOS build without Clerk configuration signs without the associated-domains entitlement instead of failing.

## Agent and provider identity

Identity values come from `@amicited/identity` (`packages/amicited-identity`). Its
`src/index.ts` is shared byte-identical across the rebrand branches; this slice adds
`src/agent-identity.ts`. Each upstream file below imports a constant instead of a T3 literal.
Every package that imports it lists `@amicited/identity` in its `package.json`.

- `apps/server/src/provider/CodexProvider.ts`, `apps/server/src/provider/CodexChatGptAuth.ts`: Codex originator, clientInfo and ChatGPT `agent_name_hint` are `CLIENT_NAME`.
- `apps/server/src/provider/Drivers/ClaudeHome.ts`: `CLAUDE_CODE_ENTRYPOINT` is `USER_AGENT_PRODUCT`.
- `packages/provider-grok/src/server/acpSupport.ts`: no longer sets `GROK_OAUTH2_REFERRER` (T3's xAI partner value).
- `packages/source-control-github/src/server/GitHubRequestPolicy.ts`, `GitHubAppSignIn.ts`, `packages/source-control-gitcafe/src/server/GitCafeApi.ts`: User-Agent is `USER_AGENT_PRODUCT`.
- `packages/source-control-github/src/shared/definition.ts`, `src/server/GitHubAppSignIn.ts`, `src/server/GitHubSourceControlProvider.ts`: GitHub App sign-in reads `GITHUB_APP` and `AMICITED_GITHUB_APP_CLIENT_ID`; with no app configured it is hidden.
- `apps/server/src/mcp/McpHttpServer.ts`: MCP `serverInfo.name` is `PRODUCT_NAME`.
- MCP registration key `MCP_SERVER_KEY` (`amicited-local`, Codex direct twin `amicited-local-direct`): `apps/server/src/orchestration-v2/Adapters/ClaudeAdapterV2.ts` (also its tool allowlist), `CodexAdapterV2.ts`, `packages/provider-acp/src/server/adapter.ts`, `mcpOverAcpBridge.ts`, `runtimeModel.ts`, `packages/provider-cursor/src/server/adapter.ts`, `packages/provider-opencode/src/server/adapter.ts`, `v2/adapter.ts`, `packages/provider-muse/src/server/adapter.ts`, `packages/provider-pi/src/server/mcpExtensionSource.ts`, `packages/provider-core/src/server/orchestrationInstructions.ts`.
- `packages/shared/src/t3McpToolPresentation.ts`, `packages/provider-acp/src/server/runtimeModel.ts`: tool-name parsing accepts `amicited-local` and still accepts the upstream `t3-code` names so recorded replays resolve.
- Agent-facing copy names the product through `PRODUCT_NAME` / `PRODUCT_SHORT_NAME`: `packages/provider-core/src/server/orchestrationInstructions.ts` (also the `<amicited_instructions>` tags), `runtimeInstructions.ts`, `textGenerationPrompts.ts`, `apps/server/src/provider/CodexDeveloperInstructions.ts` (`amicited_*` context keys), `apps/server/src/mcp/` tool titles, descriptions and errors, `apps/server/src/device/AgentDeviceShim.ts`, and the orchestration wake and status messages in `apps/server/src/orchestration-v2/`.
- Client names sent to agent runtimes use `USER_AGENT_PRODUCT` or `CLIENT_NAME`: `packages/effect-acp/src/client.ts`, `packages/provider-acp/src/server/adapter.ts`, `packages/provider-acp-registry/src/server/auth.ts`, `probe.ts`, `packages/provider-grok/src/server/status.ts`, `textGeneration.ts`, `packages/provider-kiro/src/server/status.ts`, `packages/provider-muse/src/server/sdk.ts`, `apps/server/src/mcp/AcpMcpStdioBridge.ts`, MCP Apps host context in `apps/web/src/components/chat/McpAppFrame.tsx`, `apps/mobile/src/features/threads/McpAppWebView.tsx` and `packages/client-runtime/src/mcpApps/host.ts`.
- Objects created in users' accounts use `PRODUCT_NAME`: `packages/provider-cursor/src/server/auth.ts`, `adapter.ts`, `packages/provider-opencode/src/server/textGeneration.ts`, `v2/textGeneration.ts`, `apps/server/src/device/EasDeviceHost.ts`.
- Git identity and refs in users' repositories use `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL` and the `amicited` namespace: `apps/server/src/vcs/GitVcsDriver.ts`, `GitVcsDriverCore.ts`, `apps/server/src/git/GitManager.ts`, `apps/server/src/orchestration-v2/CheckpointService.ts`, `apps/server/src/pullRequest/PullRequestReviewGuideService.ts`, `packages/shared/src/git.ts`, `packages/source-control-bitbucket/src/server/BitbucketApi.ts`, `packages/source-control-github/src/server/githubStackRebase.ts`.
- `packages/shared/src/usageLimits.ts`: the ChatGPT workspace admin request names `PRODUCT_NAME`.
- `knip.jsonc`: `packages/amicited-identity` ignores its unused `vite-plus` devDependency.
- `scripts/release-smoke.ts`: lists `packages/amicited-identity/package.json`.
- `evals/mcp-tool-use/run.ts`, `trim-capture.ts` and their tests: the eval harness names tools `mcp__amicited-local__*` like the real harnesses, and still recognizes the upstream names in the committed captures.

## Backported from upstream

These lines are identical to upstream `main`, applied early because CI needed them. The
weekly merge carries the same text, so drop each entry once it arrives.

- `apps/server/src/vcs/GitVcsDriverCore.ts`, `apps/server/src/storageCleanup.ts`: `isNonRepositoryGitStderr` also accepts Git 2.56's "gitfile does not point to a valid repository" wording.
- `pnpm-workspace.yaml` and the matching `pnpm-lock.yaml` overrides entry: `unenv` is pinned to the exact `2.0.0-rc.24` that `@cloudflare/unenv-preset` peers on.

## Rebrand: web copy and brand mark

The web UI names the product through `@amicited/identity` (`PRODUCT_NAME`,
`PRODUCT_SHORT_NAME`, `CLI_NAME`, `SUPPORT_EMAIL`, `DOWNLOAD_URL`) instead of hard-coding
T3 Code. Each change below is a string swap or one import, so an upstream merge conflicts
on the changed line only.

- `apps/web/package.json`: depends on `@amicited/identity`; drops `canvas-confetti`, which only the star prompt used.
- About 60 `apps/web/src` components, settings panels and logic files: "T3 Code" in copy becomes `PRODUCT_NAME` (`PRODUCT_SHORT_NAME` for "Sent by", the assistant author heading and the default theme label).
- `apps/web/src/components/sidebar/SidebarChrome.tsx` and `onboarding/WelcomeWizard.tsx`: pair the AmICited mark (`T3Wordmark.tsx`, redrawn by the brand art change) with the product name instead of "Code".
- `apps/web/src/components/chat/useComposerSend.ts`: no longer calls the GitHub star prompt. `GitHubStarPrompt.tsx` and its test are deleted.
- `apps/web/src/components/settings/SettingsPanels.tsx` and `settingsSearch.ts`: the mobile app row (T3's store QR codes) is removed. `MobileAppSettingsRow.tsx` is deleted.
- `apps/web/src/components/settings/MultipleAccountsNote.tsx`: drops the T3 FAQ link.
- `apps/web/src/lib/bootError.ts`: bug reports go by email to support, reinstall points to the AmICited site, and the triage command uses the AmICited CLI name.
- `apps/desktop/src/electron/ElectronShell.ts`: `parseSafeExternalUrl` also accepts `mailto:`, so the boot screen's support email link opens the mail client.
- `apps/web/src/connection/clientMetadata.ts`: client labels name AmICited.
- `apps/web/public/manifest.webmanifest`, `apps/web/index.html`: PWA name and the head comment.
- `scripts/amicited/electron-screenshots.mjs`: selects the sidebar brand by its new label.

## Rebrand: server, desktop and package copy

- User-visible copy in `apps/server/src/**`, `apps/desktop/src/**` and `packages/*/src/**` (error messages, notifications, provider status, connection diagnosis, recovery page, Codex sign-in callback pages): string literals read `PRODUCT_NAME` (and `CLI_NAME` for command hints) from `@amicited/identity` instead of hard-coding T3 Code. Each touched package lists `@amicited/identity` in its `package.json`. Desktop screen-capture messages say "screen capture" instead of "SnapShot".
- `packages/amicited-identity/src/projectFile.ts`, `packages/contracts/src/t3ProjectFile.ts`: the project file is `amicited.json`, schema `https://amicited.com/schema/amicited.json`; `t3.json` is still read when it is missing.
- `apps/server/src/project/T3ProjectFileLoader.ts`, `apps/server/src/vcs/GitVcsDriverCore.ts`: read `amicited.json`, then `t3.json`.
- `apps/server/src/workspace/WorkspaceFileSystem.ts`: an optional (`allowMissing`) read of `amicited.json` falls back to `t3.json`, so clients load either file.
- `apps/web/src/components/ProjectScriptsControl.tsx`, `settings/ProjectActionsSettings.tsx`, `ProjectDefaultsSettings.tsx`, `SettingInheritance.tsx`, `settingsLayout.tsx`: project-file labels say `amicited.json`.
- `packages/shared/src/themePalettes.ts`: the `t3-chat` theme is labelled "Orchid" (id unchanged).
- `apps/web/src/components/settings/SnapShotSettings.tsx`, `SnapShotSetupDialog.tsx`, `settingsSearch.ts`: the settings page and nav say "Screen capture", matching the desktop messages and the GNOME extension name.
- `apps/server/src/policy/policyTemplates.ts` (allowed-clients help), `apps/server/src/preview/PreviewBrowserHost.ts` (AppArmor profile comment): the last "T3 Code" mentions left after the Link and CLI rebrands.

## Required account and workspaces

- `apps/web/src/routes/__root.tsx`: applies the account gate to the standalone welcome branches that bypass FirstRunGate.
- `apps/web/src/components/onboarding/FirstRunGate.tsx`: wraps the existing first-run decision in the marketing account gate; environment authentication and pairing remain outside it.
- `scripts/smoke-desktop-app.ts`: checks the real sign-in screen, then supplies a signed-in account fixture to open the seeded thread in developer mode.
- `apps/web/src/components/Sidebar.tsx`: accepts an optional allowed-project set, so marketer websites constrain thread visibility without changing developer mode.
- `packages/client-runtime/src/rpc/client.ts`: registers the account subscription alongside existing marketing subscriptions.
- Existing cloud RPC, authorization and command-permission extension points also carry the account methods and older-website adoption.

## Browser connections

- Existing cloud RPC contracts, authorization, instrumentation and subscription registration carry `amicited.connections.*`; `amicited/Connections.ts` adapts the isolated cloud-client engine to server services.
- `preview/ServerBrowser.ts`: exposes the shared `connections` profile, a visible tab for sign-in (the desktop app renders it in that profile's webview partition), and `connectionPage`, a hidden desktop page in the same partition for checks; `connectDesktop` takes a tab key so that page can reuse it. The stream test fixtures supply these methods.
- `packages/contracts/src/desktopBrowser.ts`, `preview/DesktopBrowserChannel.ts` (and the `ServerBrowser.test.ts` channel fixture): `openHidden`/`closeHidden` commands, sent by the scoped `hiddenTab`, ask the desktop for a page no window shows.
- `apps/desktop/src/preview/DesktopBrowserHost.ts`: forwards those commands on `hiddenTabs`; `apps/desktop/src/amicited/HiddenBrowserTabs.ts` opens each as a hidden auxiliary window in the profile's partition and attaches it to the host. `apps/desktop/src/main.ts` provides that layer beside the preview manager, and provides `amicited/ConnectionsUserAgent.ts` in place of `BrowserSession.layer`: it wraps upstream's sessions so the `connections` partition alone drops the `Electron/` token from its User-Agent (ChatGPT refuses signed-out chats with it), while other profiles keep the native one upstream needs for Turnstile.
- The connections RPC extension points (`ws.ts`, `RpcInstrumentation.ts`, `clientRpcPermissions.ts` and its permission test) carry `amicited.connections.useBrowser`, the advanced switch to the AmICited Connector, and `amicited.connections.verify`/`stopVerify`, the per-app checks on AI Visibility.
- `server.ts`: shares that connections service between runtime RPC and MCP. `amicited/CloudToolkit.ts` adds the connection status/request tool; its fixtures and advertised-tool budget account for it.
- `marketing.tsx`, the marketing settings route and `CommandPalette.tsx`: open Connections. `chat/MessagesTimeline.tsx`: mounts pending connection cards through the AmICited RPC adapter.

## LinkedIn publishing

- The existing cloud RPC, authorization, command permissions and subscription hooks carry `amicited.linkedin.*`. `server.ts` shares one local schedule between those handlers, the background tasks and the tools registered in `McpHttpServer.ts`. The MCP tool budget and the evaluation harness include the same tools.
- `packages/contracts/src/ipc.ts`, the desktop IPC registry and preload expose the member window commands. Each member has a distinct persistent Electron session. Keep those windows outside preview automation and the shared connections profile.
- The existing Connections page and chat card open the publishing panel. Chat requests member names and thumbnails through the protected subscription only while showing LinkedIn activity. Agent results carry internal account references and omit photos. The account gate closes windows when the workspace changes and processes pending session removals even when the panel is closed.

## Local visibility tracking

- Existing marketing RPC authorization, instrumentation, subscription and permission extension points carry `amicited.tracking.*`.
- `server.ts` shares the tracking service; the existing domain header and composer marketing mounts display its results.
- `server.ts` provides the connections service with `amicited/browser/BrowserSessions.ts`, which uses the `connections` profile (in the desktop app when there is one) and the user's own browser through the AmICited Connector only when they choose it. See `docs/internals/amicited-visibility-engines.md`.
- `scripts/release-smoke.ts`, `pnpm-lock.yaml` and `knip.jsonc`: register `packages/amicited-visibility` and `apps/amicited-connector`.
- `vite.config.ts`: lists `packages/amicited-visibility` in `TEST_CONFIG_PACKAGES`, so its own config gives page-script tests a jsdom environment.

## Website workflow

- `apps/web/src/components/ChatView.tsx` mounts the marketer review and its existing preview and diff controls. `apps/web/src/components/chat/ChatComposer.tsx` sends editable brief text through the normal composer and displays website activity.

## Onboarding first check

- `components/chat/MessagesTimeline.tsx` mounts the persisted tracking activity card in marketer chats; provider turns remain on the normal thread path.
- `routeTree.gen.ts` registers the AmICited prompts and results route.
- Existing marketing setup, domain, command palette and account RPC extension points assemble the account-first onboarding journey and its tracking offer marker.
- `apps/web/src/amicited/SetupWebsitePicker.tsx` groups workspace catalogs and supplies the shared domain editor's cross-workspace notice. The existing cloud RPC, authorization, and instrumentation extension points also carry the picked website's prompt lookup.

## Scheduled agents

- `scheduledTasks/ScheduledTaskService.ts` calls an optional run observer at attempt start,
  dispatch and missed-time rescheduling. The list subscription can coalesce updates and
  omits trigger and chat identity. The observer lets AmICited commit its journal with the
  scheduler state using the same SQLite transaction. It defaults to a no-op.
- Audit setup commits its scheduler row and internal-task marker together so the roster
  cannot surface a new audit as a marketer agent.
- The server's runtime wiring provides the observer and the AmICited Agents service to RPC
  and MCP. `mcp/McpHttpServer.ts` registers `amicited_agent_draft`.
- Existing RPC contracts, authorization, instrumentation, subscription and client command
  permission extension points carry `amicited.agents.*`.
- `routeTree.gen.ts` registers the agent roster and detail routes.
  `components/chat/MessagesTimeline.tsx` mounts the persisted agent draft card in marketer chats.

## Status mark and visibility summary

`SignalMark` (`@amicited/ui-marketing`) and the per-engine counts (`@amicited/cloud-client/visibility`) are package-owned. Marketer mode only; developer mode keeps the upstream icons and heading.

- `apps/web/src/components/sidebar/SidebarThreadRow.tsx`: the marketer status sits beside the title and shows the mark for working and approval statuses. The label gives way to the row buttons on hover; the icon stays.
- `apps/web/src/components/chat/TimelineWorkGroupRows.tsx`: the quiet thinking row reads Working beside the mark.
- `apps/web/src/components/chat/TimelinePendingApprovalRow.tsx`: the mark replaces the shield beside Needs your OK.

## Desktop workers

- `packages/amicited-cloud/src/workers.ts` defines worker settings, live status, earnings and commands. The package export and `src/rpc.ts` register the protocol. `packages/client-runtime/src/rpc/client.ts` subscribes to status updates.
- `packages/contracts/src/clientRpcPermissions.ts`, `apps/server/src/auth/RpcAuthorization.ts` and `apps/server/src/observability/RpcInstrumentation.ts` register worker permissions and instrumentation.
- `apps/server/src/preview/ServerBrowser.ts` and `ServerBrowserContexts.ts` provide disposable, sandboxed browser contexts to `apps/server/src/amicited/workers/`. The Google Ad Library renderer opts into JavaScript through the worker context. Worker contexts block service workers and downloads and use independent browsing data. The Google worker applies its public request policy before loading provider resources.
- `apps/desktop/src/amicited/HiddenBrowserTabs.ts` gives personal Meta searches a persistent Electron profile per account, workspace and worker slot. `apps/server/src/amicited/workers/WorkerRuntime.ts` supplies the local account and workspace scope. The profile is separate from regular tabs and community tasks. Unscoped Meta tabs use disposable sessions. The isolated main frame can send one bodyless, same-origin request during initial navigation. Once the public search commits with HTTP 200, the page has ten seconds to make up to seven same-frame, same-origin requests of at most 16 KiB each to render and paginate results. The worker reads visible cards and matches the advertiser or a verified landing domain.
- `apps/desktop/src/preview/DesktopBrowserHost.ts` restricts extraction to the worker’s own successful public search. Show Worker Browser in Background workers makes the successful personal search visible in a read-only window. Closing the task closes its tab.
- `apps/server/src/amicited/workers/MetaBrowser.ts` opens the search once. After an HTML 403, it waits up to five seconds for up to two same-URL page reloads initiated by the site. Only a matching HTTP 200 HTML document can supply ads. A persistent 403 reports access denied and leaves the public library link available.
- `apps/server/src/amicited/workers/PartnerScan.ts` uses DNS-pinned, single-page public requests for opt-in personal and community partner link scans. Community scans require both Community tasks and Partner link scans, a public HTTPS page without a query string, and no cached validators. Cloud authorizes each assigned URL. Eligible paid pages earn 0.001 credits. Independent checks are unpaid. Checking another workspace’s public page requires community consent. The server validates personal partner scans at submission and saves them privately in the originating workspace. New personal results need no independent verification and earn no credits. The worker applies the device's network limits and parses the returned HTML without loading page resources.
- `apps/web/src/marketing.tsx`, `components/sidebar/SidebarChrome.tsx` and `components/AppSidebarLayout.tsx` mount the worker controls. `amicited/MarketerSettings.tsx` and `components/settings/SettingsPanels.tsx` expose participation and resource limits. `components/usage/UsagePage.tsx` shows worker credits alongside agent spending.
- `apps/server/src/server.ts` and `apps/server/src/ws.ts` connect the scheduler to the local authenticated session. `packages/amicited-cloud/src/account.ts` identifies the signed-in account and selected workspace for local state isolation.

## Desktop Ad Library

- `apps/web/src/marketing.tsx` mounts Ad Library in the Marketer sidebar, and `components/sidebar/SidebarChrome.tsx` mounts it above Worker controls in the native Developer footer. Both entries share the row and `/ad-library` route registered by `routeTree.gen.ts`. Both sidebars and the route require a signed-in AmICited account with an active workspace. The route reuses the account gate when the workspace is missing or expired.
- `packages/amicited-cloud/src/rpc.ts` registers Ad Library search and polling, `apps/server/src/auth/RpcAuthorization.ts` applies orchestration operate and read scopes, and `apps/server/src/observability/RpcInstrumentation.ts` classifies both methods as AmICited.
- `apps/server/src/ws.ts` passes the server's signed-in account to `amicited/AdLibrary.ts`. That client uses the authenticated desktop worker search and status endpoints and pins requests to the current account and workspace.
- Live discovery returns up to 100 verified ads per source. The Meta worker reads additional rendered cards by scrolling for up to seven seconds, within the worker’s overall request, transfer and time limits. Desktop result pagination uses the ads already received.
- Meta Page monitoring uses a personal version 4 assignment with an exact Page ID and country. The desktop reads active public ads in bounded batches, excludes IDs already collected by the workspace and reports how the batch stopped. A batch that reaches its cap, loses access or lacks proof of exhaustion cannot establish complete coverage.

## Sidebar with many domains

The rules live in `apps/web/src/amicited/domainShelf.ts` and the marketer rows in
`apps/web/src/amicited/SidebarDomains.tsx`. A domain is never dropped from the
sidebar: one that is not listed is counted in "More domains", found by Search and
offered by the filter. Search matches every domain, even while a filter is on.

- `apps/web/src/components/Sidebar.tsx`: `useSidebarLookups` swaps project groups for the allowed domains once, so the upstream filter, search and menus all work on domains. Mounts the needs-you line, "More domains", domain results and nested chats. Optional `renderProjectIcon` and `projectSearchTerms` supply the site's favicon and brand.
- `apps/web/src/components/sidebar/SidebarProjectFolderHeader.tsx`: optional `approvalThreadIds`, `startsThread` and `emphasizeName`.
- `apps/web/src/components/Sidebar.logic.ts`: the folder dot accepts cloud approvals, and search accepts a project title.

Ported by hand from upstream, to be replaced by upstream's version at the next
merge: the named filter chip (#63694), adding an opened chat's project to the
filter (#64816), six threads per folder (#43598), the folder pin icon (#55602) and
folders without the Working shelf. Upstream's virtualized filter menu (#51877)
waits for that merge.
