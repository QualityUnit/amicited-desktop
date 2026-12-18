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
import { isMetaMonthRange } from "@amicited/cloud-client/adMetaPage";
import { google, meta, metaPage } from "./AdProvidersHtml.ts";
import { apple, booking, microsoft, pinterest, snapchat } from "./AdProvidersJson.ts";
import { linkedin } from "./AdProvidersMarket.ts";
import { isAdRequestAllowed } from "./AdProviderRequests.ts";
import {
  MAX_AD_DISCOVERY_RESULTS,
  type AdDiscoveryInput,
  type AdDiscoveryResult,
} from "./WorkerProtocol.ts";

export { isAdRequestAllowed };

const providers = { apple, booking, google, linkedin, meta, microsoft, pinterest, snapchat };

export async function discoverAds(
  {
    query,
    platform,
    country,
    page_id,
    exclude_ids,
    start_date,
    end_date,
  }: Omit<AdDiscoveryInput, "platform"> & { platform: string },
  request: ProviderRequest,
  { verifiedNativeMeta = false }: { verifiedNativeMeta?: boolean } = {},
): Promise<AdDiscoveryResult> {
  if (
    ((start_date !== undefined || end_date !== undefined) &&
      (!page_id || !isMetaMonthRange(start_date, end_date))) ||
    query.length > 200 ||
    !Object.hasOwn(providers, platform) ||
    (country !== undefined && !supportsAdCountry(platform, country))
  )
    return { ads: [], unavailable: true };
  const scopedUnavailable = page_id
    ? ({
        ads: [],
        unavailable: true,
        coverage: "unverified",
        stop_reason: "unverified",
        has_more: false,
      } as const)
    : ({ ads: [], unavailable: true } as const);
  if (page_id && (platform !== "meta" || !country || !verifiedNativeMeta)) return scopedUnavailable;
  const term = field(query.normalize("NFKC"), 201);
  if (!validTerm(term)) return scopedUnavailable;
  const domainCandidate = page_id ? null : domainInfo(term);
  if (domainCandidate && !domainCandidate.domain) return { ads: [], unavailable: true };
  let count = 0;
  let length = 0;
  let pending = Promise.resolve();
  const guarded: ProviderRequest = (url, body) => {
    const call = pending.then(async () => {
      if (
        ++count > 5 ||
        !isAdRequestAllowed(platform, url, body, country, page_id, start_date, end_date)
      )
        return incomplete();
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
    if (page_id && country)
      return await metaPage(guarded, country, page_id, new Set(exclude_ids), start_date, end_date);
    const domain = domainCandidate?.host ?? null;
    const response = await (platform === "meta"
      ? meta(guarded, term, domain, verifiedNativeMeta, country)
      : platform === "google" || platform === "apple" || platform === "pinterest"
        ? providers[platform](guarded, term, domain, country)
        : providers[platform as keyof typeof providers](guarded, term, domain));
    const distinct = new Map(response.map((item) => [item.ad_id, item]));
    return { ads: [...distinct.values()].slice(0, MAX_AD_DISCOVERY_RESULTS), unavailable: false };
  } catch (error) {
    if (isAdAccessDenied(error))
      return page_id
        ? {
            ads: [],
            unavailable: true,
            reason: "access_denied",
            coverage: "failed",
            stop_reason: "blocked",
            has_more: false,
          }
        : { ads: [], unavailable: true, reason: "access_denied" };
    return scopedUnavailable;
  } finally {
    await pending;
  }
}
