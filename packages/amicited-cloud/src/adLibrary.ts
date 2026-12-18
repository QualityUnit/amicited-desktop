import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i));
const Platform = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,31}$/));

export const MAX_AD_DISCOVERY_RESULTS = 50;
const MAX_AD_LIBRARY_RESULTS = 1_000;

const linkedinCreativeImage =
  /^https:\/\/media[.]licdn[.]com\/dms\/image\/v2\/[A-Za-z0-9_-]{1,64}\/(?:image-shrink_[0-9]{2,4}(?:_[0-9]{2,4})?|feedshare-shrink_[0-9]{2,4}|feedshare-image-high-res|videocover-high|article-cover_image-shrink_[0-9]{2,4}_[0-9]{2,4})\/[A-Za-z0-9_-]{1,64}\/0\/[0-9]{13}(?:\/[A-Za-z0-9_-]{1,128})?[?]e=[0-9]{10}&v=beta&t=[A-Za-z0-9_-]{43}$/u;

export function publicAdCreativeImage(platform: string, value: unknown): string | null {
  if (typeof value !== "string" || value.length > 2048 || /\s/u.test(value)) return null;
  if (platform === "linkedin") return linkedinCreativeImage.test(value) ? value : null;
  if (platform === "snapchat") {
    return /^https:\/\/cf-st[.]sc-cdn[.]net\/d\/(?![.]{1,2}$)[A-Za-z0-9._~-]+$/u.test(value)
      ? value
      : null;
  }
  if (platform !== "apple") return null;
  const url = URL.parse(value);
  return url &&
    url.href === value &&
    url.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    /^is[0-9]+-ssl[.]mzstatic[.]com$/u.test(url.hostname) &&
    url.pathname.startsWith("/image/thumb/") &&
    /^[A-Za-z0-9._~+@!$&(),=/-]+$/u.test(url.pathname) &&
    !url.pathname.endsWith("/") &&
    !/[?#]/u.test(value)
    ? value
    : null;
}

export const AdLibrarySearch = Schema.Struct({
  workspaceId: Id,
  query: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(200)),
  platform: Schema.optionalKey(Platform),
  requestId: Id,
});
export const AdLibraryPoll = Schema.Struct({ workspaceId: Id, searchId: Id });

const Creative = Schema.Struct({
  platform: Platform,
  ad_id: Schema.String,
  advertiser: Schema.String,
  domain: Schema.NullOr(Schema.String),
  title: Schema.String,
  text: Schema.NullOr(Schema.String),
  format: Schema.String,
  country: Schema.NullOr(Schema.String),
  first_seen: Schema.NullOr(Schema.String),
  last_seen: Schema.NullOr(Schema.String),
  source_url: Schema.String,
  provenance: Schema.Literal("live"),
  image_url: Schema.NullOr(Schema.String),
});
const Source = Schema.Struct({
  platform: Platform,
  name: Schema.String,
  url: Schema.String,
  status: Schema.Literals(["live", "external", "unavailable"]),
  pending: Schema.optionalKey(Schema.Boolean),
  note: Schema.String,
});

export const AdLibraryResponse = Schema.Struct({
  search_id: Id,
  state: Schema.Literals(["queued", "running", "complete"]),
  query: Schema.String,
  ads: Schema.Array(Creative).check(Schema.isMaxLength(MAX_AD_LIBRARY_RESULTS)),
  historical_count: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: MAX_AD_LIBRARY_RESULTS })),
  ),
  sources: Schema.Array(Source),
});
export type AdLibrarySearch = typeof AdLibrarySearch.Type;
export type AdLibraryPoll = typeof AdLibraryPoll.Type;
export type AdLibraryResponse = typeof AdLibraryResponse.Type;
export type AdLibraryCreative = typeof Creative.Type;
