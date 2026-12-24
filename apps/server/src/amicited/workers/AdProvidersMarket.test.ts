import { publicAdCreativeImage } from "@amicited/cloud-client/adLibrary";
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import { chromium } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";

import * as adBrowser from "./AdBrowser.ts";
import { discoverAds, isAdRequestAllowed } from "./AdProviders.ts";
import {
  attribute,
  hasClass,
  isMarketAdRequestAllowed,
  linkedin,
  visibleNodes,
} from "./AdProvidersMarket.ts";
import { workerBrowser } from "./WorkerBrowser.ts";

const origin = "https://www.linkedin.com";
const searchUrl = `${origin}/ad-library/search`;
const publicPage = (body: string) => `<form action="/ad-library/search"></form>${body}`;
const emptyPage = publicPage("<h1>No results found</h1>");
const scopedPage = (body: string, country = "US") =>
  `<form id="search-form" action="/ad-library/search"><input form="search-form" name="countries" value="${country}" checked type="checkbox"></form>${body}`;
const card = (id: number, advertiser: string, title: string, copy = "", preview = "") =>
  `<div class="ad-preview" data-creative-type="SPONSORED_STATUS_UPDATE"><div class="base-ad-preview-card" aria-label="${advertiser}, Single Image Ad, View details"><h2>${title}</h2><p class="commentary__content">${copy}</p>${preview}<a data-tracking-control-name="ad_library_view_ad_detail" href="/ad-library/detail/${id}">View details</a></div></div>`;

it("keeps public LinkedIn previews and enriches only canonical details within the selected country", async () => {
  const image = `https://media.licdn.com/dms/image/v2/D5610AQGep8eypl5oaQ/image-shrink_1280/B56aIwlk60KMAk-/0/1796111486934/Creative_Villa?e=1798192800&v=beta&t=${"a".repeat(43)}`;
  const imageTag = `<img class="ad-preview__dynamic-dimensions-image" data-delayed-url="${image.replaceAll("&", "&amp;")}">`;
  const copy = `Help desk reply ${"x".repeat(5000)}`;
  const request = vi.fn(async (url: string) => {
    if (url === `${searchUrl}?keyword=help+desk&countries=US`)
      return scopedPage(
        [
          card(100, "Acme", "", "Help desk preview…").replace(
            '<p class="commentary__content">Help desk preview…</p>',
            '<div class="commentary__container" aria-hidden="true"><p class="commentary__content">Help desk preview…</p></div>',
          ),
          card(200, "Different company", "Other", "Preview omits the matching words…"),
          card(300, "Other company", "Help desk preview", "Help desk complete", imageTag),
        ].join(""),
      );
    if (url === `${origin}/ad-library/detail/100`)
      return `<link rel="canonical" href="/ad-library/detail/100"><main><div class="base-ad-preview-card"><p class="commentary__content">${copy}</p>${imageTag}</div></main>`;
    if (url === `${origin}/ad-library/detail/200`)
      return `<link rel="canonical" href="/ad-library/detail/201"><main><div class="base-ad-preview-card"><p class="commentary__content">False help desk detail</p></div></main>`;
    throw new Error("Unexpected request");
  });
  const result = await discoverAds(
    { platform: "linkedin", query: "help desk", country: "US" },
    request,
  );
  expect(result.unavailable).toBe(false);
  expect(result.ads).toMatchObject([
    { ad_id: "100", country: "US", image_url: image, text: copy.slice(0, 4096) },
    { ad_id: "300", country: "US", image_url: image, text: "Help desk complete" },
  ]);
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    `${searchUrl}?keyword=help+desk&countries=US`,
    `${origin}/ad-library/detail/100`,
    `${origin}/ad-library/detail/200`,
    `${origin}/ad-library/detail/300`,
  ]);
  expect(
    isAdRequestAllowed("linkedin", `${searchUrl}?keyword=help+desk&countries=US`, undefined, "US"),
  ).toBe(true);
  expect(
    isAdRequestAllowed("linkedin", `${searchUrl}?keyword=help+desk&countries=US`, undefined, "FR"),
  ).toBe(false);
  expect(isAdRequestAllowed("linkedin", `${origin}/ad-library/detail/100`, undefined, "US")).toBe(
    true,
  );
  expect(
    isAdRequestAllowed(
      "linkedin",
      `${origin}/ad-library/detail/100?url=https://evil.example`,
      undefined,
      "US",
    ),
  ).toBe(false);
  const wrongCountry = vi.fn(async () => scopedPage(card(123, "Acme", "Acme"), "FR"));
  await expect(linkedin(wrongCountry, "Acme", null, "US")).rejects.toThrow();
  expect(wrongCountry).toHaveBeenCalledTimes(1);
});

it("keeps every native keyword result when detail requests fail and bounds those requests", async () => {
  const search = `${searchUrl}?keyword=help+desk&countries=US`;
  const request = vi.fn(async (url: string) => {
    if (url !== search) throw new Error("Unavailable detail");
    const previews = Array.from({ length: 28 }, (_, index) =>
      card(
        index + 1,
        "Acme",
        "",
        "More about support…",
        `<a data-tracking-control-name="ad_library_ad_preview_article_content"><span class="font-semibold">Support teams</span></a>`,
      ),
    ).join("");
    return `<link rel="canonical" href="/ad-library/search?keyword=help+desk&amp;countries=US">${scopedPage(previews).replace("</form>", '<input name="keyword" value="help desk"></form>')}`;
  });
  const result = await discoverAds(
    { platform: "linkedin", query: "help desk", country: "US" },
    request,
  );
  expect(result.unavailable).toBe(false);
  expect(result.ads).toHaveLength(28);
  expect(result.ads[0]).toMatchObject({
    title: "Support teams",
    text: "More about support…",
    country: "US",
  });
  expect(request.mock.calls.map(([url]) => url).filter((url) => url.startsWith(searchUrl))).toEqual(
    [search],
  );
  expect(request.mock.calls.filter(([url]) => url.includes("/detail/"))).toHaveLength(24);
});

it("keeps safe LinkedIn cards with normalized copy and reports discarded cards", async () => {
  const page = publicPage(
    card(1, "Acme", "First", "A\u200bB\u200cC\u200dD") +
      card(2, "Acme", "Second", "&lt;script&gt;") +
      card(3, "Acme", "Third", "Good copy"),
  );
  const result = await discoverAds({ platform: "linkedin", query: "Acme" }, async (url) =>
    url.startsWith(searchUrl) ? page : "",
  );
  expect(result).toMatchObject({
    unavailable: false,
    coverage: "partial",
    stop_reason: "unverified",
    has_more: false,
    ads: [
      { ad_id: "1", text: "AB\u200cC\u200dD" },
      { ad_id: "3", text: "Good copy" },
    ],
  });
});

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
    [`${searchUrl}?keyword=Acme`],
    [`${searchUrl}?accountOwner=Acme`],
    [`${origin}/ad-library/detail/123`, undefined, expect.any(Number)],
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
  const request = vi.fn(async (url: string) =>
    new URL(url).pathname !== "/ad-library/search"
      ? ""
      : publicPage(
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
  expect(request.mock.calls.filter(([url]) => url.startsWith(searchUrl))).toEqual([
    [`${searchUrl}?keyword=Acme`],
  ]);
});

it("uses only the public LinkedIn keyword search when the previews contain matching words", async () => {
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
  expect(request.mock.calls.filter(([url]) => url.startsWith(searchUrl))).toEqual([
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
    "131",
  ]);
  expect(request.mock.calls.filter(([url]) => url.startsWith(searchUrl))).toEqual([
    [`${searchUrl}?keyword=helpdesk+software`],
  ]);
});

it("falls back to verified LinkedIn advertiser previews and keeps their copy when detail fails", async () => {
  const request = vi.fn(async (url: string) => {
    if (new URL(url).searchParams.has("keyword")) return emptyPage;
    if (new URL(url).searchParams.has("accountOwner"))
      return publicPage(
        card(129, "Fixique | Helpdesk Management Software", "Fixique public ad", "Preview…") +
          card(130, "Helpdesks Management Software", "Unrelated ad"),
      );
    throw new Error("Unavailable");
  });
  expect(await linkedin(request, "helpdesk software", null)).toMatchObject([
    { ad_id: "129", text: "Preview…", title: "Fixique public ad" },
  ]);
  expect(request.mock.calls).toEqual([
    [`${searchUrl}?keyword=helpdesk+software`],
    [`${searchUrl}?accountOwner=helpdesk+software`],
    [`${origin}/ad-library/detail/129`, undefined, expect.any(Number)],
  ]);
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

it("allows only canonical LinkedIn public searches and numeric creative detail GETs", () => {
  const supported = `${searchUrl}?accountOwner=help+desk`;
  expect(isMarketAdRequestAllowed("linkedin", supported)).toBe(true);
  expect(isMarketAdRequestAllowed("linkedin", `${searchUrl}?keyword=help+desk`)).toBe(true);
  expect(isMarketAdRequestAllowed("linkedin", `${origin}/ad-library/detail/123`)).toBe(true);
  expect(isMarketAdRequestAllowed("linkedin", supported, {})).toBe(false);
  for (const url of [
    `${supported}&keyword=Acme`,
    `${supported}&accountOwner=Acme`,
    `${supported}#redirect`,
    supported.replace("www.linkedin.com", "www.linkedin.com:443"),
    supported.replace("www.linkedin.com", "user@www.linkedin.com"),
    supported.replace("www.linkedin.com", "www.linkedin.com.example"),
    supported.replace("help+desk", "https%3A%2F%2F127.0.0.1"),
    `${origin}/ad-library/detail/123/extra`,
    `${origin}/ad-library/detail/123#fragment`,
    `${origin}/ad-library/detail/0`,
    `${origin}/ad-library/detail/123?trk=search`,
  ])
    expect(isMarketAdRequestAllowed("linkedin", url)).toBe(false);
});

const liveElements = (root: Html.Node, includeAriaHidden = false) =>
  [...visibleNodes(root, includeAriaHidden)].filter((node) => "tagName" in node);

const creativeImages = (root: Html.Node) =>
  liveElements(root, true).flatMap((node) =>
    node.tagName === "img" && hasClass(node, "ad-preview__dynamic-dimensions-image")
      ? [attribute(node, "data-delayed-url"), attribute(node, "src")]
      : [],
  );

it
  .runIf(process.env.AMICITED_MARKET_ADS_LIVE_TEST === "1")
  .each(["Airbnb", "helpdesk software", "help desk"])(
  "runs the real LinkedIn search for '%s' in an isolated desktop worker",
  async (query) => {
    const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
    if (!executablePath)
      throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed Chromium executable.");
    const browser = await chromium.launch({ executablePath, chromiumSandbox: true });
    const responses = new Map<string, string>();
    const request = adBrowser.adBrowserRequest;
    using _capture = vi
      .spyOn(adBrowser, "adBrowserRequest")
      .mockImplementation(async (...options) => {
        const load = await request(...options);
        return async (url, ...args) => {
          const body = await load(url, ...args);
          responses.set(url, body);
          return body;
        };
      });
    try {
      const navigations: string[] = [];
      const worker = workerBrowser(async () => {
        const context = await browser.newContext({
          acceptDownloads: false,
          javaScriptEnabled: false,
          serviceWorkers: "block",
        });
        context.on("request", (request) => {
          if (request.isNavigationRequest()) navigations.push(request.url());
        });
        return context;
      });
      const result = await worker.execute(
        {
          assignment_id: "00000000-0000-4000-8000-000000000001",
          task_id: "00000000-0000-4000-8000-000000000002",
          slot: 1,
          kind: "ads.discover",
          version: 2,
          expires_at: "2030-01-01",
          estimated_reward_credits: 0,
          input: {
            url: `${origin}/ad-library/`,
            html: "",
            viewer_allowed: false,
            discovery: { query, platform: "linkedin" },
          },
        },
        AbortSignal.timeout(35_000),
        () => undefined,
        { speed: () => null, charge: async () => undefined },
      );
      if (!("ads" in result)) throw new Error("Expected worker ad records.");
      expect(result.unavailable).toBe(false);
      expect(result.ads.length).toBeGreaterThan(0);
      expect(browser.contexts()).toHaveLength(0);

      const search = searchUrl + "?" + new URLSearchParams({ keyword: query });
      expect(new Set(navigations.filter((url) => url.startsWith(searchUrl)))).toEqual(
        new Set([search]),
      );
      const searchPage = parse(responses.get(search) ?? "");
      const nodes = liveElements(searchPage);
      const canonical = (nodes: Html.Element[]) =>
        nodes
          .filter((node) => node.tagName === "link" && attribute(node, "rel") === "canonical")
          .map((node) => new URL(attribute(node, "href") ?? "", origin).href);
      expect(canonical(nodes)).toEqual([search]);
      const searchForm = nodes.find(
        (node) => node.tagName === "form" && attribute(node, "action") === "/ad-library/search",
      );
      expect(searchForm).toBeDefined();
      expect(
        liveElements(searchForm!).some(
          (node) =>
            node.tagName === "input" &&
            attribute(node, "name") === "keyword" &&
            attribute(node, "value") === query,
        ),
      ).toBe(true);
      const previews = new Map(
        nodes
          .filter((node) => hasClass(node, "ad-preview"))
          .flatMap((preview) =>
            liveElements(preview)
              .filter(
                (node) =>
                  node.tagName === "a" &&
                  attribute(node, "data-tracking-control-name") === "ad_library_view_ad_detail",
              )
              .map(
                (link) => [new URL(attribute(link, "href") ?? "", origin).href, preview] as const,
              ),
          ),
      );
      expect(new Set(result.ads.map((ad) => ad.ad_id)).size).toBe(result.ads.length);
      for (const ad of result.ads) {
        expect(ad.platform).toBe("linkedin");
        expect(ad.ad_id).toMatch(/^[1-9]\d*$/);
        expect(ad.source_url).toBe(origin + "/ad-library/detail/" + ad.ad_id);
        const preview = previews.get(ad.source_url);
        expect(preview).toBeDefined();
        if (ad.image_url) {
          expect(publicAdCreativeImage("linkedin", ad.image_url)).toBe(ad.image_url);
          const details = liveElements(parse(responses.get(ad.source_url) ?? ""));
          const detailImages = canonical(details).includes(ad.source_url)
            ? details
                .filter((node) => hasClass(node, "base-ad-preview-card"))
                .flatMap(creativeImages)
            : [];
          expect([...creativeImages(preview!), ...detailImages]).toContain(ad.image_url);
        }
      }
      if (query === "Airbnb") expect(result.ads.some(({ image_url }) => image_url)).toBe(true);
    } finally {
      await browser.close();
    }
  },
);

it.each([
  ["5k-10k", 5000, 10000],
  ["&lt; 1k", 0, 999],
  ["1.5M+", 1500000, null],
  ["2k-1k", null, null],
] as const)("reads LinkedIn delivery on a canonical detail (%s)", async (range, min, max) => {
  const request = async (url: string) =>
    url.startsWith(searchUrl)
      ? scopedPage(card(123, "CloudTalk", "Ad", "Copy"), "SK")
      : `<link rel="canonical" href="/ad-library/detail/123"><main><div class="base-ad-preview-card"></div>
      <p class="about-ad__availability-duration">Ran from Aug 13, 2025 to Oct 7, 2025</p>
      <div><p>Total Impressions</p><p>${range}</p></div>
      <span class="ad-analytics__country-impressions" aria-label="Slovakia, impressions less than 1%"></span>
      <div><h3>Language</h3><p><span class="ad-targeting__segments">Targeting includes English</span></p></div>
      <div><h3>Industry</h3><p><span class="ad-targeting__segments">Targeting includes Oil and Gas, Food and Beverage Services</span></p></div></main>`;
  expect(await linkedin(request, "CloudTalk", null, "SK")).toMatchObject([
    {
      first_seen: "2025-08-13",
      last_seen: "2025-10-07",
      linkedin_delivery: {
        impressions_min: min,
        impressions_max: max,
        countries: [{ country: "SK", percent: 1, less_than: true }],
        targeting: [
          { category: "Language · includes", values: ["English"] },
          {
            category: "Industry · includes",
            values: ["Oil and Gas", "Food and Beverage Services"],
          },
        ],
      },
    },
  ]);
});

it("ignores spoofed analytics inside the ad and invalid delivery dates", async () => {
  const [result] = await linkedin(
    async (url) =>
      url.startsWith(searchUrl)
        ? publicPage(card(123, "CloudTalk", "Ad"))
        : '<link rel="canonical" href="/ad-library/detail/123"><main><div class="base-ad-preview-card"><div><p>Total Impressions</p><p>5M+</p></div></div><p class="about-ad__availability-duration">Ran from Feb 30, 2025 to Oct 7, 2025</p></main>',
    "CloudTalk",
    null,
  );
  expect(result?.linkedin_delivery).toBeUndefined();
  expect(result?.first_seen).toBeNull();
});

it("retries one timed out LinkedIn detail after processing other ads", async () => {
  const calls: string[] = [];
  const result = await linkedin(
    async (url) => {
      if (url.startsWith(searchUrl))
        return publicPage(card(123, "CloudTalk", "Ad") + card(456, "CloudTalk", "Ad"));
      calls.push(url.split("/").at(-1)!);
      if (calls.length === 1) throw Object.assign(new Error("Timed out"), { name: "TimeoutError" });
      return `<link rel="canonical" href="${url}"><main><div class="base-ad-preview-card"></div><div><p>Total Impressions</p><p>1k-5k</p></div></main>`;
    },
    "CloudTalk",
    null,
  );
  expect(calls).toEqual(["123", "456", "123"]);
  expect(result.map((item) => item.linkedin_delivery?.impressions_min)).toEqual([1000, 1000]);
});
