import { expect, it } from "vite-plus/test";
import { cloudOnboarding } from "./onboarding.ts";

function fixture(existing = false) {
  const calls: { path: string; body: unknown }[] = [];
  let scanFailure = !existing;
  const request: typeof fetch = async (input, init) => {
    const url = new URL(String(input));
    const path = url.pathname;
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ path, body });
    expect(url.origin).toBe("https://cloud.example");
    expect(new Headers(init?.headers).get("Authorization")).toBe("Bearer fixture");
    if (path.startsWith("/v2/amicited/"))
      expect(url.searchParams.get("workspace_id")).toBe("workspace");
    if (path.endsWith("onboarding"))
      return Response.json({ acquisition_channel: existing ? "G" : null });
    if (path.endsWith("plans/me"))
      return Response.json({ subscription_plans: { M: "T" }, billing_modes: { M: "tier" } });
    if (path.endsWith("/providers"))
      return Response.json({
        items: [
          { enabled: true, slug: "standard", premium: false },
          { enabled: true, slug: "premium", premium: true },
          { enabled: false, slug: "disabled", premium: false },
        ],
      });
    if (path.endsWith("prompts/"))
      return Response.json({
        items: existing
          ? [
              { prompt_id: "sk", country: "SK", content: "Saved" },
              { prompt_id: "us", country: "US", content: "Other" },
              { prompt_id: "local", country: "SK", content: "Local", collector: "desktop" },
            ]
          : [],
        total: existing ? 3 : 0,
      });
    if (path.endsWith("bulk-reprocess")) return Response.json({ queued: 1, skipped: 0 });
    if (path.endsWith("generate-from-url"))
      return Response.json({ prompts: ["One", "Two", "Three"] });
    if (path.endsWith("/profile")) return Response.json(body);
    if (path.endsWith("/bulk"))
      return Response.json(
        body.contents.map((content: string) => ({ content, status: "pending" })),
      );
    if (path.endsWith("/scan")) {
      if (scanFailure) {
        scanFailure = false;
        return new Response(null, { status: 503 });
      }
      return Response.json({ status: "running" });
    }
    throw new Error(path);
  };
  const flow = cloudOnboarding(
    "https://cloud.example",
    async () => "fixture",
    { workspaceId: "workspace", domainId: "domain", hostname: "site.example", brand: "Site" },
    request,
  );
  return { flow, calls };
}
it("saves the profile, checks only reviewed prompts, and retries the scan without resubmitting checks", async () => {
  const { flow, calls } = fixture();
  const review = await flow.prepare("SK");
  expect(review).toMatchObject({ needsProfile: true, limit: 25, prompts: ["One", "Two", "Three"] });
  const answers = {
    country: "SK",
    prompts: [" One ", "Three", "One"],
    profile: { channel: "O" as const, other: "Conference", phone: "" },
    timezone: "Europe/Bratislava",
  };
  await expect(flow.start(answers)).rejects.toThrow(/scan/);
  await flow.start(answers);
  expect(calls.filter((c) => c.path.endsWith("/profile")).map((c) => c.body)).toEqual([
    { phone_number: null, acquisition_channel: "O", acquisition_channel_other: "Conference" },
  ]);
  const batches = calls.filter((c) => c.path.endsWith("/bulk"));
  expect(batches).toHaveLength(1);
  expect(batches[0]?.body).toMatchObject({
    domain_id: "domain",
    country: "SK",
    providers: ["standard"],
    schedule: "one_time",
    contents: ["One", "Three"],
  });
  expect(calls.at(-1)?.body).toEqual({
    domain_id: "domain",
    timezone: "Europe/Bratislava",
    visibility_only: true,
  });
});
it("does not submit a check when a required profile is missing", async () => {
  const { flow, calls } = fixture();
  await flow.prepare("DE");
  await expect(flow.start({ country: "DE", prompts: ["One"], timezone: "UTC" })).rejects.toThrow(
    /profile/i,
  );
  expect(calls.some((c) => c.path.endsWith("/bulk"))).toBe(false);
});

it("reruns selected cloud prompts for this country without changing existing schedules or profiles", async () => {
  const { flow, calls } = fixture(true);
  expect(await flow.prepare("SK")).toMatchObject({
    needsProfile: false,
    saved: true,
    prompts: ["Saved"],
  });
  await flow.start({ country: "SK", timezone: "UTC", prompts: ["Saved"] });
  expect(calls.filter((call) => call.body)).toEqual([
    {
      path: "/v2/amicited/prompts/bulk-reprocess",
      body: { domain_id: "domain", prompt_ids: ["sk"] },
    },
    {
      path: "/v2/amicited/issues/scan",
      body: { domain_id: "domain", timezone: "UTC", visibility_only: true },
    },
  ]);
});
