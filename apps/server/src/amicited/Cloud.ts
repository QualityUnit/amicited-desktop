import {
  AccountConnections,
  accountSignInEnabled,
  createAccountDomain,
  readAccountDomains,
  readAccountUserinfo,
  readAccountWorkspacePlan,
  readAccountWorkspaces,
} from "@amicited/cloud-client/account";
import { keyringSecrets } from "@amicited/cloud-client/keyring";
import { AccountWorkspace } from "@amicited/cloud-client/rpc";
import * as NodeModule from "node:module";
import type * as Keyring from "@napi-rs/keyring";
import { ProjectLifecycle } from "../project/ProjectService.ts";
import * as Schema from "effect/Schema";
import { DomainRecord, LocalProjectRecord } from "@amicited/cloud-client/rpc";
import { DomainConnections } from "@amicited/cloud-client/domains";
import { LocalProjects } from "@amicited/cloud-client/projects";
import * as FileSystem from "effect/FileSystem";
import { CloudClient } from "@amicited/cloud-client";
import * as Config from "effect/Config";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type { ReleaseChannel } from "@t3tools/shared/releaseResource";

import { ServerSettingsService } from "../serverSettings.ts";
import * as ServerConfig from "../config.ts";
import * as ExternalLauncher from "../process/externalLauncher.ts";
import { domainFaviconDirectory } from "./DomainFavicons.ts";
import { AmicitedIssues } from "./Issues.ts";

// The keyring addon is external to the CLI bundle; a single executable can load it only with require.
const requireKeyring = NodeModule.createRequire(import.meta.url);

const decodeSetup = Schema.decodeUnknownSync(
  Schema.Struct({
    finished: Schema.Boolean,
    trackingOffered: Schema.optionalKey(Schema.Boolean),
    automaticCloudAudit: Schema.optionalKey(Schema.Boolean),
    lastDomain: Schema.optionalKey(Schema.String),
  }),
);
const decodeAccount = Schema.decodeUnknownSync(
  Schema.Struct({
    workspaces: Schema.Array(AccountWorkspace),
    currentWorkspaceId: Schema.optionalKey(Schema.String),
  }),
);
const decodeDomains = Schema.decodeUnknownSync(Schema.Array(DomainRecord));
const decodeProjects = Schema.decodeUnknownSync(Schema.Array(LocalProjectRecord));

// Release builds ignore these: whoever can set the app's environment would receive its tokens.
export const devOverride = (
  name: string,
  channel: ReleaseChannel = ServerConfig.telemetryChannel,
) => (channel === "dev" ? Config.String(name).pipe(Config.withDefault("")) : Config.succeed(""));

/** Another FlowHunt, such as a local one, for development; empty in release builds. */
export const flowhuntOverride = (channel: ReleaseChannel = ServerConfig.telemetryChannel) =>
  devOverride("AMICITED_FLOWHUNT_URL", channel).pipe(
    Config.map((value) => value.trim().replace(/\/+$/, "")),
  );

export class AmicitedCloud extends Context.Service<AmicitedCloud, CloudClient>()(
  "t3/amicited/Cloud/AmicitedCloud",
) {}
export const layer = Layer.effect(
  AmicitedCloud,
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const launcher = yield* ExternalLauncher.ExternalLauncher;
    const config = yield* ServerConfig.ServerConfig;
    const account = config.stateDir;
    const settings = yield* Effect.serviceOption(ServerSettingsService);
    const context = yield* Effect.context<never>();
    const getConfirmations = () =>
      Option.isSome(settings)
        ? Effect.runPromiseWith(context)(
            settings.value.getSettings.pipe(
              Effect.map((value) => value.amicitedConfirmations),
              Effect.orElseSucceed(() => ({})),
            ),
          )
        : Promise.resolve({});
    const entry = async (reference = account) => {
      const { AsyncEntry } = requireKeyring("@napi-rs/keyring") as typeof Keyring;
      return new AsyncEntry("AmICited Desktop Cloud", reference);
    };
    const missing = (error: unknown) =>
      /NoEntry|no (matching )?entry|not found/i.test(String(error));
    const capture = yield* devOverride("T3CODE_DEV_REPLAY_CAPTURE");
    const endpoint = yield* devOverride("T3CODE_DEV_AMICITED_ENDPOINT");
    const oauthLog = yield* Config.String("AMICITED_OAUTH_CAPTURE_URL").pipe(
      Config.withDefault(""),
    );
    const flowhunt = yield* flowhuntOverride();
    const accountSignIn = accountSignInEnabled(
      Option.getOrUndefined(yield* Config.String("AMICITED_ACCOUNT_SIGNIN").pipe(Config.option)),
    );
    const fixtureEndpoint =
      capture === "1" && /^http:\/\/127\.0\.0\.1:\d+\/mcp$/.test(endpoint)
        ? endpoint
        : flowhunt
          ? `${flowhunt}/mcp/amicited`
          : undefined;
    const restUrl = flowhunt || "https://api.flowhunt.io";
    const keyring = keyringSecrets({
      get: async (reference) => {
        try {
          return (await (await entry(reference)).getPassword()) ?? undefined;
        } catch (error) {
          if (missing(error)) return undefined;
          throw error;
        }
      },
      set: async (reference, value) => (await entry(reference)).setPassword(value),
      delete: async (reference) => {
        try {
          await (await entry(reference)).deleteCredential();
        } catch (error) {
          if (!missing(error)) throw error;
        }
      },
    });
    const secretsFor = (reference = account) => keyring(reference);
    const openExternal = async (url: string) => {
      await Effect.runPromiseWith(context)(
        launcher.launchBrowser(url).pipe(Effect.withTracerEnabled(false)),
      );
      if (capture === "1" && oauthLog) {
        const redacted = new URL(url);
        redacted.searchParams.set("state", "REDACTED");
        await Effect.runPromiseWith(context)(fs.writeFileString(oauthLog, redacted.href));
      }
    };
    const cloud = new CloudClient({
      ...(fixtureEndpoint ? { endpoint: fixtureEndpoint } : {}),
      secrets: secretsFor(),
      getConfirmations,
      openExternal,
    });
    cloud.linkedInVault = (id) => keyring(`${account}:linkedin:${id}`, { cache: false });
    const run = Effect.runPromiseWith(context);
    const setupPath = () =>
      `${config.stateDir}/amicited-setup-${encodeURIComponent(cloud.account?.currentId() ?? "signed-out")}.json`;
    const readSetupAt = async (path: string) => {
      try {
        return decodeSetup(JSON.parse(await run(fs.readFileString(path))));
      } catch {
        return { finished: false };
      }
    };
    let setupWrites = Promise.resolve();
    cloud.setup = {
      read: () => readSetupAt(setupPath()),
      write: (state) => {
        const path = setupPath();
        const next = setupWrites.then(async () => {
          const previous = await readSetupAt(path);
          await run(fs.writeFileString(`${path}.tmp`, JSON.stringify({ ...previous, ...state })));
          await run(fs.rename(`${path}.tmp`, path));
        });
        setupWrites = next.catch(() => {});
        return next;
      },
    };
    const metadataPath = `${config.stateDir}/amicited-domains.json`;
    const readDomains = async () => {
      if (!(await run(fs.exists(metadataPath)))) return [];
      return [...decodeDomains(JSON.parse(await run(fs.readFileString(metadataPath))))];
    };
    const projectsPath = `${config.stateDir}/amicited-projects.json`;
    const readProjects = async () => {
      if (!(await run(fs.exists(projectsPath)))) return [];
      return [...decodeProjects(JSON.parse(await run(fs.readFileString(projectsPath))))];
    };
    const accountPath = `${config.stateDir}/amicited-account.json`;
    cloud.account = new AccountConnections({
      read: async () => {
        try {
          return decodeAccount(JSON.parse(await run(fs.readFileString(accountPath))));
        } catch {
          return { workspaces: [] };
        }
      },
      write: async (value) => {
        await run(fs.writeFileString(`${accountPath}.tmp`, JSON.stringify(value)));
        await run(fs.rename(`${accountPath}.tmp`, accountPath));
      },
      secrets: (id) => secretsFor(`${account}:workspace:${id}`),
      client: (secrets, open, rejected, target) => {
        const client = new CloudClient({
          secrets,
          getConfirmations,
          openExternal: open,
          onSessionRejected: rejected,
          onChange: () => cloud.account?.changed(),
          ...(fixtureEndpoint ? { endpoint: fixtureEndpoint } : {}),
          ...target,
        });
        client.subscribeApprovals(() => cloud.notifyApprovals());
        return client;
      },
      openExternal,
      linkedWorkspaceIds: async () => {
        const [domains, projects] = await Promise.all([readDomains(), readProjects()]);
        return new Set(
          [...domains, ...projects].map((row) => row.workspaceId).filter((id) => id !== undefined),
        );
      },
      domains: () => cloud.domains,
      userinfo: (token) =>
        readAccountUserinfo(
          token,
          fixtureEndpoint ? new URL("/v2/auth/oauth/userinfo", fixtureEndpoint).href : undefined,
        ),
      ...(accountSignIn
        ? {
            accountSignIn: {
              mcpUrl: `${restUrl}/mcp/amicited`,
              workspaces: (token: string, filter?: Parameters<typeof readAccountWorkspaces>[2]) =>
                readAccountWorkspaces(token, restUrl, filter),
              createDomain: (
                token: string,
                workspaceId: string,
                hostname: string,
                brand: string,
                visibilityOnly: boolean,
              ) =>
                createAccountDomain(token, restUrl, workspaceId, hostname, brand, visibilityOnly),
              listDomains: (token: string, workspaceId: string) =>
                readAccountDomains(token, restUrl, workspaceId),
              workspacePlan: (token: string, workspaceId: string) =>
                readAccountWorkspacePlan(token, restUrl, workspaceId),
            },
          }
        : {}),
    });
    // A locked keyring must not stop the server; the account screen reports it instead.
    yield* Effect.promise(() => cloud.account!.status().catch(() => undefined));
    cloud.domains = new DomainConnections({
      read: readDomains,
      write: async (rows) => {
        const temporary = `${metadataPath}.tmp`;
        await run(fs.writeFileString(temporary, JSON.stringify(rows)));
        await run(fs.rename(temporary, metadataPath));
      },
      secrets: (id) => secretsFor(`${account}:domain:${id}`),
      legacy: secretsFor(),
      migration: {
        complete: () => run(fs.exists(`${metadataPath}.migrated`)),
        finish: () => run(fs.writeFileString(`${metadataPath}.migrated`, "1")),
      },
      client: (secrets) =>
        new CloudClient({
          secrets,
          getConfirmations,
          ...(fixtureEndpoint ? { endpoint: fixtureEndpoint } : {}),
          openExternal,
        }),
      changed: () => {
        cloud.notifyApprovals();
        cloud.account?.changed();
      },
      account: cloud.account,
    });
    cloud.projects = new LocalProjects({
      read: readProjects,
      write: async (rows) => {
        await run(fs.writeFileString(`${projectsPath}.tmp`, JSON.stringify(rows)));
        await run(fs.rename(`${projectsPath}.tmp`, projectsPath));
      },
      ...(cloud.account
        ? {
            workspaces: () => ({
              current: cloud.account!.currentId(),
              ids: cloud.account!.workspaceIds(),
            }),
          }
        : {}),
    });
    yield* Effect.addFinalizer(() => Effect.promise(() => cloud.close()));
    return cloud;
  }),
);

export const projectLifecycleLayer = Layer.effect(
  ProjectLifecycle,
  Effect.gen(function* () {
    const cloud = yield* AmicitedCloud;
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const { stateDir } = yield* ServerConfig.ServerConfig;
    return {
      onProjectDeleted: Effect.fn("AmicitedCloud.onProjectDeleted")(function* (
        projectId: import("@t3tools/contracts").ProjectId,
      ) {
        if (cloud.domains) yield* Effect.promise(() => cloud.domains!.forget(projectId));
        if (cloud.projects) yield* Effect.promise(() => cloud.projects!.forget(projectId));
        // Resolved per call: the issues layer needs ProjectService, which reads this lifecycle.
        const issues = yield* Effect.serviceOption(AmicitedIssues);
        if (Option.isSome(issues))
          yield* issues.value.forgetProject(projectId).pipe(Effect.ignoreCause({ log: true }));
        yield* fs
          .remove(domainFaviconDirectory(path, stateDir, projectId), { recursive: true })
          .pipe(Effect.ignore);
      }),
    };
  }),
);
