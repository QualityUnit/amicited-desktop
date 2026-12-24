import { isAdCountry, supportsAdCountry } from "@amicited/cloud-client/adCountry";
import { LinkedInDelivery, MAX_AD_DISCOVERY_RESULTS } from "@amicited/cloud-client/adLibrary";
import {
  META_AGES,
  isMetaActiveRange,
  isMetaMonthRange,
  isMetaDay,
  MAX_META_EXCLUDED_IDS,
  META_ARCHIVE_ID,
  META_PAGE_ID,
} from "@amicited/cloud-client/adMetaPage";
import {
  WorkerAdDomainId,
  WorkerAdPlatform,
  WorkerAdSearchId,
  WorkerKind,
} from "@amicited/cloud-client/workers";
import * as Schema from "effect/Schema";
import { parse as parseDomain } from "tldts";

export interface MetaWorkerProfile {
  readonly digest: string;
  readonly show: boolean;
}

export function workerMetaEnvironmentId(
  environmentId: string,
  slot: number,
  profile?: MetaWorkerProfile,
  country?: string,
  pageId?: string,
  startDate?: string,
  endDate?: string,
  activeRange = false,
) {
  if (country !== undefined && !isAdCountry(country))
    throw new Error("Invalid Meta worker market.");
  if (pageId !== undefined && (!country || !META_PAGE_ID.test(pageId)))
    throw new Error("Invalid Meta worker Page.");
  const name = `${environmentId}:amicited-meta:${slot}`;
  const scoped =
    profile && /^[a-f0-9]{64}$/.test(profile.digest)
      ? `${name}:${profile.digest}:${profile.show ? "show" : "hide"}`
      : name;
  const market = country ? `${scoped}:market:${country}` : scoped;
  if (
    (activeRange || endDate !== undefined || startDate !== undefined) &&
    (!pageId || !(activeRange ? isMetaActiveRange : isMetaMonthRange)(startDate, endDate))
  )
    throw new Error("Invalid Meta history date.");
  return pageId
    ? `${market}:page:${pageId}${endDate ? (activeRange ? ":active:" : ":history:") + startDate + ":" + endDate : ""}`
    : market;
}

const Id = Schema.String.check(Schema.isUUID(4));
export const WorkerAssignmentRef = Schema.Struct({ assignment_id: Id });
const Slot = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }));
const Credits = Schema.Number;
const SnapshotHtml = Schema.String.check(Schema.isMaxLength(512_000));
export const WORKER_INPUT_LIMIT = 192_000;
export const WORKER_EXCHANGE_LIMIT = 8;
const bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));
const text = (max: number) => Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(max));
const optionalText = (max: number) => Schema.optionalKey(Schema.NullOr(bounded(max)));
const ReachCount = Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 }));
const Reach = Schema.optionalKey(ReachCount);
const AgeReach = Schema.Struct({
  age_range: Schema.Literals(META_AGES),
  male: ReachCount,
  female: ReachCount,
  unknown: ReachCount,
});
const AdDiscoveryInput = Schema.Struct({
  search_mode: Schema.optionalKey(Schema.Literals(["exact", "advertiser", "domain"])),
  include_details: Schema.optionalKey(Schema.Literal(true)),
  query: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(200)),
  platform: WorkerAdPlatform,
  country: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isAdCountry))),
  page_id: Schema.optionalKey(Schema.String.check(Schema.isPattern(META_PAGE_ID))),
  active_from: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isMetaDay))),
  active_until: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isMetaDay))),
  start_date: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isMetaDay))),
  end_date: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isMetaDay))),
  exclude_ids: Schema.optionalKey(
    Schema.Array(Schema.String.check(Schema.isPattern(META_ARCHIVE_ID))).check(
      Schema.isMaxLength(MAX_META_EXCLUDED_IDS),
    ),
  ),
});
export type AdDiscoveryInput = typeof AdDiscoveryInput.Type;
export const AdRecord = Schema.Struct({
  platform: WorkerAdPlatform,
  ad_id: text(128),
  advertiser: text(256),
  domain: optionalText(253),
  title: text(256),
  text: optionalText(4096),
  format: text(64),
  country: optionalText(64),
  linkedin_delivery: Schema.optionalKey(LinkedInDelivery),
  first_seen: optionalText(40),
  last_seen: optionalText(40),
  source_url: text(2048),
  provenance: Schema.Literal("live"),
  image_url: optionalText(2048),
  video_url: Schema.optionalKey(text(2048)),
  eu_total_reach: Reach,
  country_reach: Reach,
  age_country_gender_reach_breakdown: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        country: Schema.String.check(Schema.makeFilter(isAdCountry)),
        age_gender_breakdowns: Schema.Array(AgeReach).check(
          Schema.isMinLength(1),
          Schema.isMaxLength(META_AGES.length),
        ),
      }),
    ).check(Schema.isMinLength(1), Schema.isMaxLength(1)),
  ),
  page_id: Schema.optionalKey(Schema.String.check(Schema.isPattern(META_PAGE_ID))),
  is_active: Schema.optionalKey(Schema.Boolean),
  cta_text: Schema.optionalKey(text(256)),
  link_url: Schema.optionalKey(text(2048)),
}).check(
  Schema.makeFilter(
    ({ platform, text }) => platform === "linkedin" || !text || text.length <= 1024,
  ),
);
export type AdRecord = typeof AdRecord.Type;
export { MAX_AD_DISCOVERY_RESULTS };

const coverageFields = {
  coverage: Schema.Literals(["partial", "truncated", "unverified", "failed", "complete"]),
  reported_total: Schema.optionalKey(
    Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 1_000_000_000 })),
  ),
  stop_reason: Schema.Literals([
    "limit",
    "blocked",
    "exhausted",
    "timeout",
    "unverified",
    "repeated",
  ]),
  has_more: Schema.Boolean,
};
export const MetaCoverage = Schema.Struct(coverageFields);
export type MetaCoverage = typeof MetaCoverage.Type;
const optionalCoverage = {
  coverage: Schema.optionalKey(coverageFields.coverage),
  reported_total: coverageFields.reported_total,
  stop_reason: Schema.optionalKey(coverageFields.stop_reason),
  has_more: Schema.optionalKey(coverageFields.has_more),
};

export const AdDiscoveryResult = Schema.Union([
  Schema.Struct({
    ads: Schema.Array(AdRecord).check(Schema.isMaxLength(MAX_AD_DISCOVERY_RESULTS)),
    unavailable: Schema.Literal(false),
    reason: Schema.optionalKey(Schema.Never),
    ...optionalCoverage,
  }),
  Schema.Struct({
    ads: Schema.Array(AdRecord).check(Schema.isMaxLength(0)),
    unavailable: Schema.Literal(true),
    reason: Schema.optionalKey(Schema.Literals(["access_denied", "rate_limited"])),
    ...optionalCoverage,
  }),
]).check(
  Schema.makeFilter(({ unavailable, coverage, stop_reason, has_more, reported_total }) => {
    if (coverage === undefined)
      return stop_reason === undefined && has_more === undefined && reported_total === undefined;
    if (stop_reason === undefined || has_more === undefined) return false;
    if (unavailable !== (coverage === "failed" || coverage === "unverified")) return false;
    return (
      coverage !== "complete" ||
      (stop_reason === "exhausted" && !has_more && reported_total !== undefined)
    );
  }),
);
export type AdDiscoveryResult = typeof AdDiscoveryResult.Type;

export const PARTNER_SCAN_MAX_BYTES = 10 * 1024 * 1024;
export const PARTNER_SCAN_MAX_ROWS = 1000;
const ScanValidators = {
  etag: optionalText(256),
  last_modified: optionalText(256),
};
const ScanInput = Schema.Struct(ScanValidators);
export type PartnerScanInput = typeof ScanInput.Type;
export const PartnerScanResult = Schema.Struct({
  scan_status: Schema.Literals(["complete", "unchanged", "incomplete", "denied", "failed"]),
  links: Schema.Array(
    Schema.Struct({
      url: text(2048),
      count: Schema.Int.check(Schema.isGreaterThan(0)),
      rel: bounded(128),
      placement: Schema.Literals(["main", "nav", "header", "footer", "aside", "body"]),
    }),
  ).check(Schema.isMaxLength(PARTNER_SCAN_MAX_ROWS)),
  ...ScanValidators,
  retry_after_seconds: Schema.optionalKey(
    Schema.NullOr(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 604800 }))),
  ),
  download_bytes: Schema.Int.check(
    Schema.isBetween({ minimum: 0, maximum: PARTNER_SCAN_MAX_BYTES }),
  ),
});
export type PartnerScanResult = typeof PartnerScanResult.Type;

export const WorkerAssignment = Schema.Struct({
  assignment_id: Id,
  task_id: Id,
  slot: Slot,
  kind: WorkerKind,
  version: Schema.Literals([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]),
  estimated_reward_credits: Schema.optionalKey(Credits),
  peer_check: Schema.optionalKey(Schema.Boolean),
  community_peer_check: Schema.optionalKey(Schema.Boolean),
  expires_at: Schema.String,
  input: Schema.Struct({
    url: bounded(4096),
    html: SnapshotHtml,
    viewer_allowed: Schema.optionalKey(Schema.Boolean),
    discovery: Schema.optionalKey(Schema.NullOr(AdDiscoveryInput)),
    domain_id: Schema.optionalKey(Schema.NullOr(WorkerAdDomainId)),
    search_id: Schema.optionalKey(Schema.NullOr(WorkerAdSearchId)),
    scan: Schema.optionalKey(Schema.NullOr(ScanInput)),
  }),
}).check(
  Schema.makeFilter(({ peer_check, community_peer_check, task_id, assignment_id }) =>
    community_peer_check
      ? peer_check === true && task_id === assignment_id
      : task_id !== assignment_id,
  ),
  Schema.makeFilter(
    ({ peer_check, kind, version, estimated_reward_credits }) =>
      !peer_check ||
      (kind === "website.discover_external_links" &&
        version === 1 &&
        estimated_reward_credits === 0),
  ),
  Schema.makeFilter(({ version, kind, estimated_reward_credits, input: { discovery } }) => {
    if (
      version === 5
        ? !isMetaMonthRange(discovery?.start_date, discovery?.end_date)
        : discovery?.start_date !== undefined || discovery?.end_date !== undefined
    )
      return false;
    if (
      version === 7
        ? !isMetaActiveRange(discovery?.active_from, discovery?.active_until)
        : discovery?.active_from !== undefined || discovery?.active_until !== undefined
    )
      return false;
    if (version === 6 || discovery?.search_mode !== undefined)
      return (
        version === 6 &&
        kind === "ads.discover" &&
        discovery?.platform === "meta" &&
        discovery.search_mode !== undefined &&
        discovery.country !== undefined &&
        (discovery.search_mode === "advertiser") === (discovery.page_id !== undefined) &&
        discovery.exclude_ids === undefined &&
        estimated_reward_credits === 0
      );
    if (
      version === 9 ||
      version === 10 ||
      (discovery?.platform === "linkedin" && discovery.country !== undefined)
    )
      return (
        (version === 9 || version === 10) &&
        kind === "ads.discover" &&
        discovery?.platform === "linkedin" &&
        supportsAdCountry(discovery.platform, discovery.country) &&
        discovery.page_id === undefined &&
        discovery.exclude_ids === undefined &&
        (estimated_reward_credits ?? 0) === 0
      );
    if (version === 8 || discovery?.platform === "x")
      return (
        version === 8 &&
        kind === "ads.discover" &&
        discovery?.platform === "x" &&
        discovery.country === undefined &&
        discovery.page_id === undefined &&
        discovery.exclude_ids === undefined &&
        (estimated_reward_credits ?? 0) === 0
      );
    if (version >= 4 || discovery?.page_id !== undefined || discovery?.exclude_ids !== undefined)
      return (
        version >= 4 &&
        kind === "ads.discover" &&
        estimated_reward_credits === 0 &&
        discovery?.platform === "meta" &&
        discovery.page_id !== undefined &&
        discovery.country !== undefined
      );
    if (version === 3 || discovery?.country !== undefined)
      return (
        version === 3 &&
        kind === "ads.discover" &&
        supportsAdCountry(discovery?.platform ?? "", discovery?.country)
      );
    return discovery?.platform === "linkedin"
      ? kind === "ads.discover" && version === 2
      : version === 1;
  }),
);
export type WorkerAssignment = typeof WorkerAssignment.Type;

function publicCheckUrl(url: URL, raw: string) {
  if (
    !raw.startsWith(`https://${url.hostname}/`) ||
    /[\s\\\u0000-\u001f\u007f]/.test(raw) ||
    !parseDomain(url.hostname).isIcann ||
    raw.length > 2048
  )
    return false;
  try {
    const path = decodeURIComponent(url.pathname).normalize("NFKC");
    return (
      /^[\p{L}\p{N}_./~ -]*$/u.test(path) &&
      !/(?:^|\/)(?:private|invite|reset-password|magic-link|oauth|auth|login|sessions?|tokens?|secrets?)(?:\/|$)/i.test(
        path,
      ) &&
      !/(?:[a-f0-9]{24,}|[a-z0-9_]{32,}|access[_-]token|refresh[_-]token|client[_-]secret|api[_-]key|(?:authorization|cookies?|password|passwd|sessionid|signature|credential|headers?)\/)/i.test(
        `${url.hostname}${path}`,
      )
    );
  } catch {
    return false;
  }
}

export function validPartnerScan(assignment: WorkerAssignment) {
  const { input, estimated_reward_credits: reward } = assignment;
  if (
    assignment.kind !== "website.discover_external_links" ||
    assignment.version !== 1 ||
    (assignment.community_peer_check &&
      (!assignment.peer_check || assignment.task_id !== assignment.assignment_id)) ||
    !input.scan ||
    input.viewer_allowed !== false ||
    input.html !== "" ||
    input.discovery ||
    input.domain_id ||
    input.search_id
  )
    return false;
  if (!assignment.peer_check && reward === 0) return true;
  if (
    (assignment.peer_check ? reward !== 0 : reward !== 0.001 && reward !== 0.005) ||
    input.scan.etag != null ||
    input.scan.last_modified != null
  )
    return false;
  const url = URL.parse(input.url);
  return (
    url?.protocol === "https:" &&
    !url.username &&
    !url.password &&
    !url.port &&
    !input.url.includes("?") &&
    !input.url.includes("#") &&
    (!assignment.community_peer_check || publicCheckUrl(url, input.url))
  );
}

export const WorkerResult = Schema.Union([
  PartnerScanResult,
  AdDiscoveryResult,
  Schema.Struct({ content: bounded(32_768) }),
  Schema.Struct({ structured_data: bounded(32_768) }),
  Schema.Struct({
    links: Schema.Array(bounded(2048)).check(Schema.isMaxLength(64)),
    scan_status: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({ title: bounded(1024), description: bounded(1024), canonical: bounded(2048) }),
]);
export type WorkerResult = typeof WorkerResult.Type;
export function resultMatchesKind(kind: WorkerKind, result: WorkerResult) {
  switch (kind) {
    case "website.discover_external_links":
      return "scan_status" in result && result.scan_status !== undefined;
    case "ads.discover":
      return "ads" in result;
    case "website.extract_content":
      return "content" in result;
    case "website.extract_metadata":
      return "canonical" in result;
    case "website.extract_structured_data":
      return "structured_data" in result;
    case "website.check_broken_links":
    case "website.extract_links":
    case "website.extract_sitemap":
      return "links" in result && !("scan_status" in result);
  }
}

export const WorkerSubmission = Schema.Struct({ assignment_id: Id, result: WorkerResult });
export type WorkerSubmission = typeof WorkerSubmission.Type;
export const WorkerExchangeResponse = Schema.Struct({
  assignments: Schema.Array(Schema.Unknown).check(Schema.isMaxLength(WORKER_EXCHANGE_LIMIT)),
  acknowledgements: Schema.Array(
    Schema.Struct({
      assignment_id: Id,
      status: Schema.Literals(["accepted", "rejected", "stale"]),
    }),
  ).check(Schema.isMaxLength(64)),
  renewals: Schema.optionalKey(
    Schema.Array(Schema.Struct({ assignment_id: Id, expires_at: Schema.String })).check(
      Schema.isMaxLength(64),
    ),
  ),
  retry_after_seconds: Schema.Number.check(Schema.isBetween({ minimum: 0, maximum: 3600 })),
});

export const CloudEarnings = Schema.Struct({
  hourly: Schema.optionalKey(
    Schema.Array(Schema.Struct({ device_id: Id, hour: Schema.String, earned: Credits })),
  ),
  earned_today: Credits,
  earned_all_time: Credits,
  available: Schema.optionalKey(Credits),
  pending: Schema.optionalKey(Credits),
  held: Schema.optionalKey(Credits),
  slots: Schema.Array(
    Schema.Struct({
      device_id: Id,
      slot: Slot,
      earned_today: Credits,
      earned_all_time: Credits,
    }),
  ),
  history: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        assignment_id: Id,
        task_id: Id,
        device_id: Id,
        slot: Slot,
        status: Schema.Literals([
          "pending_verification",
          "pending_reward",
          "available",
          "under_review",
          "rejected",
          "reversed",
        ]),
        credits: Credits,
        created_at: Schema.String,
        release_at: Schema.optionalKey(Schema.NullOr(Schema.String)),
        reason: Schema.optionalKey(Schema.NullOr(Schema.String)),
      }),
    ),
  ),
});
