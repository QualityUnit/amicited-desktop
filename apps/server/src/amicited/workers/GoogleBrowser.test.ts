import { chromium } from "playwright-core";
import { expect, test } from "vite-plus/test";

import { discoverAds } from "./AdProviders.ts";
import { isGooglePageResource } from "./GoogleBrowser.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import type { Direction } from "./WorkerTransport.ts";

const origin = "https://adstransparency.google.com";
const search = `${origin}/anji/_/rpc/SearchService/SearchCreatives`;

test("allows only official search and rendering resources", () => {
  expect(isGooglePageResource(search, "POST", "xhr")).toBe(true);
  expect(isGooglePageResource("https://www.gstatic.com/og/_/js/k=example", "GET", "script")).toBe(
    true,
  );
  expect(isGooglePageResource(search, "POST", "document")).toBe(false);
  expect(isGooglePageResource(search, "GET", "fetch")).toBe(false);
  expect(isGooglePageResource(`${origin}/_/logging`, "POST", "xhr")).toBe(false);
  expect(
    isGooglePageResource(
      `${origin}.example/anji/_/rpc/SearchService/SearchCreatives`,
      "POST",
      "xhr",
    ),
  ).toBe(false);
  expect(
    isGooglePageResource("https://www.gstatic.com:444/og/_/js/k=example", "GET", "script"),
  ).toBe(false);
  expect(isGooglePageResource("https://accounts.google.com/", "GET", "document")).toBe(false);
  expect(isGooglePageResource("https://127.0.0.1/", "GET", "image")).toBe(false);
});

test("requires the official grid's exact domain and a paired advertiser and creative", async () => {
  const id = "CR06888804355084910593";
  const href = `/advertiser/AR15908226811872411649/creative/${id}`;
  const card = `<creative-preview><a href="${href}"></a><p class="advertiser-name">Acme Inc.</p></creative-preview>`;
  const grid = (domain: string, preview = card) =>
    `<creative-grid><p class="domain-title">${domain}</p>${preview}</creative-grid>`;
  const query = { platform: "google", query: "acme.com" };
  expect(await discoverAds(query, async () => grid("acme.com"))).toEqual({
    unavailable: false,
    ads: [
      expect.objectContaining({
        advertiser: "Acme Inc.",
        domain: "acme.com",
        ad_id: id,
        source_url: `${origin}${href}?region=US`,
      }),
    ],
  });
  for (const markup of [
    card,
    grid("notacme.com"),
    grid("acme.com", card.replace("advertiser-name", "other-name")),
    grid("acme.com", card.replace(`href="${href}`, `href="https://acme.com${href}`)),
    grid("acme.com", card.replace(id, "1234")),
  ]) {
    expect(await discoverAds(query, async () => markup)).toEqual({ ads: [], unavailable: true });
  }
});

const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
test.skipIf(process.env.AMICITED_GOOGLE_LIVE_TEST !== "1")(
  "finds verified public Google creatives through the isolated Chromium worker",
  async () => {
    if (!executablePath)
      throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed Chromium executable.");
    const browser = await chromium.launch({ executablePath, chromiumSandbox: true });
    try {
      const worker = workerBrowser((render) =>
        browser.newContext({
          acceptDownloads: false,
          serviceWorkers: "block",
          javaScriptEnabled: render === "google",
        }),
      );
      const ledger: Record<Direction, number> = { upload: 0, download: 0 };
      const result = await worker.execute(
        {
          assignment_id: "00000000-0000-4000-8000-000000000001",
          task_id: "00000000-0000-4000-8000-000000000002",
          slot: 1,
          kind: "ads.discover",
          version: 1,
          expires_at: "2030-01-01",
          estimated_reward_credits: 0,
          input: {
            url: `${origin}/`,
            html: "",
            viewer_allowed: true,
            discovery: { platform: "google", query: "airbnb.com" },
          },
        },
        AbortSignal.timeout(35_000),
        () => undefined,
        {
          speed: () => null,
          charge: async (bytes, direction) => {
            ledger[direction] += bytes;
          },
        },
      );
      if (!("ads" in result)) throw new Error("Expected the worker to return ad records.");
      expect(result.unavailable).toBe(false);
      expect(result.ads).toContainEqual(
        expect.objectContaining({
          advertiser: expect.stringMatching(/Airbnb/i),
          ad_id: expect.stringMatching(/^CR\d{20}$/),
          domain: "airbnb.com",
        }),
      );
      expect(ledger.download).toBeGreaterThan(0);
      expect(ledger.upload).toBeGreaterThan(0);
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      await browser.close();
    }
  },
);
