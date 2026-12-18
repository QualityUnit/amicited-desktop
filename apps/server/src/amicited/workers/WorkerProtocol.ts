import { isAdCountry, supportsAdCountry } from "@amicited/cloud-client/adCountry";
import { MAX_AD_DISCOVERY_RESULTS } from "@amicited/cloud-client/adLibrary";
import { WorkerAdPlatform, WorkerAdSearchId, WorkerKind } from "@amicited/cloud-client/workers";
import * as Schema from "effect/Schema";

export interface MetaWorkerProfile {
  readonly digest: string;
  readonly show: boolean;
}

export function workerMetaEnvironmentId(
  environmentId: string,
  slot: number,
  profile?: MetaWorkerProfile,
  country?: string,
) {
  if (country !== undefined && !isAdCountry(country))
    throw new Error("Invalid Meta worker market.");
  const name = `${environmentId}:amicited-meta:${slot}`;
  const scoped =
    profile && /^[a-f0-9]{64}$/.test(profile.digest)
      ? `${name}:${profile.digest}:${profile.show ? "show" : "hide"}`
      : name;
  return country ? `${scoped}:market:${country}` : scoped;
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
const AdDiscoveryInput = Schema.Struct({
  query: Schema.String.check(Schema.isMinLength(2), Schema.isMaxLength(200)),
  platform: WorkerAdPlatform,
  country: Schema.optionalKey(Schema.String.check(Schema.makeFilter(isAdCountry))),
});
export type AdDiscoveryInput = typeof AdDiscoveryInput.Type;
export const AdRecord = Schema.Struct({
  platform: WorkerAdPlatform,
  ad_id: text(128),
  advertiser: text(256),
  domain: optionalText(253),
  title: text(256),
  text: optionalText(1024),
  format: text(64),
  country: optionalText(64),
  first_seen: optionalText(40),
  last_seen: optionalText(40),
  source_url: text(2048),
  provenance: Schema.Literal("live"),
  image_url: optionalText(2048),
});
export type AdRecord = typeof AdRecord.Type;
export { MAX_AD_DISCOVERY_RESULTS };

export const AdDiscoveryResult = Schema.Union([
  Schema.Struct({
    ads: Schema.Array(AdRecord).check(Schema.isMaxLength(MAX_AD_DISCOVERY_RESULTS)),
    unavailable: Schema.Literal(false),
    reason: Schema.optionalKey(Schema.Never),
  }),
  Schema.Struct({
    ads: Schema.Array(AdRecord).check(Schema.isMaxLength(0)),
    unavailable: Schema.Literal(true),
    reason: Schema.optionalKey(Schema.Literal("access_denied")),
  }),
]);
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
  version: Schema.Literals([1, 2, 3]),
  estimated_reward_credits: Schema.optionalKey(Credits),
  expires_at: Schema.String,
  input: Schema.Struct({
    url: bounded(4096),
    html: SnapshotHtml,
    viewer_allowed: Schema.optionalKey(Schema.Boolean),
    discovery: Schema.optionalKey(Schema.NullOr(AdDiscoveryInput)),
    search_id: Schema.optionalKey(Schema.NullOr(WorkerAdSearchId)),
    scan: Schema.optionalKey(Schema.NullOr(ScanInput)),
  }),
}).check(
  Schema.makeFilter(({ version, kind, input: { discovery } }) => {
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

const WorkerResult = Schema.Union([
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
