import { chromium } from "playwright-core";
import { expect, test } from "vite-plus/test";

import { isMicrosoftPageResource, microsoftAdCards } from "./MicrosoftBrowser.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import type { Direction } from "./WorkerTransport.ts";

const origin = "https://adlibrary.ads.microsoft.com";
const api = "https://adlibrary.api.bingads.microsoft.com";

test("isolates rendering to the official Microsoft library resources", () => {
  expect(isMicrosoftPageResource(`${origin}/static/js/app.012.js`, "GET", "script")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads?advertiserId=123`, "GET", "fetch")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Advertisers`, "GET", "xhr")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads`, "POST", "fetch")).toBe(false);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads`, "GET", "document")).toBe(false);
  expect(isMicrosoftPageResource(`${api}/tracking`, "GET", "fetch")).toBe(false);
  expect(isMicrosoftPageResource(`${origin}.evil.test/static/js/app.js`, "GET", "script")).toBe(
    false,
  );
  expect(isMicrosoftPageResource(`${origin}/ad/12`, "GET", "document")).toBe(false);
  expect(isMicrosoftPageResource("https://127.0.0.1/static/js/app.js", "GET", "script")).toBe(
    false,
  );
});

test("returns only ads with a proven advertiser or destination and a valid official link", () => {
  const card = {
    advertiser: "Amazon Europe Core S.à r.l.",
    landing: "https://www.amazon.de/",
    path: "/ad/79920846418410",
    title: "Power tools",
  };
  expect(
    microsoftAdCards(
      [
        card,
        { ...card, path: "https://other.invalid/ad/9" },
        { ...card, advertiser: "Other", path: "/ad/10" },
      ],
      "Amazon",
      card.advertiser,
    ),
  ).toEqual([
    expect.objectContaining({
      ad_id: "79920846418410",
      domain: "amazon.de",
      advertiser: card.advertiser,
      title: "Power tools",
      source_url: `${origin}/ad/79920846418410`,
    }),
  ]);
  expect(microsoftAdCards([card], "amazon.de")).toHaveLength(1);
  expect(
    microsoftAdCards([{ ...card, landing: "https://amazon.de.evil.test/" }], "amazon.de"),
  ).toEqual([]);
  expect(microsoftAdCards([card], "Office 365")).toEqual([]);
});

test.skipIf(process.env.AMICITED_MICROSOFT_LIVE_TEST !== "1")(
  "finds verified public Microsoft ads through the isolated Chromium worker",
  async () => {
    const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
    if (!executablePath) throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed browser.");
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
            viewer_allowed: false,
            discovery: { platform: "microsoft", query: "Amazon" },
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
      expect(result).toMatchObject({
        unavailable: false,
        ads: expect.arrayContaining([
          expect.objectContaining({
            advertiser: expect.stringMatching(/^Amazon Europe/i),
            ad_id: expect.stringMatching(/^\d+$/),
            source_url: expect.stringMatching(
              /^https:\/\/adlibrary\.ads\.microsoft\.com\/ad\/\d+$/,
            ),
          }),
        ]),
      });
      expect(ledger.download).toBeGreaterThan(0);
      expect(ledger.upload).toBeGreaterThan(0);
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      await browser.close();
    }
  },
);
