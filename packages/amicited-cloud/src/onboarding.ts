import * as Schema from "effect/Schema";
import { setupCountries, validSetupPhone } from "./setup.ts";
import type { SetupAnswers, SetupReview } from "./rpc.ts";

export class OnboardingError extends Error {}

const profileState = Schema.decodeUnknownSync(
  Schema.Struct({
    acquisition_channel: Schema.NullOr(Schema.String),
    acquisition_channel_other: Schema.optional(Schema.NullOr(Schema.String)),
    phone_number: Schema.optional(Schema.NullOr(Schema.String)),
  }),
);
const planState = Schema.decodeUnknownSync(
  Schema.Struct({
    subscription_plans: Schema.Struct({ M: Schema.optional(Schema.NullOr(Schema.String)) }),
    billing_modes: Schema.optional(
      Schema.Struct({ M: Schema.optional(Schema.NullOr(Schema.String)) }),
    ),
    trial_activation_required: Schema.optional(Schema.Boolean),
  }),
);
const providerList = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        enabled: Schema.Boolean,
        slug: Schema.String,
        premium: Schema.Boolean,
      }),
    ),
  }),
);
const promptList = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(
      Schema.Struct({
        prompt_id: Schema.String,
        content: Schema.String,
        country: Schema.NullOr(Schema.String),
        collector: Schema.optional(Schema.NullOr(Schema.String)),
      }),
    ),
  }),
);
const suggested = Schema.decodeUnknownSync(Schema.Struct({ prompts: Schema.Array(Schema.String) }));
const queued = Schema.decodeUnknownSync(
  Schema.Struct({ queued: Schema.Number, skipped: Schema.Number }),
);
const created = Schema.decodeUnknownSync(
  Schema.Array(Schema.Struct({ content: Schema.String, status: Schema.String })),
);
const unique = (values: readonly string[]) => [
  ...new Set(values.map((value) => value.trim()).filter(Boolean)),
];

export function cloudOnboarding(
  origin: string,
  accessToken: () => Promise<string>,
  site: { workspaceId: string; domainId: string; hostname: string; brand: string },
  send = fetch,
) {
  const domain_id = site.domainId;
  async function request(path: string, body?: unknown): Promise<unknown> {
    const url = new URL("/v2/" + path, origin);
    const profile = path.startsWith("users/");
    if (!profile) url.searchParams.set("workspace_id", site.workspaceId);
    const token = await accessToken();
    const response = await send(url, {
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      ...(body === undefined
        ? {}
        : { method: profile ? "PATCH" : "POST", body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(60000),
    });
    if (response.status === 402)
      throw new OnboardingError("Cloud checks need an active plan with available credits.");
    if (response.status === 401)
      throw new OnboardingError("Sign in to AmICited again to continue.");
    if (response.status === 403)
      throw new OnboardingError("This account cannot run cloud checks in this workspace.");
    if (!response.ok)
      throw new OnboardingError(
        profile
          ? "Could not access your profile. Try again."
          : "Could not reach AmICited. Try again.",
      );
    return response.json();
  }

  let review: SetupReview | undefined;
  let providers: string[] = [];
  let country = "";
  const existing = new Map<string, string>();
  const submitted = new Set<string>();
  let profileSaved = false;
  let scanStarted = false;
  async function prepare(location: string, suggest = true): Promise<SetupReview> {
    if (!setupCountries.includes(location)) throw new OnboardingError("Choose a country first.");
    country = location;
    const [profile, plan, registry, saved] = await Promise.all([
      request("users/me/onboarding").then(profileState),
      request("billing/plans/me?product=M").then(planState),
      request("amicited/prompts/providers").then(providerList),
      request("amicited/prompts/?limit=100&domain_id=" + encodeURIComponent(domain_id)).then(
        promptList,
      ),
    ]);
    const code = plan.subscription_plans.M;
    const quota = ["tier", "limits"].includes(plan.billing_modes?.M ?? "");
    const activationRequired = plan.trial_activation_required === true;
    const premium = code === "A" || code === "E" || (code === "P" && quota);
    providers = registry.items
      .filter((p) => p.enabled && (!p.premium || premium))
      .map((p) => p.slug);
    if (!providers.length)
      throw new OnboardingError("No AI providers are available in this workspace.");
    const limit =
      activationRequired || (code === "T" && quota)
        ? 25
        : code === "T" || !code
          ? 5
          : code === "C"
            ? 0
            : 100;
    if (!limit) throw new OnboardingError("Cloud checks need an active plan.");
    for (const row of saved.items) {
      if (row.collector !== "desktop" && row.country === country)
        existing.set(row.content.trim(), row.prompt_id);
    }
    const prompts = [...existing.keys()];
    if (suggest && !prompts.length) {
      try {
        const data = suggested(
          await request("amicited/prompts/generate-from-url", {
            url: "https://" + site.hostname,
            brand_name: site.brand || null,
            country,
            max_suggestions: 20,
            include_preview: false,
          }),
        );
        prompts.push(...unique(data.prompts));
      } catch {
        // A blocked homepage must still allow manually entered prompts.
      }
    }
    const channel = profile.acquisition_channel;
    profileSaved =
      !!channel &&
      ["X", "I", "G", "A", "R", "O"].includes(channel) &&
      (channel !== "O" || !!profile.acquisition_channel_other?.trim()) &&
      validSetupPhone(profile.phone_number ?? "");
    review = {
      reviewId: crypto.randomUUID(),
      needsProfile: !profileSaved,
      prompts,
      limit,
      saved: existing.size > 0,
      activationRequired,
    };
    return review;
  }

  async function start(answers: SetupAnswers) {
    if (!review || answers.country !== country)
      throw new OnboardingError("Review your prompts again.");
    const contents = unique(answers.prompts);
    if (
      !contents.length ||
      contents.length > review.limit ||
      contents.some((text) => text.length > 2000)
    )
      throw new OnboardingError("Check your prompt selection.");
    if (!profileSaved) {
      const profile = answers.profile;
      if (
        !profile ||
        !validSetupPhone(profile.phone) ||
        (profile.channel === "O" && (!profile.other.trim() || profile.other.trim().length > 30))
      )
        throw new OnboardingError("Complete your profile before starting checks.");
      await request("users/me/onboarding/profile", {
        phone_number: profile.phone.trim() || null,
        acquisition_channel: profile.channel,
        acquisition_channel_other: profile.channel === "O" ? profile.other.trim() : null,
      });
      profileSaved = true;
    }
    const pending = contents.filter((text) => !submitted.has(text));
    const rerun = pending.filter((text) => existing.has(text));
    const fresh = pending.filter((text) => !existing.has(text));
    if (fresh.length) {
      const result = created(
        await request("amicited/prompts/bulk", {
          domain_id,
          contents: fresh,
          country,
          providers,
          schedule: "one_time",
        }),
      );
      for (const row of result) {
        if (["pending", "processing", "success"].includes(row.status))
          submitted.add(row.content.trim());
      }
      if (fresh.some((text) => !submitted.has(text)))
        throw new OnboardingError(
          "Some prompts could not be queued. Reopen the website to review saved prompts.",
        );
    }
    if (rerun.length) {
      const result = queued(
        await request("amicited/prompts/bulk-reprocess", {
          domain_id,
          prompt_ids: rerun.map((text) => existing.get(text)),
        }),
      );
      if (result.queued + result.skipped !== rerun.length)
        throw new OnboardingError("Could not confirm all checks.");
      for (const text of rerun) submitted.add(text);
    }
    if (!scanStarted) {
      try {
        await request("amicited/issues/scan", {
          domain_id,
          timezone: answers.timezone,
          visibility_only: true,
        });
        scanStarted = true;
      } catch {
        throw new OnboardingError("Prompts saved. Retry the cloud scan to continue.");
      }
    }
  }
  return { prepare, start };
}
