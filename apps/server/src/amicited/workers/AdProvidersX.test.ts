import { describe, expect, it, vi } from "vite-plus/test";

import { discoverAds, isAdRequestAllowed } from "./AdProviders.ts";

const origin = "https://ads.x.com";
const id = "2026703506045022639";
const card = (account: string) => `<article class="cursor-pointer">
  <div class="text-subtext2">Library ID: ${id}</div>
  <a href="/ads-repository/ads/${id}">See ad details</a>
  <div class="x-post-surface"><article>
  <div class="font-chirp font-bold line-clamp-1">Microsoft Copilot</div>
  <div class="font-chirp">${account}</div>
  <div class="whitespace-pre-wrap" dir="auto">Copilot knows Outlook.</div>
  </article></div>
</article>`;
const html = (cards: string) =>
  `<input placeholder="e.g. @northwind, cars, or a Library ID">${cards}`;

describe("X Ads Repository", () => {
  it("extracts complete string IDs from public HTML and binds handle to the advertiser", async () => {
    const request = vi.fn(async () => html(card("@MSFTCopilot")));
    const result = await discoverAds({ platform: "x", query: "@msftcopilot" }, request);
    expect(request).toHaveBeenCalledExactlyOnceWith(
      `${origin}/ads-repository?q=%40msftcopilot`,
      undefined,
    );
    expect(result).toMatchObject({
      unavailable: false,
      ads: [
        {
          platform: "x",
          ad_id: id,
          advertiser: "Microsoft Copilot",
          text: "Copilot knows Outlook.",
          source_url: `${origin}/ads-repository/ads/${id}`,
        },
      ],
    });
    const wrongAccount = vi.fn(async () => html(card("@different")));
    expect(await discoverAds({ platform: "x", query: "@msftcopilot" }, wrongAccount)).toEqual({
      ads: [],
      unavailable: true,
    });
  });

  it("permits verified text and ID searches and keeps missing or changed markup unavailable", async () => {
    const request = vi.fn(async () => html(card("@MSFTCopilot")));
    for (const query of ["Microsoft Copilot", "knows Outlook", id]) {
      expect((await discoverAds({ platform: "x", query }, request)).ads).toHaveLength(1);
    }
    for (const page of [
      "No results found",
      html(""),
      html(card("@MSFTCopilot").replace("Library ID:", "Invalid ID:")),
    ]) {
      expect(await discoverAds({ platform: "x", query: id }, async () => page)).toEqual({
        ads: [],
        unavailable: true,
      });
    }
  });

  it("restricts requests to canonical public searches without redirect or body instructions", () => {
    const good = `${origin}/ads-repository?q=Microsoft`;
    expect(isAdRequestAllowed("x", good)).toBe(true);
    for (const url of [
      good + "&q=Copilot",
      good + "#extra",
      good.replace("ads.x.com", "x.com"),
      good.replace("ads-repository?", "ads-repository/ads/1?"),
    ]) {
      expect(isAdRequestAllowed("x", url)).toBe(false);
    }
    expect(isAdRequestAllowed("x", good, {})).toBe(false);
  });
});
