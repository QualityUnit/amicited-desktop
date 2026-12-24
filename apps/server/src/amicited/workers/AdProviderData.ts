import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { parse as parseDomain } from "tldts";
import type { AdRecord } from "./WorkerProtocol.ts";

export type ProviderRequest = (url: string, body?: object, deadline?: number) => Promise<string>;

export const origins = {
  apple: "https://adrepository.apple.com",
  booking: "https://accommodations.booking.com",
  google: "https://adstransparency.google.com",
  meta: "https://www.facebook.com",
  microsoft: "https://adlibrary.api.bingads.microsoft.com",
  pinterest: "https://api.pinterest.com",
  snapchat: "https://adsapi.snapchat.com",
};

export const paths = {
  appleEntities: "/api/v1/ad-repository-entities",
  appleAds: "/api/v1/ad-repository-ads",
  booking: "/dml/graphql",
  google: "/",
  meta: "/ads/library/",
  microsoftAdvertisers: "/api/v1/Advertisers",
  microsoftAds: "/api/v1/Ads",
  pinterest: "/ads/v4/ads_repository/ad_library",
  snapchat: "/v1/ads_library/ads/search",
};

export const bookingOperation = "SearchAdvertisementRepo";
export const bookingQuery =
  "query SearchAdvertisementRepo($input: SearchAdvertisementRequestInput!) { searchAdvertisement(input: $input) { resultsCount items { id adName legalEntity dateStarted dateLastShown } } }";
export const markets = "SK,DE,FR";
export const pinId = /^\d{1,20}$/;
export const uuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const dns = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const name = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&()\u002D]{1,199}$/u;

export function words(value: string) {
  return (
    value
      .normalize("NFKC")
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu)
      ?.join(" ") ?? ""
  );
}

export function matchesName(value: string, term: string) {
  return Boolean(words(term) && ` ${words(value)} `.includes(` ${words(term)} `));
}

export function validTerm(value: unknown): value is string {
  return typeof value === "string" && name.test(value) && Boolean(words(value));
}

export function domainInfo(value: string) {
  const host = value
    .toLowerCase()
    .replace(/\.$/, "")
    .replace(/^www\./, "");
  return host.length <= 253 && dns.test(host)
    ? { host, ...parseDomain(host, { allowPrivateDomains: true }) }
    : null;
}

export function matchesHost(host: string | null, domain: string) {
  return host === domain || Boolean(host?.endsWith(`.${domain}`));
}

export function parseHttps(value: unknown, base?: string) {
  if (typeof value !== "string" || /[\s\u0000-\u001f\\]/u.test(value) || value.length > 4096)
    return null;
  try {
    const parsed = new URL(value, base);
    return parsed.protocol === "https:" && !parsed.username && !parsed.password && !parsed.port
      ? parsed
      : null;
  } catch {
    return null;
  }
}

export function landingHost(value: unknown): string | null {
  if (typeof value !== "string" || /[\s\u0000-\u001f\\]/u.test(value) || value.length > 2048)
    return null;
  try {
    const parsed = new URL(value);
    if (
      !["http:", "https:"].includes(parsed.protocol) ||
      parsed.username ||
      parsed.password ||
      parsed.port
    )
      return null;
    const host = domainInfo(parsed.hostname);
    return host?.domain ? host.host : null;
  } catch {
    return null;
  }
}

export function target(origin: string, path: string, params: Record<string, string> = {}) {
  const url = new URL(path, origin);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
  return url.href;
}

export function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

export function field(value: unknown, max = 256) {
  return typeof value === "string"
    ? value.trim().replace(/\s+/gu, " ").slice(0, max).toWellFormed()
    : "";
}

export function day(offset = 0) {
  return DateTime.formatIsoDateUtc(DateTime.add(DateTime.nowUnsafe(), { days: offset }));
}

export function dateField(value: unknown) {
  const candidate = field(value).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(candidate)) return null;
  const parsed = Option.getOrNull(DateTime.make(candidate));
  return !parsed || DateTime.formatIsoDateUtc(parsed) !== candidate ? null : candidate;
}

export function ad(
  fields: Pick<AdRecord, "platform" | "ad_id" | "title" | "advertiser" | "format" | "source_url"> &
    Partial<AdRecord>,
): AdRecord {
  return {
    domain: null,
    text: null,
    country: null,
    first_seen: null,
    last_seen: null,
    image_url: null,
    ...fields,
    provenance: "live",
  };
}

export function incomplete(): never {
  throw new Error("Unverifiable public ad library response");
}

export async function json(request: ProviderRequest, url: string, body?: object) {
  const raw = await request(url, body);
  if (raw.length > 512_000) return incomplete();
  return record(JSON.parse(raw)) ?? incomplete();
}

export function rows(value: unknown) {
  if (!Array.isArray(value)) return incomplete();
  return value.map((row) => record(row) ?? incomplete());
}
