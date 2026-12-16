import type { TrackingAnswer, TrackingEngine, TrackingRun } from "./tracking.ts";

export const answerNamesBrand = (answer: TrackingAnswer) =>
  answer.status === "answered" && answer.mentioned;

export type EngineVisibility = { engine: TrackingEngine; named: number; answered: number };
export type EngineVisibilitySummary = {
  engines: readonly EngineVisibility[];
  namedEngines: number;
  checkedEngines: number;
};

export function engineVisibility(
  run: TrackingRun,
  engines: readonly TrackingEngine[],
): EngineVisibilitySummary {
  const rows = engines.map((engine) => {
    const answered = run.answers.filter((a) => a.engine === engine && a.status === "answered");
    return { engine, named: answered.filter(answerNamesBrand).length, answered: answered.length };
  });
  return {
    engines: rows,
    namedEngines: rows.filter((r) => r.named > 0).length,
    checkedEngines: rows.filter((r) => r.answered > 0).length,
  };
}

/** The newest complete run by local day with an answered check, else the newest partial one, so a
 * check in progress does not replace the last full result. On a tie the earlier entry wins, since
 * the tracking snapshot lists runs newest first. */
export function latestVisibilityRun(
  runs: readonly TrackingRun[],
  projectId: string,
): TrackingRun | undefined {
  let complete: TrackingRun | undefined;
  let partial: TrackingRun | undefined;
  for (const run of runs) {
    if (
      run.projectId !== projectId ||
      run.status === "missed" ||
      !run.answers.some((a) => a.status === "answered")
    )
      continue;
    if (run.status !== "complete") partial = !partial || run.day > partial.day ? run : partial;
    else if (!complete || run.day > complete.day) complete = run;
  }
  return complete ?? partial;
}
