import * as Schema from "effect/Schema";
import {
  engineLabel as trackedEngineLabel,
  TrackingEngine,
  type TrackingAnswer,
} from "@amicited/cloud-client/tracking";
import { answerNamesBrand } from "@amicited/cloud-client/visibility";

const isEngine = Schema.is(TrackingEngine);
export function engineLabel(engine: string) {
  return isEngine(engine) ? trackedEngineLabel(engine) : "AI app";
}

export const failureLabels = {
  needs_sign_in: "Signed out",
  blocked: "Blocked",
  failed: "Could not check",
  budget_exhausted: "Limit reached",
};

/** One check's outcome in a word or two: named with its rank, not named, or why it failed. */
export function answerStatus(answer: TrackingAnswer | undefined) {
  if (!answer) return "No check";
  if (answer.status !== "answered") return failureLabels[answer.status];
  if (!answerNamesBrand(answer)) return "Not named";
  return answer.position ? `Named #${answer.position}` : "Named";
}

/** Browser-automation errors mean nothing to a marketer; the reports keep the raw text. */
export function plainReason(reason: string) {
  return /^(locator|page|frame|browser)\.|Timeout \d+ms exceeded|Call log:/.test(reason)
    ? "The page did not respond in time."
    : reason;
}

export const connectionLabels = {
  connected: "Connected",
  signed_out: "Signed out",
  needs_attention: "Needs attention",
  not_set_up: "Not set up",
};
