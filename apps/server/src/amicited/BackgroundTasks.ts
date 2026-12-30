import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schedule from "effect/Schedule";

import { Tracking } from "./Tracking.ts";
import { Publishing } from "./linkedin/Publishing.ts";
import { Workers } from "./workers/Workers.ts";

const start = Effect.fn("AmicitedBackgroundTasks.start")(function* <E>(
  name: string,
  task: Effect.Effect<void, E>,
  interval: "1 second" | "15 seconds" | "1 minute",
) {
  yield* task.pipe(
    Effect.ignoreCause({ log: true }),
    Effect.annotateLogs({ task: name }),
    Effect.repeat(Schedule.spaced(interval)),
    Effect.forkScoped,
  );
});

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const tracking = yield* Tracking;
    const workers = yield* Workers;
    const publishing = yield* Publishing;
    yield* start("linkedin", publishing.tick, "15 seconds");
    yield* start("linkedin-accounts", publishing.reconcile, "1 minute");
    // Personal checks use the user's browser and remain independent of worker participation.
    yield* start("visibility", tracking.tick, "1 minute");
    if (workers.background) {
      yield* start("host", workers.background.sampleHost, "1 second");
      yield* start("assignments", workers.background.tick, "1 second");
    }
  }),
);
