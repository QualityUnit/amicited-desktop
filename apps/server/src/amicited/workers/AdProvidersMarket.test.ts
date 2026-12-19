import { chromium } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";

import { isMarketAdRequestAllowed, linkedin } from "./AdProvidersMarket.ts";
import { workerBrowser } from "./WorkerBrowser.ts";

const origin = "https://www.linkedin.com";
const searchUrl = `${origin}/ad-library/search`;
const publicPage = (body: string) => `<form action="/ad-library/search"></form>${body}`;
const emptyPage = publicPage("<h1>No results found</h1>");
const card = (id: number, advertiser: string, title: string, copy = "", preview = "") =>
  `<div class="ad-preview" data-creative-type="SPONSORED_STATUS_UPDATE"><div class="base-ad-preview-card" aria-label="${advertiser}, Single Image Ad, View details"><h2>${title}</h2><p class="commentary__content">${copy}</p>${preview}<a data-tracking-control-name="ad_library_view_ad_detail" href="/ad-library/detail/${id}">View details</a></div></div>`;

it("finds verified advertisers and canonical ids in the LinkedIn public search preview", async () => {
  const request = vi.fn(async (url: string) =>
    new URL(url).searchParams.has("keyword")
      ? emptyPage
      : publicPage(
          [
            card(123, "Acme, Inc.", "A public headline", "Creative &amp; text"),
            card(124, "Different company", "Acme keyword in an unrelated advertiser’s title"),
            card(125, "Acme", "Foreign link").replace(
              'href="/ad-library/',
              'href="https://evil.example/ad-library/',
            ),
            `<div hidden>${card(126, "Acme", "Hidden preview")}</div>`,
            `<script>${card(127, "Acme", "Inert script")}</script>`,
            card(123, "Acme, Inc.", "A public headline", "Creative &amp; text"),
          ].join(""),
        ),
  );
  expect(await linkedin(request, "Acme", null)).toEqual([
    expect.objectContaining({
      ad_id: "123",
      advertiser: "Acme, Inc.",
      title: "A public headline",
      text: "Creative & text",
      source_url: `${origin}/ad-library/detail/123`,
      platform: "linkedin",
      domain: null,
    }),
  ]);
  expect(request.mock.calls).toEqual([
    [`${searchUrl}?accountOwner=Acme`],
    [`${searchUrl}?keyword=Acme`],
  ]);
});

it("keeps only signed official images inside the accepted LinkedIn creative", async () => {
  const host = "https://media.licdn.com";
  const path =
    "/dms/image/v2/D5610AQGep8eypl5oaQ/image-shrink_1280/B56aIwlk60KMAk-/0/1796111486934/Creative_Villa";
  const signature = `e=1798192800&v=beta&t=${"a".repeat(43)}`;
  const image = `${host}${path}?${signature}`;
  const creative = (src: string) =>
    `<img class="ad-preview__dynamic-dimensions-image" data-delayed-url="${src.replaceAll("&", "&amp;")}">`;
  const request = vi.fn(async () =>
    publicPage(
      [
        card(
          1,
          "Acme",
          "Verified creative",
          "",
          `<img class="hue-web-entity__image" data-delayed-url="${image.replaceAll("&", "&amp;")}"><div aria-hidden="true">${creative(image)}</div>`,
        ),
        card(
          2,
          "Acme",
          "Logo alone",
          "",
          `<img data-delayed-url="${image.replaceAll("&", "&amp;")}">`,
        ),
        ...[
          image.replace("media.licdn.com", "media.licdn.com.evil.example"),
          image.replace("media.licdn.com", "media.licdn.com:443"),
          image.replace("media.licdn.com", "user@media.licdn.com"),
          image.replace("image-shrink_1280", "company-logo_100_100"),
          image.replace("/0/", "/../0/"),
          image + "&other=secret",
          image + "#fragment",
          image + String.fromCharCode(10),
          image.replace(/t=.*/, "t=invalid"),
        ].map((value, i) => card(i + 3, "Acme", "Invalid creative", "", creative(value))),
      ].join(""),
    ),
  );
  const ads = await linkedin(request, "Acme", null);
  expect(ads.map(({ image_url }) => image_url)).toEqual([
    image,
    ...Array<string | null>(10).fill(null),
  ]);
  expect(request).toHaveBeenCalledTimes(2);
});

it("falls back to public LinkedIn keyword search and requires complete query words inside one creative field", async () => {
  const request = vi.fn(async (url: string) => {
    if (new URL(url).searchParams.has("accountOwner")) return emptyPage;
    return publicPage(
      [
        card(123, "Acme", "Public help desk software"),
        card(124, "Northwind", "Work better", "Tools for your help-desk"),
        card(125, "Different company", "Tools to help desktop users"),
        card(126, "Different company", "Get more help", "Desk setup guide"),
        card(127, "Different company", "Unrelated", "", "<span>Help desk</span>"),
      ].join(""),
    );
  });
  expect((await linkedin(request, "help desk", null)).map(({ ad_id }) => ad_id)).toEqual([
    "123",
    "124",
  ]);
  expect(request.mock.calls).toEqual([
    [`${searchUrl}?accountOwner=help+desk`],
    [`${searchUrl}?keyword=help+desk`],
  ]);
});

it("matches both whole words of a LinkedIn query within the same creative field", async () => {
  const request = vi.fn(async (url: string) =>
    new URL(url).searchParams.has("accountOwner")
      ? publicPage(
          card(129, "Fixique | Helpdesk Management Software", "Fixique public ad") +
            card(130, "Helpdesks Management Software", "Unrelated ad"),
        )
      : publicPage(
          card(131, "Support tools", "Software for your Helpdesk") +
            card(132, "Support tools", "Helpdesk", "Try our software") +
            card(133, "Support tools", "A Helpdesk for IT"),
        ),
  );
  expect((await linkedin(request, "helpdesk software", null)).map(({ ad_id }) => ad_id)).toEqual([
    "129",
    "131",
  ]);
  expect(request.mock.calls).toEqual([
    [`${searchUrl}?accountOwner=helpdesk+software`],
    [`${searchUrl}?keyword=helpdesk+software`],
  ]);
});

it("keeps verified LinkedIn advertiser records if the keyword request fails", async () => {
  const request = vi.fn(async (url: string) => {
    if (new URL(url).searchParams.has("keyword")) throw new Error("Unavailable");
    return publicPage(card(123, "Acme", "Matching ad"));
  });
  expect((await linkedin(request, "Acme", null)).map(({ ad_id }) => ad_id)).toEqual(["123"]);
  expect(request).toHaveBeenCalledTimes(2);
});

it("distinguishes confirmed LinkedIn empty searches from access restrictions and unsupported domain evidence", async () => {
  const empty = vi.fn(async () => emptyPage);
  await expect(linkedin(empty, "No matching sample", null)).resolves.toEqual([]);
  expect(empty).toHaveBeenCalledTimes(2);
  const blocked = vi.fn(async () => "<h1>Access denied</h1>");
  await expect(linkedin(blocked, "Acme", null)).rejects.toThrow();
  expect(blocked).toHaveBeenCalledTimes(1);
  const page = vi.fn(async () => publicPage(card(123, "Acme", "Public ad")));
  await expect(linkedin(page, "acme.example", "acme.example")).rejects.toThrow();
  expect(page).not.toHaveBeenCalled();
});

it("allows only canonical LinkedIn public search GETs with one validated filter", () => {
  const supported = `${searchUrl}?accountOwner=help+desk`;
  expect(isMarketAdRequestAllowed("linkedin", supported)).toBe(true);
  expect(isMarketAdRequestAllowed("linkedin", `${searchUrl}?keyword=help+desk`)).toBe(true);
  expect(isMarketAdRequestAllowed("linkedin", supported, {})).toBe(false);
  for (const url of [
    `${supported}&keyword=Acme`,
    `${supported}&accountOwner=Acme`,
    `${supported}#redirect`,
    supported.replace("www.linkedin.com", "www.linkedin.com:443"),
    supported.replace("www.linkedin.com", "user@www.linkedin.com"),
    supported.replace("www.linkedin.com", "www.linkedin.com.example"),
    supported.replace("help+desk", "https%3A%2F%2F127.0.0.1"),
    `${origin}/ad-library/detail/123`,
  ])
    expect(isMarketAdRequestAllowed("linkedin", url)).toBe(false);
});

it.runIf(process.env.AMICITED_MARKET_ADS_LIVE_TEST === "1").each([
  { platform: "linkedin", url: `${origin}/ad-library/`, query: "Airbnb", match: /Airbnb/i },
  {
    platform: "linkedin",
    url: `${origin}/ad-library/`,
    query: "helpdesk software",
    match: /(?=.*\bhelpdesk\b)(?=.*\bsoftware\b)/iu,
  },

  {
    platform: "linkedin",
    url: `${origin}/ad-library/`,
    query: "help desk",
    match: /(?=.*\bhelp\b)(?=.*\bdesk\b)/iu,
  },
  {
    platform: "microsoft",
    url: "https://adlibrary.api.bingads.microsoft.com/",
    query: "help desk",
    match: /help[^\p{L}\p{N}]+desk\b/iu,
  },
] as const)(
  "runs the real $platform search for '$query' in a script-free desktop worker",
  async ({ platform, url, query, match }) => {
    const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
    if (!executablePath)
      throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed Chromium executable.");
    const browser = await chromium.launch({ executablePath, chromiumSandbox: true });
    try {
      const navigations: URL[] = [];
      const worker = workerBrowser(async () => {
        const context = await browser.newContext({
          acceptDownloads: false,
          javaScriptEnabled: false,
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
          version: 1,
          expires_at: "2030-01-01",
          estimated_reward_credits: 0,
          input: { url, html: "", viewer_allowed: false, discovery: { query, platform } },
        },
        AbortSignal.timeout(35_000),
        () => undefined,
        { speed: () => null, charge: async () => undefined },
      );
      if (!("ads" in result)) throw new Error("Expected worker ad records.");
      if (platform === "microsoft" && result.unavailable) {
        expect(result).toEqual({ ads: [], unavailable: true, reason: "access_denied" });
        expect(navigations).toHaveLength(1);
        expect(browser.contexts()).toHaveLength(0);
        return;
      }
      if (platform === "linkedin" && query === "Airbnb") {
        expect(
          result.ads.some(({ image_url }) => image_url?.startsWith("https://media.licdn.com/")),
        ).toBe(true);
      }
      expect(result.unavailable).toBe(false);
      expect(result.ads.length).toBeGreaterThan(0);
      if (query === "help desk" || query === "helpdesk software") {
        const keyword = platform === "linkedin" ? "keyword" : "searchText";
        expect(
          navigations.some(
            (url) =>
              url.searchParams.get(keyword) === query && !url.searchParams.has("advertiserId"),
          ),
        ).toBe(true);
      }
      expect(
        result.ads.every(
          (ad) =>
            ad.platform === platform &&
            [ad.advertiser, ad.title, ad.text ?? ""].some((value) => match.test(value)),
        ),
      ).toBe(true);
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      await browser.close();
    }
  },
);
