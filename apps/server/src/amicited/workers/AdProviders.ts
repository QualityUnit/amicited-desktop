import { supportsAdCountry } from "@amicited/cloud-client/adCountry";
import * as NodeBuffer from "node:buffer";
import { isAdAccessDenied } from "./AdBrowser.ts";
import {
  domainInfo,
  field,
  incomplete,
  validTerm,
  type ProviderRequest,
} from "./AdProviderData.ts";
import { google, meta } from "./AdProvidersHtml.ts";
import { apple, booking, microsoft, pinterest, snapchat } from "./AdProvidersJson.ts";
import { linkedin } from "./AdProvidersMarket.ts";
import { isAdRequestAllowed } from "./AdProviderRequests.ts";
import { MAX_AD_DISCOVERY_RESULTS, type AdRecord } from "./WorkerProtocol.ts";

export { isAdRequestAllowed };

const providers = { apple, booking, google, linkedin, meta, microsoft, pinterest, snapchat };

export async function discoverAds(
  { query, platform, country }: { query: string; platform: string; country?: string },
  request: ProviderRequest,
  { verifiedNativeMeta = false }: { verifiedNativeMeta?: boolean } = {},
): Promise<{ ads: AdRecord[]; unavailable: boolean; reason?: "access_denied" }> {
  if (
    query.length > 200 ||
    !Object.hasOwn(providers, platform) ||
    (country !== undefined && !supportsAdCountry(platform, country))
  )
    return { ads: [], unavailable: true };
  const term = field(query.normalize("NFKC"), 201);
  if (!validTerm(term)) return { ads: [], unavailable: true };
  const domainCandidate = domainInfo(term);
  if (domainCandidate && !domainCandidate.domain) return { ads: [], unavailable: true };
  let count = 0;
  let length = 0;
  let pending = Promise.resolve();
  const guarded: ProviderRequest = (url, body) => {
    const call = pending.then(async () => {
      if (++count > 5 || !isAdRequestAllowed(platform, url, body, country)) return incomplete();
      const raw = await request(url, body);
      length += NodeBuffer.Buffer.byteLength(raw, "utf8");
      if (length > 1_500_000) return incomplete();
      return raw;
    });
    pending = call.then(
      () => undefined,
      () => undefined,
    );
    return call;
  };
  try {
    const domain = domainCandidate?.host ?? null;
    const response = await (platform === "meta"
      ? meta(guarded, term, domain, verifiedNativeMeta, country)
      : platform === "google" || platform === "apple" || platform === "pinterest"
        ? providers[platform](guarded, term, domain, country)
        : providers[platform as keyof typeof providers](guarded, term, domain));
    const distinct = new Map(response.map((item) => [item.ad_id, item]));
    return { ads: [...distinct.values()].slice(0, MAX_AD_DISCOVERY_RESULTS), unavailable: false };
  } catch (error) {
    if (isAdAccessDenied(error)) return { ads: [], unavailable: true, reason: "access_denied" };
    return { ads: [], unavailable: true };
  } finally {
    await pending;
  }
}
