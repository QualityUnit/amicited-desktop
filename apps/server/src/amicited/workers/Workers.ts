// @effect-diagnostics nodeBuiltinImport:off - A stable digest partitions saved data by signed-in account.
import {
  WorkerFailure,
  type WorkerSettings,
  type WorkerSnapshot,
} from "@amicited/cloud-client/workers";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeCrypto from "node:crypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";

import { HostPowerMonitor } from "../../background/HostPowerMonitor.ts";
import { ServerConfig } from "../../config.ts";
import { ServerBrowser } from "../../preview/ServerBrowser.ts";
import { PreviewBrowser, PreviewBrowserInstallingError } from "../../preview/PreviewBrowser.ts";
import { AmicitedCloud, flowhuntOverride } from "../Cloud.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import { readWorkerHost } from "./WorkerHost.ts";
import {
  decodeWorkerState,
  initialWorkerState,
  WorkerRuntime,
  type WorkerState,
} from "./WorkerRuntime.ts";
import { workerTransport } from "./WorkerTransport.ts";

const unsupported = new WorkerFailure({
  message: "Background workers are available in the desktop app.",
});
const unavailableRuntime = new WorkerRuntime({
  supported: false,
  state: initialWorkerState(""),
  write: () => Promise.resolve(),
  publish: () => undefined,
  host: () => Promise.reject(unsupported),
  workspace: () => Promise.resolve(undefined),
  token: () => Promise.resolve(undefined),
  transport: () => Promise.reject(unsupported),
  browser: { execute: () => Promise.reject(unsupported) },
  now: Date.now,
  timezone: () => "UTC",
  jitter: () => 0,
});

export class Workers extends Context.Reference<{
  readonly changes: Stream.Stream<WorkerSnapshot>;
  readonly installBrowser: Effect.Effect<WorkerSnapshot, WorkerFailure>;
  readonly update: (settings: WorkerSettings) => Effect.Effect<WorkerSnapshot, WorkerFailure>;
  readonly run: (running: boolean) => Effect.Effect<WorkerSnapshot, WorkerFailure>;
  readonly frame: (
    slot: number,
    assignmentId: string,
  ) => Effect.Effect<{ assignmentId: string; dataUrl: string | null }, WorkerFailure>;
  readonly review: (assignmentId: string) => Effect.Effect<WorkerSnapshot, WorkerFailure>;
}>("t3/amicited/Workers", {
  defaultValue: () => ({
    changes: Stream.succeed(unavailableRuntime.snapshot()),
    installBrowser: Effect.fail(unsupported),
    update: () => Effect.fail(unsupported),
    run: () => Effect.fail(unsupported),
    frame: () => Effect.fail(unsupported),
    review: () => Effect.fail(unsupported),
  }),
}) {}

export const layer = Layer.effect(
  Workers,
  Effect.gen(function* () {
    const config = yield* ServerConfig;
    if (config.mode !== "desktop") return yield* Workers;
    const cloud = yield* AmicitedCloud;
    const fs = yield* FileSystem.FileSystem;
    const power = yield* HostPowerMonitor;
    const platform = yield* HostProcess.Platform;
    const browser = yield* ServerBrowser;
    const previewBrowser = yield* PreviewBrowser;
    const openContext = browser.workerContext;
    if (!openContext) return yield* Workers;
    const flowhunt = (yield* flowhuntOverride()) || "https://api.flowhunt.io";
    const path = `${config.stateDir}/amicited-workers.json`;
    const run = Effect.runPromiseWith(yield* Effect.context<never>());
    const writeState = (state: WorkerState) =>
      fs
        .writeFileString(`${path}.tmp`, JSON.stringify(state), { mode: 0o600 })
        .pipe(Effect.andThen(fs.rename(`${path}.tmp`, path)));
    const freshState = (firstSetup = false) => ({
      state: initialWorkerState(NodeCrypto.randomUUID(), firstSetup),
      migrated: false,
    });
    const { state, migrated } = yield* fs.readFileString(path).pipe(
      Effect.map((content) => {
        try {
          return decodeWorkerState(JSON.parse(content));
        } catch {
          return freshState();
        }
      }),
      Effect.catch((error) => Effect.succeed(freshState(error.reason._tag === "NotFound"))),
    );
    if (migrated) yield* writeState(state).pipe(Effect.ignore);
    const ref = yield* SubscriptionRef.make(unavailableRuntime.snapshot());
    const runtime = new WorkerRuntime({
      supported: true,
      serverOrigin: URL.parse(flowhunt)?.origin ?? "",
      state,
      write: (value) => run(writeState(value)),
      publish: (snapshot) => {
        void run(SubscriptionRef.set(ref, snapshot));
      },
      host: async () => readWorkerHost(await run(power.snapshot), platform),
      workspace: async () => {
        const account = await cloud.account?.workerWorkspace().catch(() => undefined);
        if (!account?.email) return undefined;
        const owner = NodeCrypto.createHash("sha256")
          .update(account.email.trim().toLowerCase())
          .digest("hex");
        return { id: account.id, owner };
      },
      token: async (workspace) =>
        cloud.account
          ?.client(workspace)
          .accountAccessToken()
          .catch(() => undefined),
      transport: workerTransport(`${flowhunt}/v2/amicited/desktop-workers`),
      browser: workerBrowser(openContext, browser.workerMetaPage),
      browserReady: () => run(Effect.map(previewBrowser.installed, Option.isSome)),
      now: Date.now,
      timezone: () => Intl.DateTimeFormat().resolvedOptions().timeZone,
      jitter: Math.random,
    });
    const unsubscribe = cloud.account?.subscribe(() => {
      void runtime.refreshAccount().catch(() => undefined);
    });
    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        unsubscribe?.();
        await runtime.dispose();
      }),
    );
    yield* SubscriptionRef.set(ref, runtime.snapshot());
    yield* Effect.promise(() => runtime.sampleHost()).pipe(
      Effect.repeat(Schedule.spaced("1 second")),
      Effect.forkScoped,
    );
    yield* Effect.promise(() => runtime.tick()).pipe(
      Effect.repeat(Schedule.spaced("1 second")),
      Effect.forkScoped,
    );

    const request = <A>(message: string, operation: () => Promise<A>) =>
      Effect.tryPromise({
        try: operation,
        catch: () => new WorkerFailure({ message }),
      });
    return Workers.of({
      changes: SubscriptionRef.changes(ref),
      installBrowser: previewBrowser.executable.pipe(
        Effect.retry({ while: Schema.is(PreviewBrowserInstallingError) }),
        Effect.mapError(
          () => new WorkerFailure({ message: "Could not set up the internal browser." }),
        ),
        Effect.andThen(
          Effect.promise(async () => {
            await runtime.refreshBrowser();
            return runtime.snapshot();
          }),
        ),
      ),

      update: Effect.fn("Workers.update")((settings) =>
        request("Could not save worker settings.", () => runtime.update(settings)),
      ),
      run: Effect.fn("Workers.run")((running) =>
        request("Could not change worker activity. Check participation settings.", () =>
          runtime.run(running),
        ),
      ),
      frame: Effect.fn("Workers.frame")((slot, assignmentId) =>
        request("The worker preview is unavailable.", () => runtime.frame(slot, assignmentId)),
      ),
      review: Effect.fn("Workers.review")((assignmentId) =>
        request("Could not request review. Connect to a permitted network and try again.", () =>
          runtime.review(assignmentId),
        ),
      ),
    });
  }),
);
