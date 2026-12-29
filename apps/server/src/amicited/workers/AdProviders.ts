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
import { isMetaActiveRange, isMetaMonthRange } from "@amicited/cloud-client/adMetaPage";
import { google, meta, metaPage } from "./AdProvidersHtml.ts";
import { apple, booking, microsoft, pinterest, snapchat } from "./AdProvidersJson.ts";
import { validXTerm, xAds } from "./AdProvidersX.ts";
import { linkedin } from "./AdProvidersMarket.ts";
import { isAdRequestAllowed } from "./AdProviderRequests.ts";
import {
  MAX_AD_DISCOVERY_RESULTS,
  type AdDiscoveryInput,
  type AdDiscoveryResult,
} from "./WorkerProtocol.ts";

export { isAdRequestAllowed };

const providers = { apple, booking, google, linkedin, microsoft, pinterest, snapchat, x: xAds };

export async function discoverAds(
  {
    query,
    platform,
    country,
    page_id,
    search_mode,
    include_details,
    exclude_ids,
    start_date,
    end_date,
    active_from,
    active_until,
  }: Omit<AdDiscoveryInput, "platform"> & { platform: string },
  request: ProviderRequest,
  { verifiedNativeMeta = false }: { verifiedNativeMeta?: boolean } = {},
): Promise<AdDiscoveryResult> {
  if (
    ((active_from !== undefined || active_until !== undefined) &&
      (!page_id ||
        search_mode ||
        start_date ||
        end_date ||
        !isMetaActiveRange(active_from, active_until))) ||
    ((start_date !== undefined || end_date !== undefined) &&
      (!page_id || !isMetaMonthRange(start_date, end_date))) ||
    query.length > 200 ||
    (platform !== "meta" && !Object.hasOwn(providers, platform)) ||
    (country !== undefined && !supportsAdCountry(platform, country))
  )
    return { ads: [], unavailable: true };
  const detailed =
    platform === "meta" && verifiedNativeMeta && Boolean(include_details || search_mode);
  const scopedUnavailable =
    page_id || detailed
      ? ({
          ads: [],
          unavailable: true,
          coverage: "unverified",
          stop_reason: "unverified",
          has_more: false,
        } as const)
      : ({ ads: [], unavailable: true } as const);
  if (page_id && (platform !== "meta" || !country || !verifiedNativeMeta)) return scopedUnavailable;
  if (search_mode && (!detailed || !country || (search_mode === "advertiser") !== Boolean(page_id)))
    return scopedUnavailable;
  const term = field(query.normalize("NFKC"), 201);
  if (!(platform === "x" ? validXTerm(term) : validTerm(term))) return scopedUnavailable;
  const domainCandidate = page_id || search_mode === "exact" ? null : domainInfo(term);
  if (search_mode === "domain" && !domainCandidate?.domain) return scopedUnavailable;
  if (domainCandidate && !domainCandidate.domain) return { ads: [], unavailable: true };
  let count = 0;
  let length = 0;
  const maximumBytes = platform === "linkedin" ? 8_000_000 : 1_500_000;
  let pending = Promise.resolve();
  const guarded: ProviderRequest = (url, body, deadline) => {
    const call = pending.then(async () => {
      if (
        ++count > (platform === "linkedin" ? 26 : 5) ||
        length >= maximumBytes ||
        !isAdRequestAllowed(
          platform,
          url,
          body,
          country,
          page_id,
          active_from ?? start_date,
          active_until ?? end_date,
          search_mode === "exact",
          Boolean(active_from),
        )
      )
        return incomplete();
      const raw =
        deadline === undefined ? await request(url, body) : await request(url, body, deadline);
      const size = NodeBuffer.Buffer.byteLength(raw, "utf8");
      length += size;
      if (size > 1_500_000 || length > maximumBytes) return incomplete();
      return raw;
    });
    pending = call.then(
      () => undefined,
      () => undefined,
    );
    return call;
  };
  let discarded = false;
  try {
    if (page_id && country)
      return await metaPage(
        guarded,
        country,
        page_id,
        new Set(exclude_ids),
        active_from ?? start_date,
        active_until ?? end_date,
        detailed,
        Boolean(active_from),
      );
    const domain = domainCandidate?.host ?? null;
    if (platform === "meta")
      return await meta(
        guarded,
        term,
        domain,
        verifiedNativeMeta,
        country,
        detailed,
        search_mode === "exact",
      );
    const response = await (platform === "linkedin"
      ? linkedin(guarded, term, domain, country, () => {
          discarded = true;
        })
      : platform === "google" || platform === "apple" || platform === "pinterest"
        ? providers[platform](guarded, term, domain, country)
        : providers[platform as keyof typeof providers](guarded, term, domain));
    const distinct = new Map(response.map((item) => [item.ad_id, item]));
    const ads = [...distinct.values()].slice(0, MAX_AD_DISCOVERY_RESULTS);
    if (!discarded) return { ads, unavailable: false };
    return ads.length
      ? { ads, unavailable: false, coverage: "partial", stop_reason: "unverified", has_more: false }
      : {
          ads: [],
          unavailable: true,
          coverage: "unverified",
          stop_reason: "unverified",
          has_more: false,
        };
  } catch (error) {
    if (isAdAccessDenied(error))
      return page_id || detailed
        ? {
            ads: [],
            unavailable: true,
            reason: "access_denied",
            coverage: "failed",
            stop_reason: "blocked",
            has_more: false,
          }
        : { ads: [], unavailable: true, reason: "access_denied" };
    return discarded
      ? {
          ads: [],
          unavailable: true,
          coverage: "unverified",
          stop_reason: "unverified",
          has_more: false,
        }
      : scopedUnavailable;
  } finally {
    await pending;
  }
}
