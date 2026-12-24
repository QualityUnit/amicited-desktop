import { isAdCountry, supportsAdCountry } from "./adCountry.ts";
import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i));
const Country = Schema.String.check(Schema.makeFilter(isAdCountry));
const Platform = Schema.String.check(Schema.isPattern(/^[a-z][a-z0-9_-]{0,31}$/));

export { MAX_AD_DISCOVERY_RESULTS } from "./adLimits.ts";
const MAX_AD_LIBRARY_RESULTS = 1_000;

export { publicAdCreativeImage } from "./adImage.ts";

export const AdLibrarySearch = Schema.Struct({
  workspaceId: Id,
  domainId: Id,
  query: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(200)),
  platform: Schema.optionalKey(Platform),
  country: Schema.optionalKey(Country),
  requestId: Id,
}).check(
  Schema.makeFilter(
    ({ platform, country }) =>
      country === undefined || platform === undefined || supportsAdCountry(platform, country),
  ),
);
export const AdLibraryPoll = Schema.Struct({ workspaceId: Id, domainId: Id, searchId: Id });

const ImpressionCount = Schema.NullOr(
  Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1e12 })),
);
export const LinkedInDelivery = Schema.Struct({
  impressions_min: ImpressionCount,
  impressions_max: ImpressionCount,
  countries: Schema.Array(
    Schema.Struct({
      country: Country,
      percent: Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 100 })),
      less_than: Schema.Boolean,
    }),
  ).check(Schema.isMaxLength(250)),
  targeting: Schema.Array(
    Schema.Struct({
      category: Schema.String.check(Schema.isMaxLength(64)),
      values: Schema.Array(Schema.String.check(Schema.isMaxLength(100))).check(
        Schema.isMaxLength(12),
      ),
    }),
  ).check(Schema.isMaxLength(12)),
});

const Creative = Schema.Struct({
  platform: Platform,
  ad_id: Schema.String,
  advertiser: Schema.String,
  domain: Schema.NullOr(Schema.String),
  title: Schema.String,
  text: Schema.NullOr(Schema.String),
  format: Schema.String,
  country: Schema.NullOr(Schema.String),
  linkedin_delivery: Schema.optionalKey(Schema.NullOr(LinkedInDelivery)),
  first_seen: Schema.NullOr(Schema.String),
  last_seen: Schema.NullOr(Schema.String),
  source_url: Schema.String,
  provenance: Schema.Literal("live"),
  image_url: Schema.NullOr(Schema.String),
  page_id: Schema.optionalKey(Schema.NullOr(Schema.String)),
  is_active: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  cta_text: Schema.optionalKey(Schema.NullOr(Schema.String)),
  link_url: Schema.optionalKey(Schema.NullOr(Schema.String)),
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
  country: Schema.optionalKey(Schema.NullOr(Country)),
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
