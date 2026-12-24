import {
  META_PAGE_ID,
  metaHistoryFilters,
  isMetaActiveRange,
  isMetaMonthRange,
} from "@amicited/cloud-client/adMetaPage";
import { supportsAdCountry } from "@amicited/cloud-client/adCountry";
import { isMarketAdRequestAllowed } from "./AdProvidersMarket.ts";
import {
  bookingOperation,
  bookingQuery,
  dateField,
  domainInfo,
  markets,
  origins,
  paths,
  pinId,
  record,
  validTerm,
} from "./AdProviderData.ts";

function sameKeys(value: object, keys: readonly string[]) {
  const actual = Object.keys(value);
  return actual.length === keys.length && keys.every((key) => Object.hasOwn(value, key));
}

function matchesParams(params: URLSearchParams, fields: Record<string, string>) {
  return (
    params.size === Object.keys(fields).length &&
    Object.entries(fields).every(([key, value]) => params.get(key) === value)
  );
}

function termParams(params: URLSearchParams, term: string, fields: Record<string, string>) {
  const value = params.get(term);
  return validTerm(value) && matchesParams(params, { ...fields, [term]: value });
}

export const metaFilters = {
  active_status: "active",
  ad_type: "all",
  country: "US",
  search_type: "keyword_unordered",
  media_type: "all",
};

import { isXAdRequestAllowed } from "./AdProvidersX.ts";

export function isAdRequestAllowed(
  platform: string,
  rawUrl: string,
  body?: object,
  country?: string,
  pageId?: string,
  startDate?: string,
  endDate?: string,
  exact = false,
  activeRange = false,
): boolean {
  if (
    (activeRange || endDate !== undefined || startDate !== undefined) &&
    (!pageId || !(activeRange ? isMetaActiveRange : isMetaMonthRange)(startDate, endDate))
  )
    return false;
  if (country !== undefined && !supportsAdCountry(platform, country)) return false;
  if (pageId !== undefined && (platform !== "meta" || !country || !META_PAGE_ID.test(pageId)))
    return false;
  if (platform === "x") return rawUrl.length <= 4096 && isXAdRequestAllowed(rawUrl, body);
  if (platform === "linkedin")
    return rawUrl.length <= 4096 && isMarketAdRequestAllowed(platform, rawUrl, body, country);
  if (!Object.hasOwn(origins, platform) || rawUrl.length > 4096) return false;
  try {
    const url = new URL(rawUrl);
    const origin = origins[platform as keyof typeof origins];
    if (
      url.origin !== origin ||
      !rawUrl.startsWith(`${origin}/`) ||
      url.href !== rawUrl ||
      rawUrl.includes("#") ||
      rawUrl.endsWith("?")
    )
      return false;
    const params = url.searchParams;
    if (platform === "snapchat") {
      const payload = record(body);
      return (
        url.pathname === paths.snapchat &&
        !params.size &&
        !!payload &&
        sameKeys(payload, ["paying_advertiser_name"]) &&
        validTerm(payload.paying_advertiser_name)
      );
    }
    if (platform === "booking") {
      if (url.pathname !== paths.booking || params.size) return false;
      const payload = record(body);
      const variables = record(payload?.variables);
      const input = record(variables?.input);
      if (
        !payload ||
        !variables ||
        !input ||
        !sameKeys(payload, ["query", "operationName", "variables"]) ||
        !sameKeys(variables, ["input"])
      )
        return false;
      const criterion = Object.hasOwn(input, "adName") ? "adName" : "legalEntity";
      return (
        payload.operationName === bookingOperation &&
        payload.query === bookingQuery &&
        sameKeys(input, ["dateFrom", "dateTo", "page", criterion]) &&
        input.page === 1 &&
        dateField(input.dateFrom) === input.dateFrom &&
        dateField(input.dateTo) === input.dateTo &&
        typeof input.dateFrom === "string" &&
        typeof input.dateTo === "string" &&
        Date.parse(input.dateTo) - Date.parse(input.dateFrom) === 29 * 86_400_000 &&
        validTerm(input[criterion])
      );
    }
    if (body !== undefined) return false;
    switch (platform) {
      case "apple": {
        if (url.pathname === paths.appleEntities) return termParams(params, "name", { limit: "5" });
        const ql = params.get("ql");
        return (
          url.pathname === paths.appleAds &&
          ql !== null &&
          new RegExp(
            `^type==(APP|DEVELOPER);id==[1-9][0-9]{0,14};countryOrRegion=in=\\(${country ?? markets}\\);datePreset==LAST_90_DAYS$`,
          ).test(ql) &&
          matchesParams(params, { limit: "8", ql })
        );
      }
      case "microsoft": {
        if (url.pathname === paths.microsoftAdvertisers)
          return termParams(params, "searchText", { top: "3" });
        const id = params.get("advertiserId");
        return (
          url.pathname === paths.microsoftAds &&
          (termParams(params, "searchText", { top: "12" }) ||
            (id !== null &&
              /^[1-9][0-9]{0,15}$/.test(id) &&
              matchesParams(params, { top: "12", advertiserId: id })))
        );
      }
      case "pinterest": {
        if (url.pathname !== paths.pinterest) {
          return (
            url.pathname.startsWith(`${paths.pinterest}/`) &&
            pinId.test(url.pathname.slice(paths.pinterest.length + 1)) &&
            !params.size
          );
        }
        const start = params.get("start_date");
        const end = params.get("end_date");
        return (
          start !== null &&
          end !== null &&
          dateField(start) === start &&
          dateField(end) === end &&
          Date.parse(end) - Date.parse(start) === 29 * 86_400_000 &&
          termParams(params, "advertiser_name", {
            country: country ?? "FR",
            start_date: start,
            end_date: end,
            page_size: "4",
          })
        );
      }
      case "meta": {
        const filters = {
          ...metaFilters,
          search_type: exact ? "keyword_exact_phrase" : metaFilters.search_type,
          country: country ?? metaFilters.country,
        };
        return (
          url.pathname === paths.meta &&
          (pageId === undefined
            ? termParams(params, "q", filters)
            : matchesParams(params, {
                ...filters,
                ...metaHistoryFilters(startDate, endDate, activeRange),
                search_type: "page",
                view_all_page_id: pageId,
              }))
        );
      }
      case "google": {
        const domain = params.get("domain");
        return (
          url.pathname === paths.google &&
          domain !== null &&
          domainInfo(domain)?.host === domain &&
          Boolean(domainInfo(domain)?.domain) &&
          matchesParams(params, { domain, region: country ?? "US" })
        );
      }
      default:
        return false;
    }
  } catch {
    return false;
  }
}
