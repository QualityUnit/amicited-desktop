// Product usage goes to FlowHunt's GA4 product usage property through FlowHunt's backend, one
// request per occurrence; the mapping and sender live in `amicited/ProductUsage.ts`.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";

import * as ProductUsage from "../amicited/ProductUsage.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { TelemetryOwner } from "./Identify.ts";

const MAX_CONCURRENT_SENDS = 4;

const TelemetryEnvConfig = Config.all({
  enabled: Config.Boolean("T3CODE_TELEMETRY_ENABLED").pipe(Config.withDefault(true)),
});

export class AnalyticsService extends Context.Service<
  AnalyticsService,
  {
    readonly record: (
      event: string,
      properties?: Readonly<Record<string, unknown>>,
    ) => Effect.Effect<void>;

    readonly flush: Effect.Effect<void>;

    /** Kept for upstream call sites. GA4 counts workspaces, so owners are not sent. */
    readonly recordOwners: (
      owners: ReadonlyArray<TelemetryOwner>,
      observedBy: "server" | "client",
    ) => Effect.Effect<void>;
  }
>()("t3/telemetry/AnalyticsService") {}

/** @public */
export const make = Effect.gen(function* () {
  const telemetryConfig = yield* TelemetryEnvConfig;
  const hostEnvironment = yield* HostProcess.Environment;
  const awaitingShellConsent = hostEnvironment.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING === "1";
  // A managed policy can switch analytics off over the environment, never on.
  const policyAllows =
    ManagedPolicy.deniedBy(yield* ManagedPolicy.ManagedPolicy, "telemetry") === undefined;
  const serverSettings = yield* ServerSettings.ServerSettingsService;
  // An unreadable settings file sends nothing rather than ignoring a saved opt-out.
  const settingAllows = serverSettings.getSettings.pipe(
    Effect.map((settings) => settings.usageAnalyticsEnabled),
    Effect.orElseSucceed(() => false),
  );
  // A cached PATH does not establish consent from the current login shell.
  const environmentAllows = Effect.suspend(() => {
    if (!telemetryConfig.enabled || !policyAllows) return Effect.succeed(false);
    if (!awaitingShellConsent) return Effect.succeed(true);
    if (hostEnvironment.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING === "1")
      return Effect.succeed(false);
    const preference = hostEnvironment.T3CODE_TELEMETRY_ENABLED;
    return Config.Boolean("T3CODE_TELEMETRY_ENABLED").pipe(
      Config.withDefault(true),
      Effect.provideService(
        ConfigProvider.ConfigProvider,
        ConfigProvider.fromEnv({
          env: preference === undefined ? {} : { T3CODE_TELEMETRY_ENABLED: preference },
        }),
      ),
      Effect.orElseSucceed(() => false),
    );
  });
  const telemetryEnabled = Effect.flatMap(environmentAllows, (allowed) =>
    allowed ? settingAllows : Effect.succeed(false),
  );
  const account = yield* ProductUsage.ProductUsageAccount;
  const sendContext = yield* Effect.context<
    ProductUsage.ProductUsageAccount | HttpClient.HttpClient
  >();
  const crypto = yield* SecureRandom.SecureRandom;
  const scope = yield* Effect.scope;
  // Bounds open requests when agents call tools in tight loops; each occurrence still gets its own.
  const sending = yield* Semaphore.make(MAX_CONCURRENT_SENDS);

  const record: AnalyticsService["Service"]["record"] = Effect.fn("AnalyticsService.record")(
    function* (event, properties) {
      const features = ProductUsage.usageFeatures(event, properties);
      if (features.length === 0 || !(yield* telemetryEnabled)) return;
      const workspaceId = yield* account.workspace;
      if (workspaceId === undefined) return;
      const occurredAt = DateTime.formatIso(yield* DateTime.now);
      for (const feature of features) {
        const usage = ProductUsage.usageEvent(feature, {
          eventId: yield* crypto.uuidV4(),
          workspaceId,
          occurredAt,
        });
        if (usage === undefined) continue;
        yield* ProductUsage.sendEvent(usage, telemetryEnabled).pipe(
          sending.withPermit,
          Effect.provide(sendContext),
          Effect.forkIn(scope),
        );
      }
    },
    Effect.ignoreCause({ log: true }),
  );

  return AnalyticsService.of({
    record,
    // Occurrences are sent as they happen; there is nothing to flush.
    flush: Effect.void,
    recordOwners: Effect.fn("AnalyticsService.recordOwners")(() => Effect.void),
  });
});

export const layer = Layer.effect(AnalyticsService, make);
