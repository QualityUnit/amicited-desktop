import { assert, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { TrackingFailure } from "@amicited/cloud-client/tracking";
import { layer } from "./BackgroundTasks.ts";
import { Tracking } from "./Tracking.ts";
import { Publishing } from "./linkedin/Publishing.ts";
import { Workers } from "./workers/Workers.ts";

it.effect("continues monitoring after a failed tick while an assignment is still running", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const checked = yield* Deferred.make<void>();
    let checks = 0;
    let assignments = 0;
    const services = Layer.mergeAll(
      Layer.mock(Publishing)({ tick: Effect.void, reconcile: Effect.void }),
      Layer.mock(Tracking)({
        tick: Effect.suspend(() => {
          checks++;
          return checks === 1
            ? Effect.fail(new TrackingFailure({ message: "offline" }))
            : Deferred.succeed(checked, undefined).pipe(Effect.asVoid);
        }),
      }),
      Layer.succeed(Workers, {
        ...(yield* Workers),
        background: {
          sampleHost: Effect.void,
          tick: Effect.gen(function* () {
            assignments++;
            yield* Deferred.succeed(started, undefined);
            return yield* Effect.never;
          }),
        },
      }),
    );
    yield* Effect.gen(function* () {
      yield* Deferred.await(started);
      yield* TestClock.adjust("1 minute");
      yield* Deferred.await(checked);
    }).pipe(Effect.provide(layer.pipe(Layer.provide(services))));
    yield* TestClock.adjust("1 minute");
    assert.equal(checks, 2);
    assert.equal(assignments, 1);
  }),
);
