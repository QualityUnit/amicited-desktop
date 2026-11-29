import * as Schema from "effect/Schema";
import { engineLabel as trackedEngineLabel, TrackingEngine } from "@amicited/cloud-client/tracking";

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

/** Browser-automation errors mean nothing to a marketer; the reports keep the raw text. */
export function plainReason(reason: string) {
  return /^(locator|page|frame|browser)\.|Timeout \d+ms exceeded|Call log:/.test(reason)
    ? "The page did not respond in time."
    : reason;
}
