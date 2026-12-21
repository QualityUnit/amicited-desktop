import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { AdLibraryPoll, MAX_AD_DISCOVERY_RESULTS } from "./adLibrary.ts";

const websiteKinds = [
  "website.extract_content",
  "website.extract_links",
  "website.extract_metadata",
  "website.extract_sitemap",
  "website.extract_structured_data",
  "website.check_broken_links",
] as const;
export const WorkerKind = Schema.Literals([
  ...websiteKinds,
  "ads.discover",
  "website.discover_external_links",
]);
export type WorkerKind = typeof WorkerKind.Type;

export const WorkerProfileName = Schema.Literals(["mobile", "wifi"]);
export type WorkerProfileName = typeof WorkerProfileName.Type;
const Limit = Schema.NullOr(
  Schema.Number.check(Schema.isGreaterThan(0), Schema.isLessThanOrEqualTo(1_000_000)),
);
const Slot = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }));
const Profile = Schema.Struct({
  enabled: Schema.Boolean,
  downloadMbps: Limit,
  uploadMbps: Limit,
  dailyMb: Limit,
  workers: Slot,
});
export const WorkerSettings = Schema.Struct({
  personal: Schema.Boolean,
  community: Schema.Boolean,
  needsConsent: Schema.optionalKey(Schema.Boolean),
  showWorkerBrowser: Schema.optionalKey(Schema.Boolean),
  profiles: Schema.Struct({ mobile: Profile, wifi: Profile }),
  profile: Schema.Union([Schema.Literal("auto"), WorkerProfileName]),
  metered: Schema.Boolean,
  idleOnly: Schema.Boolean,
  powerOnly: Schema.Boolean,
  maxCpuPercent: Schema.NullOr(Schema.Number.check(Schema.isBetween({ minimum: 1, maximum: 100 }))),
  maxMemoryMb: Limit,
  categories: Schema.Array(WorkerKind).check(Schema.isMaxLength(WorkerKind.literals.length)),
});
export type WorkerSettings = typeof WorkerSettings.Type;
export const defaultWorkerSettings: WorkerSettings = {
  personal: false,
  community: false,
  showWorkerBrowser: false,
  profiles: {
    mobile: { enabled: false, downloadMbps: 1, uploadMbps: 1, dailyMb: 100, workers: 1 },
    wifi: { enabled: true, downloadMbps: 5, uploadMbps: 2, dailyMb: null, workers: 2 },
  },
  profile: "auto",
  metered: false,
  idleOnly: false,
  powerOnly: false,
  maxCpuPercent: null,
  maxMemoryMb: null,
  categories: websiteKinds,
};

export const firstSetupWorkerSettings: WorkerSettings = {
  ...defaultWorkerSettings,
  personal: true,
  community: true,
  needsConsent: true,
  categories: WorkerKind.literals,
};

const RewardStatus = Schema.Literals([
  "pending_verification",
  "pending_reward",
  "available",
  "under_review",
  "rejected",
  "reversed",
]);
export const WorkerReward = Schema.Struct({
  assignmentId: Schema.String,
  taskId: Schema.String,
  slot: Slot,
  status: RewardStatus,
  credits: Schema.Number,
  createdAt: Schema.String,
  releaseAt: Schema.NullOr(Schema.String),
  reason: Schema.NullOr(Schema.String),
});
export type WorkerReward = typeof WorkerReward.Type;
export const WorkerEarnings = Schema.Struct({
  earnedToday: Schema.Number,
  earnedAllTime: Schema.Number,
  available: Schema.Number,
  pending: Schema.Number,
  held: Schema.Number,
  day: Schema.String,
  slots: Schema.Array(
    Schema.Struct({
      slot: Slot,
      earnedToday: Schema.Number,
      earnedAllTime: Schema.Number,
    }),
  ),
  history: Schema.Array(WorkerReward),
});
export type WorkerEarnings = typeof WorkerEarnings.Type;

export const WorkerAdPlatform = Schema.Literals([
  "apple",
  "snapchat",
  "meta",
  "google",
  "microsoft",
  "pinterest",
  "booking",
  "linkedin",
  "x",
]);
export type WorkerAdPlatform = typeof WorkerAdPlatform.Type;
export const WorkerAdDomainId = AdLibraryPoll.fields.domainId;
export const WorkerAdSearchId = AdLibraryPoll.fields.searchId;

const WorkerAdActivity = { platform: WorkerAdPlatform };
const WorkerAdAccepted = {
  ...WorkerAdActivity,
  domainId: Schema.optionalKey(WorkerAdDomainId),
  searchId: Schema.optionalKey(WorkerAdSearchId),
};
const WorkerAdHistory = Schema.Union([
  Schema.Struct({
    ...WorkerAdAccepted,
    outcome: Schema.Literal("completed"),
    matchCount: Schema.Int.check(
      Schema.isBetween({ minimum: 0, maximum: MAX_AD_DISCOVERY_RESULTS }),
    ),
  }),
  Schema.Struct({
    ...WorkerAdAccepted,
    outcome: Schema.Literals(["unavailable", "access_denied"]),
  }),
  Schema.Struct({ ...WorkerAdActivity, outcome: Schema.Literal("failed") }),
]);

const ScanCount = Schema.Int.check(Schema.isGreaterThanOrEqualTo(0));
export const WorkerScanProgress = Schema.Struct({
  communityPeerCheck: Schema.optionalKey(Schema.Literal(true)),
  target: Schema.optionalKey(
    Schema.Struct({
      domain: Schema.String.check(Schema.isMaxLength(253)),
      path: Schema.String.check(Schema.isMaxLength(64)),
    }),
  ),
  startedAt: Schema.optionalKey(Schema.String),
  downloadedBytes: Schema.optionalKey(ScanCount),
  linkCount: Schema.optionalKey(ScanCount),
  targetDomainCount: Schema.optionalKey(ScanCount),
});
export type WorkerScanProgress = typeof WorkerScanProgress.Type;

export const WorkerScanHistory = Schema.Struct({
  ...WorkerScanProgress.fields,
  outcome: Schema.Literals([
    "complete",
    "unchanged",
    "incomplete",
    "denied",
    "failed",
    "submission_failed",
    "cancelled",
  ]),
});
export type WorkerScanHistory = typeof WorkerScanHistory.Type;

export const WorkerLastScan = Schema.Struct({
  ...WorkerScanHistory.fields,
  slot: Slot,
  finishedAt: Schema.String,
});

export const WorkerActivity = Schema.Struct({
  slot: Slot,
  assignmentId: Schema.NullOr(Schema.String),
  kind: Schema.NullOr(WorkerKind),
  step: Schema.Literals([
    "waiting",
    "loading",
    "rendering",
    "extracting",
    "submitting",
    "finished",
    "failed",
  ]),
  startedAt: Schema.NullOr(Schema.String),
  viewerAllowed: Schema.Boolean,
  estimatedRewardCredits: Schema.optionalKey(Schema.Number),
  adPlatform: Schema.optionalKey(WorkerAdPlatform),
  scan: Schema.optionalKey(WorkerScanProgress),
});
export type WorkerActivity = typeof WorkerActivity.Type;

export const WorkerHistory = Schema.Struct({
  assignmentId: Schema.String,
  slot: Slot,
  kind: WorkerKind,
  status: Schema.Literals(["completed", "failed", "cancelled"]),
  finishedAt: Schema.String,
  durationMs: Schema.optionalKey(Schema.Int.check(Schema.isGreaterThanOrEqualTo(0))),
  community: Schema.optionalKey(Schema.Boolean),
  adDiscovery: Schema.optionalKey(WorkerAdHistory),
  scan: Schema.optionalKey(WorkerScanHistory),
});
export type WorkerHistory = typeof WorkerHistory.Type;

const HttpStatus = Schema.Int.check(Schema.isBetween({ minimum: 100, maximum: 599 }));

export const WorkerDiagnostic = Schema.Union([
  Schema.Struct({
    category: Schema.Literal("queue"),
    httpStatus: Schema.optionalKey(HttpStatus),
    failedAt: Schema.String,
  }),
  Schema.Struct({
    category: Schema.Literal("task"),
    slot: Schema.optionalKey(Slot),
    taskKind: Schema.optionalKey(WorkerKind),
    failedAt: Schema.String,
  }),
]);
export type WorkerDiagnostic = typeof WorkerDiagnostic.Type;

export const WorkerDay = Schema.Struct({
  day: Schema.String,
  completed: Schema.Number,
  failed: Schema.Number,
  unavailable: Schema.Number,
  cancelled: Schema.Number,
  measured: Schema.Number,
  durationMs: Schema.Number,
  earned: Schema.optionalKey(Schema.Number),
});
export type WorkerDay = typeof WorkerDay.Type;

export const WorkerSnapshot = Schema.Struct({
  supported: Schema.Boolean,
  browserReady: Schema.Boolean,
  settings: WorkerSettings,
  running: Schema.Boolean,
  status: Schema.Literals(["paused", "waiting", "active", "blocked", "failed"]),
  reason: Schema.NullOr(Schema.String),
  lastFailure: Schema.optionalKey(WorkerDiagnostic),
  retryAt: Schema.optionalKey(Schema.String),
  profile: Schema.Union([WorkerProfileName, Schema.Literal("unknown")]),
  bytesToday: Schema.Number,
  remainingBytes: Schema.NullOr(Schema.Number),
  uploadMbps: Schema.Number,
  downloadMbps: Schema.Number,
  cpuPercent: Schema.NullOr(Schema.Number),
  memoryMb: Schema.NullOr(Schema.Number),
  maxWorkers: Schema.Number,
  workers: Schema.Array(WorkerActivity),
  earnings: Schema.NullOr(WorkerEarnings),
  earningsStatus: Schema.Literals(["loading", "fresh", "stale", "unavailable"]),
  history: Schema.Array(WorkerHistory),
  lastScans: Schema.optionalKey(Schema.Array(WorkerLastScan).check(Schema.isMaxLength(64))),
  daily: Schema.optionalKey(Schema.Array(WorkerDay)),
  hourly: Schema.optionalKey(Schema.Array(WorkerDay)),
});
export type WorkerSnapshot = typeof WorkerSnapshot.Type;

export class WorkerFailure extends Schema.TaggedError<
  WorkerFailure,
  { readonly brand: unique symbol }
>()("WorkerFailure", {
  message: Schema.String,
}) {}
const Frame = Schema.Struct({ assignmentId: Schema.String, dataUrl: Schema.NullOr(Schema.String) });
export const workerRpcs = [
  Rpc.make("amicited.workers.subscribe", { success: WorkerSnapshot, stream: true }),
  Rpc.make("amicited.workers.installBrowser", { success: WorkerSnapshot, error: WorkerFailure }),
  Rpc.make("amicited.workers.update", {
    payload: { settings: WorkerSettings },
    success: WorkerSnapshot,
    error: WorkerFailure,
  }),
  Rpc.make("amicited.workers.run", {
    payload: { running: Schema.Boolean },
    success: WorkerSnapshot,
    error: WorkerFailure,
  }),
  Rpc.make("amicited.workers.frame", {
    payload: { slot: Slot, assignmentId: Schema.String },
    success: Frame,
    error: WorkerFailure,
  }),
  Rpc.make("amicited.workers.review", {
    payload: { assignmentId: Schema.String },
    success: WorkerSnapshot,
    error: WorkerFailure,
  }),
];
