import * as Schema from "effect/Schema";
import { AdAccessDeniedError } from "./AdBrowser.ts";
import { describe, expect, it, vi } from "vite-plus/test";
import { bookingOperation, bookingQuery, origins, paths, target } from "./AdProviderData.ts";
import { discoverAds, isAdRequestAllowed } from "./AdProviders.ts";
import { WorkerAssignment, AdDiscoveryResult, MAX_AD_DISCOVERY_RESULTS } from "./WorkerProtocol.ts";

const isAdDiscoveryResult = Schema.is(AdDiscoveryResult);

const snapAd = {
  id: "dc07e885-9c20-4c29-9ee3-1265eddc4b74",
  paying_advertiser_name: "Acme Play",
  headline: "Public creative",
  top_snap_media_type: "IMAGE",
  top_snap_media_download_link: "https://cf-st.sc-cdn.net/d/example.jpeg?metadata=true",
  start_date: "2026-02-05T17:00:25.000Z",
  web_view_properties: { url: "https://offers.acme-play.co.uk/deal?token=redacted" },
  impressions_map: { fr: 12 },
};

const snap = (...ads: object[]) =>
  JSON.stringify({
    request_status: "SUCCESS",
    paging: { next_link: ads.length ? "http://127.0.0.1/" : null },
    ad_previews: ads.map((ad_preview) => ({ sub_request_status: "SUCCESS", ad_preview })),
  });

const ms = (value: object[]) => JSON.stringify({ value, "@odata.count": value.length });

const metaAirbnb = {
  ad_archive_id: "1113452178290221",
  page_name: "Airbnb",
  is_active: true,
  start_date: 1796601600,
  end_date: 1797465600,
  snapshot: {
    page_name: "Airbnb",
    display_format: "DPA",
    body: { text: "Book the dream stay. Insure it for peace of mind." },
    title: "airbnb.com",
    link_url: "https://www.airbnb.com/",
    cards: [],
  },
};

function metaPayload(...records: object[]) {
  return {
    require: [
      [
        "ScheduledServerJS",
        "handle",
        null,
        [
          {
            __bbox: {
              require: [
                [
                  "RelayPrefetchedStreamCache",
                  "next",
                  null,
                  [
                    "request",
                    {
                      __bbox: {
                        result: {
                          data: {
                            ad_library_main: {
                              search_results_connection: {
                                edges: records.map((ad) => ({ node: { collated_results: [ad] } })),
                                page_info: { has_next_page: records.length > 0 },
                              },
                            },
                          },
                        },
                      },
                    },
                  ],
                ],
              ],
            },
          },
        ],
      ],
    ],
  };
}

const airbnbApple = {
  adId: "123083531465a2e90cb3b402bbd92202",
  appId: 401626263,
  appName: "Airbnb",
  developerName: "Airbnb, Inc.",
  format: "Icon + Asset Ad",
  firstImpressionDate: "2026-12-07 00:00:00.0",
  countryOrRegion: "FR",
  adAssets: [
    { pictureUrl: "https://badmzstatic.com/image/thumb/invalid" },
    { pictureUrl: "https://other.mzstatic.com/image/thumb/invalid.png" },
    { pictureUrl: "https://is5-ssl.mzstatic.com/image/thumb/invalid.png?tracker=1" },
    { pictureUrl: "https://is5-ssl.mzstatic.com/image/thumb/invalid.png#fragment" },
    { pictureUrl: "https://is5-ssl.mzstatic.com/image/thumb/valid.png" },
  ],
};

describe("desktop public ad discovery", () => {
  it("requires a page-scoped native projection and returns verified Meta monitoring coverage", async () => {
    const pageId = "20531316728";
    const query = {
      platform: "meta",
      query: "Example advertiser",
      country: "FR",
      page_id: pageId,
      exclude_ids: ["12345702"],
    };
    const envelope = (id: string, rows: string) =>
      `<main data-ad-scope-page="${id}" data-ad-scope-country="FR" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="true" data-ad-reported-total="107">${rows}</main>`;
    const card = (archive: string, owner: string) =>
      `<article data-ad-page-id="${owner}" data-ad-active="true" data-ad-cta-text="Shop now" data-ad-cta-link="https://brand.example/"><p>Library ID: ${archive}</p><p>Started running on Feb 28, 2024</p><a href="/profile.php?id=${owner}">Actual advertiser</a></article>`;
    const request = vi.fn(async (_url: string) => envelope(pageId, card("12345701", pageId)));
    const verified = { verifiedNativeMeta: true };
    expect(await discoverAds(query, request)).toMatchObject({
      unavailable: true,
      coverage: "unverified",
    });
    expect(request).not.toHaveBeenCalled();
    const result = await discoverAds(query, request, verified);
    expect(isAdDiscoveryResult(result)).toBe(true);
    expect(result).toMatchObject({
      unavailable: false,
      coverage: "partial",
      stop_reason: "repeated",
      has_more: true,
      reported_total: 107,
      ads: [
        {
          ad_id: "12345701",
          page_id: pageId,
          country: "FR",
          first_seen: "2024-02-28",
          is_active: true,
          cta_text: "Shop now",
          link_url: "https://brand.example/",
        },
      ],
    });
    const requestedUrl = request.mock.calls.at(0)?.[0];
    expect(requestedUrl).toContain(`search_type=page&media_type=all&view_all_page_id=${pageId}`);
    expect(isAdRequestAllowed("meta", requestedUrl!, undefined, "FR", pageId)).toBe(true);
    expect(isAdRequestAllowed("meta", requestedUrl!, undefined, "FR", "20531316729")).toBe(false);
    expect(isAdRequestAllowed("meta", requestedUrl!, undefined, "DE", pageId)).toBe(false);
    for (const html of [
      envelope("20531316729", card("12345701", pageId)),
      envelope(pageId, card("12345701", "20531316729")),
      envelope(pageId, card("12345702", pageId)),
      envelope(pageId, card("12345701", pageId)).replace(
        'scope-country="FR"',
        'scope-country="DE"',
      ),
    ]) {
      expect(await discoverAds(query, async () => html, verified)).toMatchObject({
        unavailable: true,
        coverage: "unverified",
        ads: [],
      });
    }
  });

  it("pins Meta, Google, Apple and Pinterest requests to the explicit market", async () => {
    const metaSearch = target(origins.meta, paths.meta, {
      active_status: "active",
      ad_type: "all",
      country: "SK",
      search_type: "keyword_unordered",
      media_type: "all",
      q: "Airbnb",
    });
    expect(isAdRequestAllowed("meta", metaSearch, undefined, "SK")).toBe(true);
    expect(isAdRequestAllowed("meta", metaSearch, undefined, "FR")).toBe(false);
    expect(isAdRequestAllowed("meta", metaSearch)).toBe(false);
    expect(isAdRequestAllowed("meta", metaSearch + "&country=SK", undefined, "SK")).toBe(false);
    expect(isAdRequestAllowed("meta", metaSearch.replace("SK", "XX"), undefined, "XX")).toBe(false);
    const meta = vi.fn(
      async () => '<article><p>Library ID: 12345001</p><a href="/airbnb/">Airbnb</a></article>',
    );
    expect(
      (await discoverAds({ platform: "meta", query: "Airbnb", country: "SK" }, meta)).ads,
    ).toMatchObject([{ ad_id: "12345001", country: "SK" }]);
    expect(meta).toHaveBeenCalledWith(metaSearch, undefined);
    const preloaded = metaPayload(
      { ...metaAirbnb, country: "US" },
      { ...metaAirbnb, ad_archive_id: "1113452178290222", targeted_or_reached_countries: ["SK"] },
      { ...metaAirbnb, ad_archive_id: "1113452178290223", targeted_or_reached_countries: ["FR"] },
    );
    expect(
      (
        await discoverAds(
          { platform: "meta", query: "Airbnb", country: "SK" },
          async () => `<script type="application/json">${JSON.stringify(preloaded)}</script>`,
        )
      ).ads,
    ).toMatchObject([{ ad_id: "1113452178290222", country: "SK" }]);

    const google = vi.fn(
      async () =>
        `<creative-grid><p class="domain-title">airbnb.com</p>${["FR", "US"]
          .map(
            (region, index) =>
              `<creative-preview><a href="/advertiser/AR15908226811872411649/creative/CR0688880435508491059${index}?region=${region}"></a><p class="advertiser-name">Airbnb</p></creative-preview>`,
          )
          .join("")}</creative-grid>`,
    );
    const googleResult = await discoverAds(
      { platform: "google", query: "airbnb.com", country: "FR" },
      google,
    );
    expect(googleResult.ads).toMatchObject([
      {
        ad_id: "CR06888804355084910590",
        country: "FR",
        source_url: expect.stringMatching(/region=FR$/),
      },
    ]);
    expect(google).toHaveBeenCalledWith(
      "https://adstransparency.google.com/?domain=airbnb.com&region=FR",
      undefined,
    );

    const apple = vi.fn(async (url: string) => {
      expect(new URL(url).searchParams.get("ql")).toContain("countryOrRegion=in=(SK);");
      return JSON.stringify({ data: [airbnbApple, { ...airbnbApple, countryOrRegion: "SK" }] });
    });
    expect(
      (await discoverAds({ platform: "apple", query: "Airbnb", country: "SK" }, apple)).ads,
    ).toMatchObject([{ country: "SK" }]);

    const pinterest = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      const listing = parsed.pathname === paths.pinterest;
      if (listing) expect(parsed.searchParams.get("country")).toBe("FR");
      return JSON.stringify({
        status: "success",
        data: listing
          ? { pin_ids: ["1", "2"] }
          : {
              ad_details: {
                advertiser_names: ["Airbnb"],
                countries: parsed.pathname.endsWith("/1") ? ["France", "Belgium"] : ["Slovakia"],
                pin_data: { title: "Public ad" },
              },
            },
      });
    });
    expect(
      (await discoverAds({ platform: "pinterest", query: "Airbnb", country: "FR" }, pinterest)).ads,
    ).toMatchObject([{ ad_id: "1", country: "FR" }]);
    expect(pinterest).toHaveBeenCalledTimes(3);

    const rejected = vi.fn();
    for (const [platform, country] of [
      ["meta", "sk"],
      ["google", "EU"],
      ["apple", "US"],
      ["pinterest", "GB"],
      ["linkedin", "FR"],
    ]) {
      expect(
        await discoverAds({ platform: platform!, query: "Airbnb", country: country! }, rejected),
      ).toEqual({ ads: [], unavailable: true });
    }
    expect(rejected).not.toHaveBeenCalled();
  });

  it("keeps up to 100 distinct Snapchat creatives from one already-fetched response", async () => {
    const source = Array.from({ length: 120 }, (_, index) => ({
      ...snapAd,
      id: `dc07e885-9c20-4c29-9ee3-${(index + 1).toString().padStart(12, "0")}`,
    }));
    const request = vi.fn(async () => snap(source[0]!, source[0]!, ...source.slice(1)));
    const result = await discoverAds({ platform: "snapchat", query: "Acme Play" }, request);
    expect(result.unavailable).toBe(false);
    expect(request).toHaveBeenCalledTimes(1);
    expect(result.ads.map(({ ad_id }) => ad_id)).toEqual(source.slice(0, 100).map(({ id }) => id));
    expect(MAX_AD_DISCOVERY_RESULTS).toBe(100);
    expect(isAdDiscoveryResult(result)).toBe(true);
    expect(isAdDiscoveryResult({ ...result, ads: [...result.ads, result.ads[0]] })).toBe(false);
  });

  it("searches arbitrary Snap payers and verifies domain searches without fetching the destination", async () => {
    const request = vi.fn(async () =>
      snap(
        {
          ...snapAd,
          id: "dc07e885-9c20-4c29-9ee3-1265eddc4b75",
          web_view_properties: { url: "https://acme-play.co.uk@unrelated.com/" },
        },
        {
          ...snapAd,
          id: "dc07e885-9c20-4c29-9ee3-1265eddc4b76",
          web_view_properties: { url: "https://acme-play.co.uk.unrelated.com/" },
        },
        snapAd,
      ),
    );
    const result = await discoverAds({ platform: "snapchat", query: "acme-play.co.uk" }, request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(`${origins.snapchat}${paths.snapchat}`, {
      paying_advertiser_name: "Acme-play",
    });
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          domain: "offers.acme-play.co.uk",
          advertiser: "Acme Play",
          ad_id: snapAd.id,
          image_url: "https://cf-st.sc-cdn.net/d/example.jpeg",
          provenance: "live",
          country: "FR",
        }),
      ],
    });
    expect(JSON.stringify(result)).not.toContain("token=");
    expect(
      await discoverAds({ platform: "snapchat", query: "Acme Play" }, () =>
        Promise.resolve(snap(snapAd)),
      ),
    ).toMatchObject({ unavailable: false, ads: [{ advertiser: "Acme Play" }] });
    expect(
      await discoverAds({ platform: "snapchat", query: "unlisted.com" }, () =>
        Promise.resolve(snap(snapAd)),
      ),
    ).toEqual({ ads: [], unavailable: true });
  });

  it("matches app and developer IDs against live Apple results and allows only official creative media", async () => {
    const request = vi.fn(async (url: string) => {
      const params = new URL(url).searchParams;
      expect(params.get("ql")).toContain("type==APP;id==401626263;");
      return JSON.stringify({ data: [airbnbApple, { ...airbnbApple, appId: 1 }] });
    });
    const result = await discoverAds({ platform: "apple", query: "Airbnb.com" }, request);
    expect(request).toHaveBeenCalledTimes(1);
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          advertiser: "Airbnb, Inc.",
          domain: "airbnb.com",
          first_seen: "2026-12-07",
          image_url: "https://is5-ssl.mzstatic.com/image/thumb/valid.png",
        }),
      ],
    });
  });

  it("matches Microsoft accounts and keeps verified records through throttling", async () => {
    const request = vi.fn(async (url: string) => {
      const parsed = new URL(url);
      if (parsed.pathname === paths.microsoftAdvertisers)
        return ms([
          { AdvertiserId: 4295002356, AdvertiserName: "Airbnb, Inc." },
          { AdvertiserId: 13579, AdvertiserName: "Airbnb Ireland" },
          { AdvertiserId: 45, AdvertiserName: "Unrelated" },
        ]);
      if (parsed.searchParams.get("advertiserId") === "13579") throw new Error("429");
      return ms([
        {
          AdId: 80951551443968,
          AdvertiserId: 4295002356,
          AdvertiserName: "Airbnb, Inc.",
          Title: "Book a stay",
          DestinationUrl: "https://rooms.airbnb.com/",
        },
      ]);
    });
    expect(await discoverAds({ platform: "microsoft", query: "Airbnb" }, request)).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          advertiser: "Airbnb, Inc.",
          domain: "rooms.airbnb.com",
          ad_id: "80951551443968",
        }),
      ],
    });
    expect(request).toHaveBeenCalledTimes(3);
  });

  it.each(["empty", "unavailable", "unverified", "no creatives"])(
    "uses the Microsoft creative keyword search when the advertiser search is %s",
    async (accounts) => {
      const request = vi.fn(async (url: string) => {
        const parsed = new URL(url);
        if (parsed.pathname === paths.microsoftAdvertisers) {
          if (accounts === "unavailable") throw new Error("429");
          if (accounts === "unverified")
            return ms([{ AdvertiserId: 7, AdvertiserName: "Other company" }]);
          if (accounts === "no creatives")
            return ms([{ AdvertiserId: 7, AdvertiserName: "Help Desk Inc." }]);
          return ms([]);
        }
        if (parsed.searchParams.has("advertiserId")) return ms([]);
        expect(parsed.searchParams.get("searchText")).toBe("help desk");
        expect(parsed.searchParams.get("top")).toBe("12");
        return ms([
          { AdId: 41, AdvertiserName: "Acme Support", Title: "Improve your help desk" },
          { AdId: 42, AdvertiserName: "Studio Cloud", Description: "Free Help-Desk tools" },
          { AdId: 43, AdvertiserName: "Help Desk Services", Title: "Working remotely" },
          {
            AdId: 44,
            AdvertiserName: "Unrelated",
            Title: "We help desktop users",
            Description: "One desktop app",
          },
          { AdId: 45, AdvertiserName: "Unrelated", Title: "A desk that can help" },
        ]);
      });
      const result = await discoverAds({ platform: "microsoft", query: "help desk" }, request);
      expect(result.unavailable).toBe(false);
      expect(result.ads.map(({ ad_id }) => ad_id)).toEqual(["41", "42", "43"]);
      expect(request).toHaveBeenCalledTimes(accounts === "no creatives" ? 3 : 2);
    },
  );

  it.each([false, true])(
    "stops Microsoft after the first denied request (account found: %s)",
    async (hasAccounts) => {
      const request = vi.fn(async (url: string) => {
        if (hasAccounts && new URL(url).pathname === paths.microsoftAdvertisers)
          return ms([
            { AdvertiserId: 7, AdvertiserName: "Help Desk Inc." },
            { AdvertiserId: 8, AdvertiserName: "Help Desk Partners" },
          ]);
        throw new AdAccessDeniedError();
      });
      expect(await discoverAds({ platform: "microsoft", query: "help desk" }, request)).toEqual({
        ads: [],
        unavailable: true,
        reason: "access_denied",
      });
      expect(request).toHaveBeenCalledTimes(hasAccounts ? 2 : 1);
    },
  );

  it("separates Microsoft keyword zero results from invalid or irrelevant records", async () => {
    for (const [response, unavailable] of [
      [ms([]), false],
      ['{"value":[]}', true],
      [ms([{ AdId: 44, AdvertiserName: "Other", Title: "Help desktop apps" }]), true],
    ] as const) {
      const request = vi.fn(async (url: string) => {
        if (new URL(url).pathname === paths.microsoftAdvertisers) return ms([]);
        return response;
      });
      expect(await discoverAds({ platform: "microsoft", query: "help desk" }, request)).toEqual({
        ads: [],
        unavailable,
      });
      expect(request).toHaveBeenCalledTimes(2);
    }
  });

  it("validates Pinterest IDs, truncates to five sequential requests, and verifies creatives", async () => {
    let inProgress = false;
    const request = vi.fn(async (url: string) => {
      expect(inProgress).toBe(false);
      inProgress = true;
      await Promise.resolve();
      inProgress = false;
      const pathname = new URL(url).pathname;
      return JSON.stringify({
        status: "success",
        data:
          pathname === paths.pinterest
            ? { pin_ids_with_metadata: ["1", "2", "3", "4", "5"].map((pin_id) => ({ pin_id })) }
            : {
                ad_details: {
                  advertiser_names: ["Airbnb"],
                  countries: ["FR"],
                  start_date: "2026-11-22",
                  pin_data: {
                    title: "Celebrate beautifully.",
                    image_link: pathname.endsWith("/1")
                      ? "https://i.pinimg.com/originals/ab/cd/ef/0123456789abcdef0123456789abcdef.jpg"
                      : "https://i.pinimg.com/originals/ab/cd/ef/0123456789abcdef0123456789abcdef.jpg?trace=private",
                  },
                },
              },
      });
    });
    const result = await discoverAds({ platform: "pinterest", query: "Airbnb" }, request);
    expect(result.unavailable).toBe(false);
    expect(result.ads.map((entry) => entry.ad_id)).toEqual(["1", "2", "3", "4"]);
    expect(result.ads[0]).toMatchObject({
      image_url: "https://i.pinimg.com/originals/ab/cd/ef/0123456789abcdef0123456789abcdef.jpg",
      first_seen: "2026-11-22",
      source_url: "https://ads.pinterest.com/ads-repository/1/",
    });
    expect(result.ads.slice(1).map(({ image_url }) => image_url)).toEqual([null, null, null]);
    expect(request).toHaveBeenCalledTimes(5);
    expect(
      await discoverAds({ platform: "pinterest", query: "Airbnb" }, () =>
        Promise.resolve(JSON.stringify({ status: "success", data: { pin_ids: ["../data"] } })),
      ),
    ).toEqual({ ads: [], unavailable: true });
  });

  it("requires a valid Pinterest pin list before reporting zero results", async () => {
    for (const [data, unavailable] of [
      [{}, true],
      [{ pin_ids_with_metadata: [null] }, true],
      [{ pin_ids_with_metadata: [] }, false],
    ] as const) {
      expect(
        await discoverAds({ platform: "pinterest", query: "Airbnb" }, () =>
          Promise.resolve(JSON.stringify({ status: "success", data })),
        ),
      ).toEqual({ ads: [], unavailable });
    }
  });

  it("sends fixed read-only Booking operations and returns traceable official results", async () => {
    const request = vi.fn(async (url: string, body?: object) => {
      expect(isAdRequestAllowed("booking", url, body)).toBe(true);
      return JSON.stringify({
        data: {
          searchAdvertisement: {
            resultsCount: 1,
            items: [
              {
                id: "ab24a665-25d0-446c-bc3b-79d43ce7b669",
                legalEntity: "Hilton",
                adName: "Hilton Aberdeen TECA",
                dateStarted: "2026-08-17",
              },
            ],
          },
        },
      });
    });
    const result = await discoverAds({ platform: "booking", query: "Hilton" }, request);
    expect(request).toHaveBeenCalledTimes(2);
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          advertiser: "Hilton",
          first_seen: "2026-08-17",
          source_url: expect.stringContaining("ad_name=Hilton+Aberdeen+TECA"),
        }),
      ],
    });
  });

  it("only imports approved image attributes from a verified Meta creative card", async () => {
    const host = "scontent.fbts6-1.fna.fbcdn.net";
    const source = `https://${host}/v/t39.30808-6/123_456_789_n.jpg?_nc_ht=${host}&oh=signed_value&oe=ABCDEF12`;
    const tag = (value: string) =>
      `<img data-ad-preview-image="${value.replaceAll("&", "&amp;")}">`;
    const variations = [
      { id: 12345001, media: tag(source) },
      { id: 12345002, media: tag(source + "&oh=duplicate") },
      { id: 12345003, media: tag(source.replace("_nc_ht=", "_nc_ht=wrong.")) },
      { id: 12345004, media: tag(source.replace(host, host + ".example")) },
      { id: 12345005, media: tag(source.replace("https://", "https://user@")) },
      { id: 12345006, media: tag(source.replace("_n.jpg", "_n.png")) },
      { id: 12345007, media: tag(source.replace("signed_value", "%3C")) },
      { id: 12345008, media: tag(source.replace("oe=ABCDEF12", "oe=invalid")) },
      { id: 12345009, media: tag(source.replace("https://", "http://")) },
      { id: 12345010, media: tag(source + "#fragment") },
      { id: 12345011, media: tag(source.replace("/v/", ":443/v/")) },
      { id: 12345012, media: tag(source.replace("oh=signed_value", "unknown=value")) },
      { id: 12345013, media: `<img src="${source.replaceAll("&", "&amp;")}">` },
    ];
    const request = vi.fn(
      async () =>
        `<main>${variations
          .map(
            ({ id, media }) =>
              `<article><p>Library ID: ${id}</p><a href="/airbnb/">Airbnb</a>${media}</article>`,
          )
          .join("")}</main>`,
    );
    const result = await discoverAds({ platform: "meta", query: "Airbnb" }, request);
    expect(result.ads.map(({ image_url }) => image_url)).toEqual([source, ...Array(12).fill(null)]);
    expect(result.ads[0]?.format).toBe("image");
    expect(request).toHaveBeenCalledOnce();
  });

  it("reads only verifiable public Meta HTML and ignores hidden or unrelated cards", async () => {
    const request = vi.fn(() =>
      Promise.resolve(`<main>
      <article><a href="/marriott">Marriott</a><a href="/ads/library/?id=12345678">View ad</a><a href="https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.marriott.com%2Foffer%3Ftoken%3Dsecret">Official site</a><div>Started running on Dec 7, 2026</div><div style="white-space: pre-wrap">Book your next stay.</div><video></video></article>
      <article hidden><a href="/marriott">Marriott</a><div>Library ID: 99999999</div></article>
      <article><a href="/another">Another group</a><div>Library ID: 76543210</div><div style="white-space: pre-wrap">Find rooms near marriott.com.</div></article></main>`),
    );
    const result = await discoverAds({ platform: "meta", query: "marriott.com" }, request);
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          advertiser: "Marriott",
          domain: "marriott.com",
          ad_id: "12345678",
          first_seen: "2026-12-07",
          format: "video",
          title: "Book your next stay.",
          text: "Book your next stay.",
        }),
      ],
    });
    expect(JSON.stringify(result)).not.toContain("secret");
    expect(
      await discoverAds({ platform: "meta", query: "Marriott" }, () =>
        Promise.resolve("<p>No ads match your search</p>"),
      ),
    ).toEqual({ ads: [], unavailable: false });
    expect(
      await discoverAds({ platform: "meta", query: "Marriott" }, () =>
        Promise.resolve("<p>Log in to continue</p>"),
      ),
    ).toEqual({ ads: [], unavailable: true });
    expect(
      await discoverAds({ platform: "meta", query: "marriott.com" }, () =>
        Promise.resolve(`<section>
          <div role="article"><span>Library ID: 12345678</span></div>
          <div role="article"><a href="/marriott">Marriott</a><a href="https://www.marriott.com/">Official site</a></div>
        </section>`),
      ),
    ).toEqual({ ads: [], unavailable: true });
  });

  it("keeps a visible Airbnb keyword result whose sponsor links to Airbnb", async () => {
    const request = async () => `<main>
      <article><span>Library ID: 315137118208088</span><div>Started running on Feb 28, 2024</div><a href="/ubudzenriverhouse/">Ubud Zen River House</a><video></video><a role="button" href="https://www.airbnb.com/rooms/123">WWW.AIRBNB.COM · Book now</a></article>
      <article><span>Library ID: 315137118208089</span><a href="/another/">Another hotel</a><a href="https://airbnb.com.example.org/offer">Book now</a></article>
      <article><span>Library ID: 315137118208090</span><a href="/another/">Another hotel</a><a href="https://airbnb-listings.com/offer">Book now</a></article>
      <article><span>Library ID: 315137118208091</span><a href="/another/">Another hotel</a><p>WWW.AIRBNB.COM</p></article>
      <article><span>Library ID: 315137118208092</span><a href="/another/">Another hotel</a><a href="https://airbnb.github.io/offer">Book now</a></article>
    </main>`;
    const result = await discoverAds({ platform: "meta", query: "Airbnb" }, request);
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          ad_id: "315137118208088",
          advertiser: "Ubud Zen River House",
          domain: "airbnb.com",
          format: "video",
          first_seen: "2024-02-28",
        }),
      ],
    });
  });

  it("matches all whole keywords in one visible Meta creative regardless of order", async () => {
    const request = vi.fn(
      async () => `<main>
      <nav>Help Desk</nav><input value="help desk">
      <article><span>Library ID: 12345001</span><a href="/acme/">Acme Support</a><p data-ad-preview="message">Run your HELP‑DESK from one place.</p></article>
      <article><span>Library ID: 12345002</span><a href="/acme/">Acme Support</a><p data-ad-preview="message">For help desks</p></article>
      <article><span>Library ID: 12345003</span><a href="/acme/">Acme Support</a><p data-ad-preview="message" hidden>Your help desk in one place.</p></article>
      <article><span>Library ID: 12345004</span><a href="/acme/">Acme Support</a><p data-ad-preview="message">Help desk</p></article>
      <article><span>Library ID: 12345005</span><a href="/acme/">Acme Support</a><p>Browse help desk results</p></article>
      <article><span>Library ID: 12345006</span><a href="/acme/">Acme Support</a><p data-ad-preview="message">At your desk, get help instantly</p></article>
    </main>`,
    );
    expect(await discoverAds({ platform: "meta", query: "help desk" }, request)).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          advertiser: "Acme Support",
          ad_id: "12345001",
          text: "Run your HELP‑DESK from one place.",
        }),
        expect.objectContaining({ ad_id: "12345006", text: "At your desk, get help instantly" }),
      ],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("trusts evidence from the verified native Meta search only for keyword cards", async () => {
    const host = "scontent.fbts6-1.fna.fbcdn.net";
    const preview = `https://${host}/v/t39.30808-6/123_456_789_n.jpg?_nc_ht=${host}&oh=signed_value&oe=ABCDEF12`;
    const image = (url: string) => `<img data-ad-preview-image="${url.replaceAll("&", "&amp;")}">`;
    const card = (id: number, date: string, copy: string, extra = "") =>
      `<article><p>Library ID: ${id}</p><p>${date}</p><a href="/acme/">Acme Support Team</a><p data-ad-preview="message">${copy}</p>${extra}<a href="https://acme.example.org/">Visit website</a></article>`;
    const date = "Started running on Mar 1, 2026";
    const request = async () =>
      [
        card(12345001, date, "A simpler way to manage every customer request"),
        card(12345002, date, "", image(preview)),
        card(12345003, "", "Manage your customer requests from anywhere"),
        card(
          12345004,
          "Started running on Feb 30, 2026",
          "Manage your customer requests from anywhere",
        ),
        card(12345005, date, "Help desk"),
        card(12345006, date, "{{product.name}} – Buy the best supplies today"),
        card(12345007, date, "", image(preview.replace("oe=", "next="))),
        card(
          12345008,
          date,
          "A simpler way to manage every customer request",
          '<a href="/other/">Other Agency</a>',
        ),
        card(12345009, "", "These tools help you work from your desk"),
        card(12345010, date, "Acme Support Team"),
        card(12345011, date, "See ad details"),
      ].join("");
    const query = { platform: "meta", query: "help desk" };
    const options = { verifiedNativeMeta: true };
    const ordinary = await discoverAds(query, request);
    expect(ordinary.ads.map((ad) => ad.ad_id)).toEqual(["12345009"]);
    const native = await discoverAds(query, request, options);
    expect(native.unavailable).toBe(false);
    expect(native.ads.map((ad) => ad.ad_id)).toEqual(["12345001", "12345002", "12345009"]);
    expect(native.ads[1]?.image_url).toBe(preview);
    expect(await discoverAds({ platform: "meta", query: "acme.com" }, request, options)).toEqual({
      ads: [],
      unavailable: true,
    });
    const preload = async () =>
      `<script type="application/json">${JSON.stringify(metaPayload(metaAirbnb))}</script>`;
    expect(await discoverAds(query, preload, options)).toEqual({ ads: [], unavailable: true });
  });

  it("uses bounded visible Meta copy or distinguishes copyless creatives by format and ID", async () => {
    const copy = `${"a".repeat(94)}🌎 Continue reading the original visible ad copy.`;
    const request = vi.fn(() =>
      Promise.resolve(`<main>
        <article><span>Library ID: 1113452178290221</span><a href="/airbnb/">Airbnb</a><video></video><span data-ad-preview="message">${copy}</span></article>
        <article><span>Library ID: 1113452178290222</span><a href="/airbnb/">Airbnb</a><video></video><img></article>
        <article><span>Library ID: 1113452178290223</span><a href="/airbnb/">Airbnb</a><img></article>
        <article><span>Library ID: 1113452178290224</span><a href="/airbnb/">Airbnb</a><img src="https://images.example.com/avatar.jpg" alt="Advertiser profile"></article>
      </main>`),
    );
    const result = await discoverAds({ platform: "meta", query: "Airbnb" }, request);
    expect(result).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({ title: `${"a".repeat(94)}…`, format: "video", text: copy }),
        expect.objectContaining({
          title: "Airbnb · Video ad 1113452178290222",
          format: "video",
          text: null,
          image_url: null,
        }),
        expect.objectContaining({
          title: "Airbnb · Image ad 1113452178290223",
          format: "image",
          text: null,
          image_url: null,
        }),
        expect.objectContaining({
          title: "Airbnb · Ad 1113452178290224",
          format: "ad",
          text: null,
          image_url: null,
        }),
      ],
    });
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("uses verified Meta public search preload records and ignores unrelated, duplicated and inactive ads", async () => {
    const sameAdWithIncorrectCopy = {
      ...metaAirbnb,
      snapshot: { ...metaAirbnb.snapshot, body: { text: "Repeated copy" } },
    };
    const unrelated = {
      ...metaAirbnb,
      ad_archive_id: "1113452178290222",
      page_name: "Unrelated brand",
      snapshot: {
        page_name: "Unrelated brand",
        body: { text: "Your next getaway starts here" },
        link_url: "https://notairbnb.com/",
      },
    };
    const inactive = { ...metaAirbnb, ad_archive_id: "1113452178290223", is_active: false };
    const request = vi.fn(
      async () =>
        `<main>Results</main><script type="application/json" data-sjs>${JSON.stringify(
          metaPayload(unrelated, metaAirbnb, sameAdWithIncorrectCopy, inactive),
        )}</script>`,
    );

    const expected = {
      unavailable: false,
      ads: [
        expect.objectContaining({
          ad_id: "1113452178290221",
          advertiser: "Airbnb",
          title: "airbnb.com",
          first_seen: "2026-12-07",
          last_seen: null,
          format: "dynamic",
          domain: "airbnb.com",
          text: "Book the dream stay. Insure it for peace of mind.",
          source_url: "https://www.facebook.com/ads/library/?id=1113452178290221",
        }),
      ],
    };
    expect(await discoverAds({ platform: "meta", query: "Airbnb" }, request)).toEqual(expected);
    expect(await discoverAds({ platform: "meta", query: "airbnb.com" }, request)).toEqual(expected);
    expect(request).toHaveBeenCalledTimes(2);
  });

  it("matches a Meta keyword in the public preload body or in a specific carousel title", async () => {
    const body = {
      ...metaAirbnb,
      snapshot: { ...metaAirbnb.snapshot, body: { text: "A help desk for hosts." } },
    };
    const carousel = {
      ...metaAirbnb,
      ad_archive_id: "1113452178290222",
      snapshot: {
        ...metaAirbnb.snapshot,
        cards: [
          { title: "Room booking", body: { text: "Find your next stay." } },
          { title: "A better help desk", body: { text: "Manage your requests." } },
        ],
      },
    };
    const unrelated = {
      ...metaAirbnb,
      ad_archive_id: "1113452178290223",
      snapshot: {
        ...metaAirbnb.snapshot,
        body: { text: "Help desk" },
        caption: "A better help desk",
      },
    };
    const request = async () =>
      `<script type="application/json">${JSON.stringify(metaPayload(body, carousel, unrelated))}</script>`;
    expect(await discoverAds({ platform: "meta", query: "help desk" }, request)).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({ ad_id: body.ad_archive_id, text: "A help desk for hosts." }),
        expect.objectContaining({
          ad_id: carousel.ad_archive_id,
          title: "A better help desk",
          text: "Manage your requests.",
        }),
      ],
    });
  });

  it("keeps Meta carousel copy with its own destination and rejects data outside the public search connection", async () => {
    const carousel = {
      ...metaAirbnb,
      snapshot: {
        ...metaAirbnb.snapshot,
        title: "Other destination",
        link_url: "https://example.com/",
        cards: [
          { title: "Other card", body: { text: "Other copy" }, link_url: "https://notairbnb.com/" },
          {
            title: "Verified card",
            body: { text: "Get there quicker with the new Airbnb app." },
            link_url: "https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.airbnb.com%2Foffers",
          },
        ],
      },
    };
    const fixture = (payload: object) => () =>
      Promise.resolve(`<script type="application/json">${JSON.stringify(payload)}</script>`);
    expect(
      await discoverAds({ platform: "meta", query: "airbnb.com" }, fixture(metaPayload(carousel))),
    ).toEqual({
      unavailable: false,
      ads: [
        expect.objectContaining({
          title: "Verified card",
          text: "Get there quicker with the new Airbnb app.",
          domain: "airbnb.com",
        }),
      ],
    });
    expect(
      await discoverAds(
        { platform: "meta", query: "airbnb.com" },
        fixture({ unrelated: metaPayload(carousel) }),
      ),
    ).toEqual({ ads: [], unavailable: true });
    expect(
      await discoverAds({ platform: "meta", query: "airbnb.com" }, fixture(metaPayload())),
    ).toEqual({ ads: [], unavailable: false });
  });

  it("attempts one public Google page and reports the client-rendered shell unavailable", async () => {
    const request = vi.fn(() =>
      Promise.resolve('<html><script>window.launch()</script><main id="app"></main></html>'),
    );
    expect(await discoverAds({ platform: "google", query: "airbnb.com" }, request)).toEqual({
      ads: [],
      unavailable: true,
    });
    expect(request).toHaveBeenCalledTimes(1);
    expect(request).toHaveBeenCalledWith(
      "https://adstransparency.google.com/?domain=airbnb.com&region=US",
      undefined,
    );
  });

  it("distinguishes confirmed empty ads from malformed, blocked or unsupported sources", async () => {
    expect(
      await discoverAds({ platform: "snapchat", query: "Unlisted Company" }, () =>
        Promise.resolve(snap()),
      ),
    ).toEqual({ ads: [], unavailable: false });
    for (const response of [
      "<html>Access denied</html>",
      "{}",
      JSON.stringify({
        request_status: "SUCCESS",
        ad_previews: [{ sub_request_status: "FAILED" }],
      }),
    ]) {
      expect(
        await discoverAds({ platform: "snapchat", query: "Airbnb" }, () =>
          Promise.resolve(response),
        ),
      ).toEqual({ ads: [], unavailable: true });
    }
    const request = vi.fn();
    expect(await discoverAds({ platform: "temu", query: "Airbnb" }, request)).toEqual({
      ads: [],
      unavailable: true,
    });
    expect(
      await discoverAds({ platform: "snapchat", query: "https://127.0.0.1" }, request),
    ).toEqual({ ads: [], unavailable: true });
    expect(request).not.toHaveBeenCalled();
  });

  it("rejects unsafe URLs, unlisted parameters, mismatched methods and arbitrary GraphQL", () => {
    const valid = target(origins.microsoft, paths.microsoftAdvertisers, {
      searchText: "Airbnb",
      top: "3",
    });
    expect(isAdRequestAllowed("microsoft", valid)).toBe(true);
    expect(isAdRequestAllowed("apple", valid)).toBe(false);
    expect(isAdRequestAllowed("microsoft", valid, {})).toBe(false);
    for (const rejected of [
      valid.replace("https://", "http://"),
      valid.replace(".com/", ".com:443/"),
      valid.replace("https://", "https://secret@"),
      valid.replace("/api/", "/x/%2e%2e/api/"),
      `${valid}&top=100`,
      `${valid}&secret=1`,
      `${valid}#`,
      "https://169.254.169.254/api/v1/Advertisers",
      "https://adlibrary.api.bingads.microsoft.com.example.com/api/v1/Advertisers",
    ])
      expect(isAdRequestAllowed("microsoft", rejected)).toBe(false);
    const bookingUrl = `${origins.booking}${paths.booking}`;
    const body = {
      operationName: bookingOperation,
      query: bookingQuery,
      variables: {
        input: { dateFrom: "2026-11-17", dateTo: "2026-12-16", page: 1, legalEntity: "Hilton" },
      },
    };
    expect(isAdRequestAllowed("booking", bookingUrl, body)).toBe(true);
    expect(
      isAdRequestAllowed("booking", bookingUrl, { ...body, query: "mutation { write }" }),
    ).toBe(false);
    expect(isAdRequestAllowed("booking", bookingUrl)).toBe(false);
  });
});

it("admits a monthly private v5 scope only and verifies overlapping inactive projections", async () => {
  const page_id = "20531316728";
  const discovery = {
    platform: "meta",
    query: "Example advertiser",
    country: "FR",
    page_id,
    start_date: "2026-12-01",
    end_date: "2026-12-31",
  };
  const assignment = {
    assignment_id: snapAd.id,
    task_id: "7ac45c4f-4f69-4d34-a999-99011d2059ff",
    slot: 1,
    kind: "ads.discover",
    version: 5,
    estimated_reward_credits: 0,
    expires_at: "2027-01-03",
    input: { url: "https://www.facebook.com/ads/library/", html: "", discovery },
  };
  const valid = Schema.is(WorkerAssignment);
  expect(valid(assignment)).toBe(true);
  expect(valid({ ...assignment, task_id: assignment.assignment_id })).toBe(false);
  expect(valid({ ...assignment, version: 4 })).toBe(false);
  expect(valid({ ...assignment, estimated_reward_credits: 1 })).toBe(false);
  for (const patch of [
    { start_date: undefined },
    { end_date: undefined },
    { start_date: "2026-12-00" },
    { start_date: "2026-11-30" },
    { end_date: "2026-12-32" },
    { start_date: "2026-12-05", end_date: "2026-12-03" },
    { page_id: undefined },
  ])
    expect(
      valid({
        ...assignment,
        input: { ...assignment.input, discovery: { ...discovery, ...patch } },
      }),
    ).toBe(false);
  const card = (id: string, last: string) =>
    `<article data-ad-page-id="${page_id}" data-ad-active="false" data-ad-first="2026-10-12" data-ad-last="${last}"><p>Library ID: ${id}</p><a href="/profile.php?id=${page_id}">Actual advertiser</a></article>`;
  const request = vi.fn(
    async (_url: string) =>
      `<main data-ad-scope-page="${page_id}" data-ad-scope-country="FR" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="false">${card("12345701", "2026-12-01")}${card("12345702", "2026-11-30")}</main>`,
  );
  const result = await discoverAds(discovery, request, { verifiedNativeMeta: true });
  const url = request.mock.calls[0]![0];
  expect(new URL(url).searchParams.get("active_status")).toBe("all");
  expect(new URL(url).searchParams.get("start_date[min]")).toBe("2026-12-01");
  expect(new URL(url).searchParams.get("start_date[max]")).toBe("2027-01-01");
  expect(isAdRequestAllowed("meta", url, undefined, "FR", page_id)).toBe(false);
  expect(
    isAdRequestAllowed("meta", url, undefined, "FR", page_id, "2026-12-02", "2026-12-31"),
  ).toBe(false);
  expect(result).toMatchObject({
    coverage: "partial",
    ads: [
      { ad_id: "12345701", first_seen: "2026-10-12", last_seen: "2026-12-01", is_active: false },
    ],
  });
  expect(isAdDiscoveryResult(result)).toBe(true);
});

it("accepts private v6 Meta assignments and binds advertiser IDs to their search mode", () => {
  const valid = Schema.is(WorkerAssignment);
  const assignment = (search_mode: string, page_id?: string) => ({
    assignment_id: snapAd.id,
    task_id: "7ac45c4f-4f69-4d34-a999-99011d2059ff",
    slot: 1,
    kind: "ads.discover",
    version: 6,
    estimated_reward_credits: 0,
    expires_at: "2027-01-03",
    input: {
      url: "https://www.facebook.com/ads/library/",
      html: "",
      discovery: {
        platform: "meta",
        query: "Airbnb",
        country: "FR",
        search_mode,
        ...(page_id ? { page_id } : {}),
      },
    },
  });
  for (const value of [
    assignment("exact"),
    assignment("advertiser", "20531316728"),
    assignment("domain"),
  ]) {
    expect(valid(value)).toBe(true);
    expect(valid({ ...value, version: 3 })).toBe(false);
    expect(valid({ ...value, estimated_reward_credits: 1 })).toBe(false);
  }
  expect(valid(assignment("advertiser"))).toBe(false);
  expect(valid(assignment("exact", "20531316728"))).toBe(false);
});

it("returns visible details and trustworthy coverage for scoped searches only", async () => {
  const video = "https://video.xx.fbcdn.net/v/t42/123.mp4?oh=signed&oe=ABCDEF12";
  const page_id = "20531316728";
  const card = `<article data-ad-page-id="${page_id}" data-ad-cta-text="Visit" data-ad-cta-link="https://www.airbnb.com/products/summer" data-ad-video="${video.replace("&", "&amp;")}" data-ad-eu-reach="150" data-ad-market-reach="0"><p>Library ID: 12345701</p><a href="/profile.php?id=${page_id}">Airbnb</a><a href="https://www.airbnb.com/">Visit</a><video></video></article>`;
  const envelope = (contents: string) =>
    `<main data-ad-scope-keyword="true" data-ad-scope-country="FR" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-reported-total="2" data-ad-has-more="true">${contents}</main>`;
  const verified = { verifiedNativeMeta: true };
  const base = { platform: "meta", country: "FR", query: "Airbnb" };
  const request = vi.fn(async (_url: string) => envelope(card));
  const exact = await discoverAds({ ...base, search_mode: "exact" }, request, verified);
  expect(request.mock.calls[0]?.[0]).toContain("search_type=keyword_exact_phrase");
  expect(isAdDiscoveryResult(exact)).toBe(true);
  expect(exact).toMatchObject({
    ads: [
      {
        page_id,
        video_url: video,
        eu_total_reach: 150,
        country_reach: 0,
        cta_text: "Visit",
        link_url: "https://www.airbnb.com/products/summer",
      },
    ],
    coverage: "partial",
    stop_reason: "repeated",
    has_more: true,
    reported_total: 2,
  });
  const legacy = await discoverAds(base, request, verified);
  expect(legacy).not.toHaveProperty("coverage");
  expect(legacy.ads[0]).not.toHaveProperty("video_url");
  const market = await discoverAds(
    { ...base, query: "airbnb.com", search_mode: "domain" },
    request,
    verified,
  );
  expect(market.ads).toHaveLength(1);
  const advertiser = await discoverAds(
    { ...base, page_id, search_mode: "advertiser" },
    async () =>
      envelope(card).replace('data-ad-scope-keyword="true"', `data-ad-scope-page="${page_id}"`),
    verified,
  );
  expect(advertiser.ads[0]).toMatchObject({
    domain: "airbnb.com",
    page_id,
    video_url: video,
    country_reach: 0,
  });
  for (const unsafe of [
    "video.xx.fbcdn.net.attacker.com",
    "user@video.xx.fbcdn.net",
    "video.xx.fbcdn.net:8443",
  ]) {
    const bad = await discoverAds(
      { ...base, include_details: true },
      async () =>
        envelope(
          card
            .replace("video.xx.fbcdn.net", unsafe)
            .replace('market-reach="0"', 'market-reach="-1"'),
        ),
      verified,
    );
    expect(bad.ads[0]).not.toHaveProperty("video_url");
    expect(bad.ads[0]).not.toHaveProperty("country_reach");
  }
});

it("checks per-market demographic sums independently of the estimated EU total", async () => {
  const page_id = "103519821297613";
  const read = async (market: string, ages: string) =>
    discoverAds(
      { query: "Puella", platform: "meta", country: "SK", page_id, include_details: true },
      async () =>
        `<main data-ad-scope-page="${page_id}" data-ad-scope-country="SK" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="false"><article data-ad-page-id="${page_id}" data-ad-eu-reach="397298" data-ad-market-reach="399533" data-ad-market="${market}" data-ad-ages="${ages}"><p>Library ID: 12345701</p><a href="/profile.php?id=${page_id}">Puella</a></article></main>`,
      { verifiedNativeMeta: true },
    );
  const ages = "unknown:2:8:45;65+:99323:300000:155";
  const result = await read("SK", ages);
  expect(isAdDiscoveryResult(result)).toBe(true);
  expect(result.ads[0]).toMatchObject({
    eu_total_reach: 397298,
    country_reach: 399533,
    age_country_gender_reach_breakdown: [
      {
        country: "SK",
        age_gender_breakdowns: [
          { age_range: "unknown", male: 2, female: 8, unknown: 45 },
          { age_range: "65+", male: 99323, female: 300000, unknown: 155 },
        ],
      },
    ],
  });
  for (const [market, values] of [
    ["FR", ages],
    ["SK", ages + ";65+:0:0:0"],
    ["SK", "65+:1:1:2"],
  ] as const) {
    expect((await read(market, values)).ads[0]).not.toHaveProperty(
      "age_country_gender_reach_breakdown",
    );
  }
});

it("restricts active partitions to private v7 Page assignments and verifies inclusive launch dates", async () => {
  const page_id = "103519821297613";
  const discovery = {
    platform: "meta",
    query: "Puella",
    country: "SK",
    page_id,
    active_from: "2023-12-30",
    active_until: "2024-02-29",
  };
  const valid = Schema.is(WorkerAssignment);
  const input = { url: "https://www.facebook.com/ads/library/", html: "", discovery };
  const assignment = {
    assignment_id: snapAd.id,
    task_id: "7ac45c4f-4f69-4d34-a999-99011d2059ff",
    slot: 1,
    kind: "ads.discover",
    version: 7,
    estimated_reward_credits: 0,
    expires_at: "2027-01-03",
    input,
  };
  expect(valid(assignment)).toBe(true);
  expect(valid({ ...assignment, version: 4 })).toBe(false);
  expect(valid({ ...assignment, estimated_reward_credits: 1 })).toBe(false);
  for (const patch of [
    { active_from: "1999-12-31" },
    { active_until: "9999-12-31" },
    { active_until: "2024-02-30" },
    { active_until: undefined },
    { active_until: "2023-12-01" },
    { start_date: "2024-01-01", end_date: "2024-01-15" },
    { search_mode: "advertiser" },
    { page_id: undefined },
    { country: undefined },
    { platform: "apple" },
  ])
    expect(
      valid({ ...assignment, input: { ...input, discovery: { ...discovery, ...patch } } }),
    ).toBe(false);
  const cards = ["2023-12-29", "2023-12-30", "2024-02-29", "2024-03-01", "2024-02-28"]
    .map(
      (date, index) =>
        `<article data-ad-page-id="${page_id}" data-ad-active="${index !== 4}" data-ad-first="${date}"><p>Library ID: 1234570${index}</p><a href="/profile.php?id=${page_id}">Puella</a></article>`,
    )
    .join("");
  const request = vi.fn(
    async (_url: string) =>
      `<main data-ad-scope-page="${page_id}" data-ad-scope-country="SK" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="false">${cards}</main>`,
  );
  const result = await discoverAds(discovery, request, { verifiedNativeMeta: true });
  const url = request.mock.calls[0]![0];
  expect(url).toContain("active_status=active");
  expect(new URL(url).searchParams.get("sort_data[mode]")).toBe("relevancy_monthly_grouped");
  expect(new URL(url).searchParams.get("sort_data[direction]")).toBe("desc");
  expect(url).toContain("start_date%5Bmin%5D=2023-12-30&start_date%5Bmax%5D=2024-03-01");
  expect(
    isAdRequestAllowed(
      "meta",
      url,
      undefined,
      "SK",
      page_id,
      discovery.active_from,
      discovery.active_until,
      false,
      true,
    ),
  ).toBe(true);
  expect(
    isAdRequestAllowed(
      "meta",
      url,
      undefined,
      "SK",
      page_id,
      discovery.active_from,
      discovery.active_until,
    ),
  ).toBe(false);
  expect(result.ads.map((ad) => ad.first_seen)).toEqual(["2023-12-30", "2024-02-29"]);
});
