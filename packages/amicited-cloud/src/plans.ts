import { SUBSCRIPTION_URL } from "./model.ts";

/** Prompts each plan tracks per website, as FlowHunt's FH_PLAN_LIMITATIONS caps them. */
const promptLimits: Record<string, number> = {
  Trial: 5,
  Starter: 200,
  Pro: 800,
  Premium: 3200,
};
const ladder = ["Trial", "Starter", "Pro", "Premium", "Enterprise"];
/** Plans worth upgrading to; Starter has no AmICited tools, so nobody is sent down to it. */
const upgrades = ["Pro", "Premium", "Enterprise"];

export type PlanOffer =
  | { kind: "trial"; label: string; url: string }
  | { kind: "choose"; label: string; url: string }
  | { kind: "upgrade"; plan: string; label: string; text: string; url: string };

const planName = (plan: string | undefined) => (plan === "Agency" ? "Premium" : plan);

/**
 * The offer for a workspace's plan and the prompts it tracks on one website. Only a workspace that
 * never had a plan gets the trial. A plan with AmICited tools is offered the next plan once its
 * prompts near the cap, or right away when the cloud refused a call (`atLimit`).
 */
export function planOffer(
  plan: string | undefined,
  prompts = 0,
  atLimit = false,
): PlanOffer | null {
  const current = planName(plan);
  // Still loading: offering the trial now would show it to paid workspaces for a moment.
  if (current === "Unknown") return null;
  const rank = ladder.indexOf(current ?? "");
  if (rank < 0)
    return current === "Cancelled"
      ? { kind: "choose", label: "Choose a plan", url: SUBSCRIPTION_URL }
      : { kind: "trial", label: "Start 7-day free trial", url: SUBSCRIPTION_URL };
  const limit = promptLimits[current!];
  const hasTools = current !== "Starter";
  if (hasTools && !atLimit && (limit === undefined || prompts < limit * 0.8)) return null;
  const next = upgrades.find(
    (p) => ladder.indexOf(p) > rank && (promptLimits[p] ?? Infinity) >= prompts,
  );
  if (!next) return null;
  const nextLimit = promptLimits[next];
  return {
    kind: "upgrade",
    plan: next,
    label: `Upgrade to ${next}`,
    text:
      nextLimit === undefined
        ? `${next} tracks unlimited prompts.`
        : `${next} tracks up to ${nextLimit} prompts per website.`,
    url: SUBSCRIPTION_URL,
  };
}

/** The plan's per-website prompt cap, or null when it has none or is unknown. */
export function planPromptLimit(plan: string | undefined) {
  return promptLimits[planName(plan) ?? ""] ?? null;
}
