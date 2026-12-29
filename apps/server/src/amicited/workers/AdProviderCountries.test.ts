import { chromium } from "playwright-core";
import { expect, test } from "vite-plus/test";

import { workerBrowser } from "./WorkerBrowser.ts";

test.runIf(process.env.AMICITED_COUNTRY_LIVE_TEST === "1").each([
  { platform: "apple", country: "SK", query: "Airbnb", url: "https://adrepository.apple.com/" },
  {
    platform: "google",
    country: "FR",
    query: "airbnb.com",
    url: "https://adstransparency.google.com/",
  },
] as const)(
  "queries public $platform ads in $country using the desktop worker",
  async ({ platform, country, query, url }) => {
    const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
    if (!executablePath)
      throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed Chromium executable.");
    const browser = await chromium.launch({ executablePath, chromiumSandbox: true });
    try {
      const navigations: URL[] = [];
      const worker = workerBrowser(async (render) => {
        const context = await browser.newContext({
          acceptDownloads: false,
          javaScriptEnabled: render === "google",
          serviceWorkers: "block",
        });
        context.on("request", (request) => {
          if (request.isNavigationRequest()) navigations.push(new URL(request.url()));
        });
        return context;
      });
      const result = await worker.execute(
        {
          assignment_id: "00000000-0000-4000-8000-000000000001",
          task_id: "00000000-0000-4000-8000-000000000002",
          slot: 1,
          kind: "ads.discover",
          version: 3,
          expires_at: "2030-01-01",
          estimated_reward_credits: 0,
          input: { url, html: "", viewer_allowed: false, discovery: { query, platform, country } },
        },
        AbortSignal.timeout(35_000),
        () => undefined,
        { speed: () => null, charge: async () => undefined },
      );
      expect(navigations).toHaveLength(1);
      expect(navigations[0]?.origin).toBe(new URL(url).origin);
      const params = navigations[0]!.searchParams;
      if (platform === "google") expect(params.get("region")).toBe(country);
      else expect(params.get("ql")).toContain(`countryOrRegion=in=(${country});`);
      if (!("ads" in result)) throw new Error("Expected worker ad records.");
      expect(result.unavailable).toBe(false);
      if (platform === "google") expect(result.ads.length).toBeGreaterThan(0);
      expect(
        result.ads.every(
          (ad) =>
            ad.platform === platform &&
            ad.country === country &&
            (platform !== "google" ||
              new URL(ad.source_url).searchParams.get("region") === country),
        ),
      ).toBe(true);
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      await browser.close();
    }
  },
);
