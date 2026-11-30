import { expect, it } from "vite-plus/test";
import { planOffer } from "./plans.ts";

it("offers the trial only to workspaces that never had a plan, and upgrades by prompt count", () => {
  const label = (plan: string | undefined, prompts?: number, atLimit?: boolean) =>
    planOffer(plan, prompts, atLimit)?.label ?? null;
  expect(label(undefined)).toBe("Start 7-day free trial");
  expect(label("Free")).toBe("Start 7-day free trial");
  expect(label("Unknown")).toBeNull();
  expect(label("Cancelled")).toBe("Choose a plan");
  // Starter has no AmICited tools, so it is always offered Pro, or Premium past Pro's cap.
  expect(label("Starter")).toBe("Upgrade to Pro");
  expect(label("Starter", 900)).toBe("Upgrade to Premium");
  // Plans with tools see an offer only near their cap or after the cloud refused a call.
  expect(label("Trial", 3)).toBeNull();
  expect(label("Trial", 4)).toBe("Upgrade to Pro");
  expect(label("Pro", 600)).toBeNull();
  expect(label("Pro", 700)).toBe("Upgrade to Premium");
  expect(label("Agency", 0, true)).toBe("Upgrade to Enterprise");
  expect(label("Enterprise", 10_000, true)).toBeNull();
});
