// Product usage goes to FlowHunt's GA4 product usage property through FlowHunt's backend; the
// mapping, daily counters and sender live in `amicited/ProductUsage.ts`.
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Config from "effect/Config";
import * as ConfigProvider from "effect/ConfigProvider";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Semaphore from "effect/Semaphore";
import * as HttpClient from "effect/http/HttpClient";

import * as ProductUsage from "../amicited/ProductUsage.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ServerSettings from "../serverSettings.ts";
import type { TelemetryOwner } from "./Identify.ts";

// Counts wait at most this long before FlowHunt sees them, which keeps workspace_active same-day.
const FLUSH_INTERVAL = "15 minutes";
// Lets the account finish loading before the first send of a launch.
const FIRST_FLUSH_DELAY = "30 seconds";
// Quit and restart wait for this flush; anything it cannot send stays queued for the next launch.
const SHUTDOWN_FLUSH_TIMEOUT = "2 seconds";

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
  const consentPending = Effect.sync(
    () => awaitingShellConsent && hostEnvironment.T3CODE_DESKTOP_SHELL_DISCOVERY_PENDING === "1",
  );
  const account = yield* ProductUsage.ProductUsageAccount;
  const sendContext = yield* Effect.context<
    ProductUsage.ProductUsageAccount | HttpClient.HttpClient
  >();
  const crypto = yield* SecureRandom.SecureRandom;
  const newId = crypto.uuidV7().pipe(Effect.orDie);
  const store = yield* ProductUsage.makeStore();
  const flushLock = yield* Semaphore.make(1);

  const record: AnalyticsService["Service"]["record"] = Effect.fn("AnalyticsService.record")(
    function* (event, properties) {
      const counts = ProductUsage.usageCounts(event, properties);
      if (counts.length === 0 || !(yield* telemetryEnabled)) return;
      const workspaceId = yield* account.workspace;
      if (workspaceId === undefined) return;
      yield* store.add(workspaceId, counts);
    },
    Effect.ignoreCause({ log: true }),
  );

  // Turning usage data off drops what is queued; a launch still waiting for shell consent keeps it.
  const flush: AnalyticsService["Service"]["flush"] = Effect.gen(function* () {
    if (yield* telemetryEnabled) {
      yield* ProductUsage.flushReports(store, newId).pipe(Effect.provide(sendContext));
    } else if (!(yield* consentPending)) {
      yield* store.clear;
    }
  }).pipe(Effect.ignoreCause({ log: true }), flushLock.withPermit);

  yield* Effect.sleep(FIRST_FLUSH_DELAY).pipe(
    Effect.andThen(
      Effect.forever(flush.pipe(Effect.andThen(Effect.sleep(FLUSH_INTERVAL))), {
        disableYield: true,
      }),
    ),
    Effect.forkScoped,
  );

  yield* Effect.addFinalizer(() =>
    flush.pipe(Effect.timeout(SHUTDOWN_FLUSH_TIMEOUT), Effect.ignore),
  );

  return AnalyticsService.of({
    record,
    flush,
    recordOwners: Effect.fn("AnalyticsService.recordOwners")(() => Effect.void),
  });
});

export const layer = Layer.effect(AnalyticsService, make);
