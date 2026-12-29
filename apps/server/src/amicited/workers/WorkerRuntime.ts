import {
  defaultWorkerSettings,
  firstSetupWorkerSettings,
  WorkerActivity,
  WorkerAdDomainId,
  WorkerAdPlatform,
  WorkerAdSearchId,
  WorkerDay,
  WorkerDiagnostic,
  WorkerEarnings,
  WorkerHistory,
  WorkerLastScan,
  WorkerScanProgress,
  type WorkerProfileName,
  WorkerSettings,
  WorkerSnapshot,
} from "@amicited/cloud-client/workers";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Partition metadata is derived in the Promise-based worker runtime.
import * as NodeCrypto from "node:crypto";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";
import { cleanPartnerScan, partnerScanCounts, partnerScanTarget } from "./PartnerScan.ts";
import type { WorkerBrowser, WorkerView } from "./WorkerBrowser.ts";
import type { WorkerHostSnapshot } from "./WorkerHost.ts";
import {
  AdDiscoveryResult,
  CloudEarnings,
  PARTNER_SCAN_MAX_BYTES,
  PartnerScanResult,
  WORKER_EXCHANGE_LIMIT,
  WORKER_INPUT_LIMIT,
  WorkerAssignment,
  WorkerAssignmentRef,
  resultMatchesKind,
  validPartnerScan,
  WorkerExchangeResponse,
  WorkerResult,
  WorkerSubmission,
} from "./WorkerProtocol.ts";
import {
  type Direction,
  MAX_WORKER_EXCHANGE_BYTES,
  WorkerNetworkError,
  workerTransport,
} from "./WorkerTransport.ts";

const EXCHANGE_METADATA_RESERVE = 16_384;
const MAX_RESULT_BYTES = MAX_WORKER_EXCHANGE_BYTES - EXCHANGE_METADATA_RESERVE;
const resultLimit = (kind: WorkerAssignment["kind"]) =>
  kind === "website.discover_external_links"
    ? 3 * 1024 * 1024
    : kind === "ads.discover"
      ? 2 * 1024 * 1024
      : 512 * 1024;
const sizes = new WeakMap<WorkerSubmission["result"], number>();
function resultBytes(result: WorkerSubmission["result"]) {
  const size = sizes.get(result);
  if (size !== undefined) return size;
  const bytes = Buffer.byteLength(JSON.stringify(result), "utf8");
  sizes.set(result, bytes);
  return bytes;
}

const HISTORY_LIMIT = 100;
const NETWORK_TICK_MS = 1_000;
const MAX_IDLE_QUEUE_MS = 60_000;
const RENEW_BEFORE_MS = 60_000;
const MIN_CLAIM_BYTES = 4_096;
const TRANSFER_RESERVATION_BYTES = 512 * 1024;
const MAX_INPUT_BYTES = WORKER_EXCHANGE_LIMIT * WORKER_INPUT_LIMIT;
const SUBMISSION_RECOVERY_MS = 48 * 60 * 60 * 1_000;
const EARNINGS_INTERVAL_MS = 30_000;
const PERSONAL_EARNINGS_INTERVAL_MS = 300_000;

const ExecutionTiming = Schema.Struct({
  finishedAt: WorkerHistory.fields.finishedAt,
  durationMs: WorkerHistory.fields.durationMs.schema,
});
type ExecutionTiming = typeof ExecutionTiming.Type;
type HistoryDetails = Partial<
  Pick<WorkerHistory, "adDiscovery" | "community" | "durationMs" | "finishedAt" | "scan">
>;

const Pending = Schema.Struct({
  workspace: Schema.String,
  assignment: Schema.Struct({
    assignment_id: WorkerAssignment.fields.assignment_id,
    task_id: Schema.optionalKey(WorkerAssignment.fields.task_id),
    slot: WorkerAssignment.fields.slot,
    expires_at: Schema.String,
    kind: WorkerAssignment.fields.kind,
    community: Schema.Boolean,
    adPlatform: Schema.optionalKey(WorkerAdPlatform),
    adDomainId: Schema.optionalKey(WorkerAdDomainId),
    adSearchId: Schema.optionalKey(WorkerAdSearchId),
  }),
  submission: WorkerSubmission,
  timing: Schema.optionalKey(ExecutionTiming),
  scan: Schema.optionalKey(WorkerScanProgress),
});
type Pending = typeof Pending.Type;
const decodePending = Schema.decodeUnknownOption(Pending, { onExcessProperty: "error" });
const decodeResult = Schema.decodeUnknownSync(WorkerResult, { onExcessProperty: "error" });
const matchesAssignment = ({ assignment, submission, scan }: Pending) =>
  (scan?.communityPeerCheck
    ? assignment.kind === "website.discover_external_links" &&
      assignment.community &&
      assignment.task_id === assignment.assignment_id
    : assignment.task_id !== assignment.assignment_id) &&
  assignment.assignment_id === submission.assignment_id &&
  Number.isFinite(Date.parse(assignment.expires_at)) &&
  resultMatchesKind(assignment.kind, submission.result);
const isPartnerScanResult = Schema.is(PartnerScanResult);
const isAdDiscoveryResult = Schema.is(AdDiscoveryResult);

function adHistory(entry: Pending, accepted: boolean): WorkerHistory["adDiscovery"] {
  const { kind, community, adPlatform, adSearchId, adDomainId } = entry.assignment;
  if (kind !== "ads.discover" || community || !adPlatform) return undefined;
  const result = entry.submission.result;
  if (!accepted || !isAdDiscoveryResult(result)) return { platform: adPlatform, outcome: "failed" };
  const identity = {
    platform: adPlatform,
    ...(adDomainId ? { domainId: adDomainId } : {}),
    ...(adSearchId ? { searchId: adSearchId } : {}),
  };
  return result.unavailable
    ? { ...identity, outcome: result.reason === "access_denied" ? "access_denied" : "unavailable" }
    : { ...identity, outcome: "completed", matchCount: result.ads.length };
}

function pendingScanHistory(
  entry: Pending,
  outcome?: "submission_failed" | "cancelled",
): HistoryDetails {
  if (entry.assignment.kind !== "website.discover_external_links") return {};
  const result = entry.submission.result;
  return {
    scan: {
      ...(entry.scan ?? (isPartnerScanResult(result) ? partnerScanCounts(result) : {})),
      outcome: outcome ?? (isPartnerScanResult(result) ? result.scan_status : "failed"),
    },
  };
}

const Ledger = Schema.Record(Schema.String, Schema.Number);
export const WorkerState = Schema.Struct({
  deviceId: Schema.String.check(Schema.isUUID(4)),
  owner: Schema.NullOr(Schema.String),
  settings: WorkerSettings,
  running: Schema.Boolean,
  securityHolds: Schema.optionalKey(Schema.Array(Schema.String)),
  bytes: Ledger,
  pending: Schema.Array(Pending),
  daily: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(WorkerDay))),
  hourly: Schema.optionalKey(Schema.Record(Schema.String, Schema.Array(WorkerDay))),
  history: Schema.Record(Schema.String, Schema.Array(WorkerHistory)),
  lastScans: Schema.optionalKey(
    Schema.Record(Schema.String, WorkerSnapshot.fields.lastScans.schema),
  ),
  earnings: Schema.Record(Schema.String, WorkerEarnings),
  diagnostics: Schema.optionalKey(Schema.Record(Schema.String, WorkerDiagnostic)),
});
export type WorkerState = typeof WorkerState.Type;

const profiles = WorkerSettings.fields.profiles;
const StoredWorkerSettings = Schema.Struct({
  ...WorkerSettings.fields,
  profile: Schema.Union([WorkerSettings.fields.profile, Schema.Literal("ethernet")]),
  profiles: Schema.Struct({
    ...profiles.fields,
    ethernet: Schema.optionalKey(profiles.fields.wifi),
  }),
});
const decodeStoredState = Schema.decodeUnknownSync(
  Schema.Struct({
    ...WorkerState.fields,
    settings: StoredWorkerSettings,
    pending: Schema.Array(Schema.Unknown),
  }),
);

const lowerLimit = (first: number | null, second: number | null) =>
  first === null ? second : second === null ? first : Math.min(first, second);

export function decodeWorkerState(value: unknown): { state: WorkerState; migrated: boolean } {
  const stored = decodeStoredState(value);
  const { mobile, wifi, ethernet } = stored.settings.profiles;
  const previousProfile = stored.settings.profile;
  const bytes = new Map(Object.entries(stored.bytes));
  const unconfirmedCommunity = stored.settings.needsConsent && stored.settings.community;
  let migrated =
    ethernet !== undefined || previousProfile === "ethernet" || unconfirmedCommunity === true;
  for (const [key, count] of Object.entries(stored.bytes)) {
    if (!key.endsWith(":ethernet")) continue;
    const canonical = `${key.slice(0, -":ethernet".length)}:wifi`;
    bytes.set(canonical, (bytes.get(canonical) ?? 0) + count);
    bytes.delete(key);
    migrated = true;
  }
  const seen = new Set<string>();
  const pending: Pending[] = [];
  for (const raw of stored.pending) {
    const parsed = decodePending(raw);
    if (Option.isNone(parsed) || !matchesAssignment(parsed.value)) {
      migrated = true;
      continue;
    }
    const entry = parsed.value;
    const key = `${entry.workspace}:${entry.assignment.assignment_id}`;
    if (seen.has(key)) {
      migrated = true;
      continue;
    }
    seen.add(key);
    const { result } = entry.submission;
    const cleaned = isPartnerScanResult(result) ? cleanPartnerScan(result) : result;
    if (cleaned === result) {
      pending.push(entry);
      continue;
    }
    migrated = true;
    pending.push({ ...entry, submission: { ...entry.submission, result: cleaned } });
  }
  return {
    migrated,
    state: {
      ...stored,
      pending,
      settings: {
        ...stored.settings,
        community: !unconfirmedCommunity && stored.settings.community,
        profile: previousProfile === "ethernet" ? "wifi" : previousProfile,
        profiles: {
          mobile,
          wifi: ethernet
            ? {
                enabled: wifi.enabled && ethernet.enabled,
                downloadMbps: lowerLimit(wifi.downloadMbps, ethernet.downloadMbps),
                uploadMbps: lowerLimit(wifi.uploadMbps, ethernet.uploadMbps),
                dailyMb: lowerLimit(wifi.dailyMb, ethernet.dailyMb),
                workers: Math.min(wifi.workers, ethernet.workers),
              }
            : wifi,
        },
      },
      bytes: Object.fromEntries(bytes),
    },
  };
}

type Active = {
  activity: WorkerActivity;
  assignment: WorkerAssignment;
  controller: AbortController;
  view?: WorkerView;
};

interface WorkerAccount {
  readonly id: string;
  readonly owner: string;
}

interface Options {
  readonly supported: boolean;
  readonly serverOrigin?: string;
  readonly state: WorkerState;
  readonly write: (state: WorkerState) => Promise<void>;
  readonly publish: (snapshot: WorkerSnapshot) => void;
  readonly host: () => Promise<WorkerHostSnapshot>;
  readonly workspace: () => Promise<WorkerAccount | undefined>;
  readonly token: (workspace: string) => Promise<string | undefined>;
  readonly transport: ReturnType<typeof workerTransport>;
  readonly browser: WorkerBrowser;
  readonly browserReady?: () => Promise<boolean>;
  readonly now: () => number;
  readonly timezone: () => string;
  readonly jitter: () => number;
}

const unknownHost: WorkerHostSnapshot = {
  profile: "unknown",
  metered: false,
  idle: false,
  onPower: false,
  cpuPercent: null,
  memoryMb: null,
  online: false,
};

const isCommunity = (assignment: WorkerAssignment) =>
  assignment.community_peer_check === true || (assignment.estimated_reward_credits ?? 0) > 0;
const requiresDirectNetwork = (kind: WorkerAssignment["kind"]) =>
  kind === "ads.discover" || kind === "website.discover_external_links";
const isEligible = (settings: WorkerSettings, kind: WorkerAssignment["kind"], community: boolean) =>
  settings.categories.includes(kind) &&
  (community ? kind !== "ads.discover" && settings.community : settings.personal);

const isWorkerNetworkError = Schema.is(WorkerNetworkError);
const decodeExchange = Schema.decodeUnknownSync(WorkerExchangeResponse);
const decodeAssignment = Schema.decodeUnknownOption(WorkerAssignment);
const decodeAssignmentRef = Schema.decodeUnknownOption(WorkerAssignmentRef);
const decodeEarnings = Schema.decodeUnknownSync(CloudEarnings);

export const initialWorkerState = (deviceId: string, firstSetup = false): WorkerState => ({
  deviceId,
  owner: null,
  settings: firstSetup ? firstSetupWorkerSettings : defaultWorkerSettings,
  running: false,
  bytes: {},
  pending: [],
  history: {},
  earnings: {},
});

export class WorkerRuntime {
  private state: WorkerState;
  private host = unknownHost;
  private browserReady: boolean;
  private account: WorkerAccount | undefined;
  private readonly options: Options;
  private exchangeAt = 0;
  private rateLimitedUntil = 0;
  private batchLimit = WORKER_EXCHANGE_LIMIT;
  private idleQueueMs = 0;
  private lastEarningsAt = Number.NEGATIVE_INFINITY;
  private earningsStatus: WorkerSnapshot["earningsStatus"] = "unavailable";
  private transfer: AbortController | undefined;
  private storage = Promise.resolve();
  private reservation: { key: string; through: number; saved: Promise<void> } | undefined;
  private savedBytes: WorkerState["bytes"];
  private taskRuns = new Set<Promise<void>>();
  private active = new Map<number, Active>();
  private latest = new Map<number, WorkerActivity>();
  private releases = new Set<string>();
  private failures = 0;
  private taskFailed = false;
  private error: string | null = null;
  private bytes = { upload: 0, download: 0 };
  private rates = { upload: 0, download: 0 };
  private lastRateAt: number;
  private accountRead = 0;
  private lastHostAt = Number.NEGATIVE_INFINITY;
  private observedDay: string;
  private closed = false;
  private refreshing = false;
  private lastSnapshot: string | undefined;

  constructor(options: Options) {
    this.options = options;
    this.browserReady = !options.browserReady && options.supported;
    this.state = options.state;
    this.savedBytes = options.state.bytes;
    this.lastRateAt = options.now();
    this.observedDay = this.day();
  }

  private get workspace() {
    return this.account?.id;
  }

  private get partition() {
    return this.account && `${this.account.owner}:${this.account.id}`;
  }

  private day() {
    return new Intl.DateTimeFormat("sv-SE", { timeZone: this.options.timezone() }).format(
      this.options.now(),
    );
  }

  private profile(): WorkerProfileName | "unknown" {
    const { profile, metered } = this.state.settings;
    if (profile !== "auto") return profile;
    if (this.host.profile === "unknown" && !metered) return "unknown";
    if (metered || this.host.metered) return "mobile";
    return this.host.profile === "ethernet" ? "wifi" : this.host.profile;
  }

  private get limits() {
    const profile = this.profile();
    return profile === "unknown" ? undefined : this.state.settings.profiles[profile];
  }

  private get remaining() {
    const allowance = this.limits?.dailyMb;
    return allowance == null
      ? null
      : Math.max(0, Math.floor(allowance * 1_000_000) - this.dailyBytes);
  }

  private get dailyBytes() {
    return this.state.bytes[`${this.day()}:${this.profile()}`] ?? 0;
  }

  private get optedIn() {
    const { needsConsent, personal, community } = this.state.settings;
    return !needsConsent && (personal || community);
  }

  private get securityHold() {
    return this.account && this.state.securityHolds?.includes(this.account.owner);
  }

  private transportBlock() {
    if (!this.workspace) return "Sign in to an AmICited workspace.";
    if (!this.host.online) return "This device is offline.";
    if (!this.limits?.enabled) {
      return this.profile() === "unknown"
        ? "Select a connection profile to allow work on this network."
        : "Background work is off for this connection profile.";
    }
    if (this.remaining !== null && this.remaining < 1_024)
      return "Daily data limit reached. Workers resume at local midnight or when you raise the limit.";
    return null;
  }

  private executionBlock() {
    const transportBlock = this.transportBlock();
    if (transportBlock) return transportBlock;
    const settings = this.state.settings;
    if (!this.browserReady)
      return "Set up the internal browser in Settings to run background workers.";
    if (
      !settings.categories.some(
        (kind) => isEligible(settings, kind, false) || isEligible(settings, kind, true),
      )
    )
      return "Enable a task category to start work.";
    if (settings.powerOnly && !this.host.onPower) return "Waiting for external power.";
    if (settings.idleOnly && !this.host.idle) return "Waiting for this device to become idle.";
    if (
      settings.maxCpuPercent !== null &&
      (this.host.cpuPercent === null || this.host.cpuPercent >= settings.maxCpuPercent)
    ) {
      return "Waiting for CPU usage to fall below your limit.";
    }
    if (
      settings.maxMemoryMb !== null &&
      (this.host.memoryMb === null || this.host.memoryMb >= settings.maxMemoryMb)
    ) {
      return "Waiting for memory usage to fall below your limit.";
    }
    return null;
  }

  private buckets(
    partition: string,
    period: "daily" | "hourly",
    event?: WorkerHistory,
    earned?: number | Map<number, number>,
  ) {
    const saved = this.state[period]?.[partition];
    const hourly = period === "hourly";
    const hourMs = 3_600_000;
    const hourStart = (time: number) => Math.floor(time / hourMs) * hourMs;
    const iso = (time: number) => DateTime.formatIso(DateTime.makeUnsafe(time));
    const currentHour = hourStart(this.options.now());
    const today = hourly ? iso(currentHour) : this.day();
    const rows = new Map(saved?.map((row) => [row.day, row]));
    const oldest = hourly
      ? iso(currentHour - 23 * hourMs)
      : DateTime.formatIsoDateUtc(DateTime.subtract(DateTime.makeUnsafe(today), { days: 29 }));
    const get = (day: string): WorkerDay =>
      rows.get(day) ?? {
        day,
        completed: 0,
        failed: 0,
        unavailable: 0,
        cancelled: 0,
        measured: 0,
        durationMs: 0,
      };
    if (!saved && !hourly) {
      const previous = this.state.earnings[partition];
      if (previous) rows.set(previous.day, { ...get(previous.day), earned: previous.earnedToday });
    }
    const tasks = saved ? [] : (this.state.history[partition] ?? []);
    if (event || tasks.length) {
      const local = new Intl.DateTimeFormat("sv-SE", { timeZone: this.options.timezone() });
      for (const task of event ? [...tasks, event] : tasks) {
        const time = Date.parse(task.finishedAt);
        if (!Number.isFinite(time)) continue;
        const day = hourly ? iso(hourStart(time)) : local.format(time);
        const row = get(day);
        const outcome = task.adDiscovery?.outcome ?? task.scan?.outcome;
        const key =
          task.status === "completed" &&
          (outcome === "access_denied" || outcome === "unavailable" || outcome === "denied")
            ? "unavailable"
            : task.status;
        rows.set(day, {
          ...row,
          [key]: row[key] + 1,
          measured: row.measured + Number(task.durationMs !== undefined),
          durationMs: row.durationMs + (task.durationMs ?? 0),
        });
      }
    }
    if (typeof earned === "number") rows.set(today, { ...get(today), earned });
    if (earned instanceof Map) {
      for (let i = 0; i < 24; i++) {
        const time = currentHour - i * hourMs;
        const key = iso(time);
        rows.set(key, { ...get(key), earned: earned.get(time) ?? 0 });
      }
    }
    return [...rows.values()].filter((row) => row.day >= oldest && row.day <= today);
  }

  snapshot(): WorkerSnapshot {
    const partition = this.partition;
    const earnings = partition ? (this.state.earnings[partition] ?? null) : null;
    const lastFailure = partition ? this.state.diagnostics?.[partition] : undefined;
    const enabled = this.options.supported;
    const running = enabled && this.state.running && this.optedIn && !this.securityHold;
    const blocked = running ? this.executionBlock() : null;
    const retryAt =
      running && !blocked && this.failures > 0
        ? Option.getOrUndefined(Option.map(DateTime.make(this.exchangeAt), DateTime.formatIso))
        : undefined;
    const maxWorkers = enabled ? (this.limits?.workers ?? 0) : 0;
    const lastScans = partition ? this.state.lastScans?.[partition] : undefined;
    const pendingScans = new Map<number, WorkerActivity>();
    if (running && !blocked && partition) {
      for (const entry of this.state.pending) {
        const { assignment, scan } = entry;
        if (entry.workspace !== partition || assignment.kind !== "website.discover_external_links")
          continue;
        pendingScans.set(assignment.slot, {
          slot: assignment.slot,
          assignmentId: assignment.assignment_id,
          kind: assignment.kind,
          step: "submitting",
          startedAt: scan?.startedAt ?? null,
          viewerAllowed: false,
          scan: scan ?? {},
        });
      }
    }
    const slots = new Set([
      ...Array.from({ length: maxWorkers }, (_, index) => index + 1),
      ...this.active.keys(),
      ...pendingScans.keys(),
      ...(lastScans?.map(({ slot }) => slot) ?? []),
      ...(earnings?.slots.map(({ slot }) => slot) ?? []),
    ]);
    const day = this.day();
    return {
      supported: enabled,
      browserReady: this.browserReady,
      running,
      settings: this.state.settings,
      status: !running
        ? "paused"
        : blocked
          ? "waiting"
          : this.active.size
            ? "active"
            : this.error || this.taskFailed
              ? "failed"
              : pendingScans.size
                ? "active"
                : "waiting",
      reason: !enabled
        ? "Background workers are available in the desktop app."
        : this.securityHold
          ? "Workers paused for security review. Start workers manually after the restriction is lifted."
          : !this.optedIn
            ? "Choose how this device can participate."
            : (blocked ??
              (running
                ? (this.error ?? (this.taskFailed ? "A worker could not finish its task." : null))
                : null)),
      ...(lastFailure ? { lastFailure } : {}),
      ...(retryAt ? { retryAt } : {}),
      profile: this.profile(),
      bytesToday: this.dailyBytes,
      remainingBytes: this.remaining,
      uploadMbps: this.rates.upload,
      downloadMbps: this.rates.download,
      maxWorkers,
      workers: [...slots]
        .toSorted((left, right) => left - right)
        .map(
          (slot) =>
            this.active.get(slot)?.activity ??
            pendingScans.get(slot) ??
            this.latest.get(slot) ?? {
              slot,
              assignmentId: null,
              kind: null,
              step: "waiting",
              startedAt: null,
              viewerAllowed: false,
            },
        ),
      earnings,
      cpuPercent: this.host.cpuPercent,
      memoryMb: this.host.memoryMb,
      earningsStatus:
        this.earningsStatus === "fresh" && earnings?.day !== day ? "stale" : this.earningsStatus,
      daily: partition ? this.buckets(partition, "daily") : [],
      hourly: partition ? this.buckets(partition, "hourly") : [],
      ...(lastScans ? { lastScans } : {}),
      history: partition ? (this.state.history[partition] ?? []) : [],
    };
  }

  private publish() {
    const snapshot = this.snapshot();
    const serialized = JSON.stringify(snapshot);
    if (serialized === this.lastSnapshot) return;
    this.lastSnapshot = serialized;
    this.options.publish(snapshot);
  }

  private persist(next = this.state) {
    this.reservation = undefined;
    const saved = this.storage.then(async () => {
      await this.options.write(next);
      this.savedBytes = next.bytes;
    });
    this.storage = saved.catch(() => undefined);
    return saved;
  }

  private cancelActive(
    release: boolean,
    matches: (assignment: WorkerAssignment) => boolean = () => true,
  ) {
    for (const [slot, active] of this.active) {
      if (!matches(active.assignment)) continue;
      if (active.activity.step === "submitting") {
        this.active.delete(slot);
        continue;
      }
      if (release) this.releases.add(active.assignment.assignment_id);
      active.controller.abort();
      this.active.delete(slot);
      this.latest.delete(slot);
      this.record(active.assignment, "cancelled", {
        community: isCommunity(active.assignment),
        ...(active.activity.scan
          ? { scan: { ...active.activity.scan, outcome: "cancelled" } }
          : {}),
      });
    }
  }

  private stopTransfer() {
    this.transfer?.abort();
  }

  private resetExchange() {
    this.idleQueueMs = 0;
    this.exchangeAt = 0;
    this.error = null;
    this.failures = 0;
    this.taskFailed = false;
  }

  private enforce() {
    if (this.state.running && this.optedIn && !this.executionBlock()) return;
    this.stopTransfer();
    this.cancelActive(true);
  }

  async update(settings: WorkerSettings): Promise<WorkerSnapshot> {
    this.requireDesktop();
    const previous = this.state.settings;
    const previousProfile = this.profile();
    const previousLimits = this.limits;
    this.state = {
      ...this.state,
      settings,
      running: this.state.running && (settings.personal || settings.community),
    };
    const limitsChanged =
      previousProfile !== this.profile() ||
      previousLimits?.enabled !== this.limits?.enabled ||
      previousLimits?.dailyMb !== this.limits?.dailyMb ||
      previousLimits?.downloadMbps !== this.limits?.downloadMbps ||
      previousLimits?.uploadMbps !== this.limits?.uploadMbps;
    const consentChanged =
      previous.personal !== settings.personal ||
      previous.community !== settings.community ||
      previous.categories.join() !== settings.categories.join();
    if (limitsChanged || consentChanged) this.stopTransfer();
    if (limitsChanged) this.cancelActive(true, ({ kind }) => requiresDirectNetwork(kind));
    if (previous.showWorkerBrowser && !settings.showWorkerBrowser) {
      this.cancelActive(
        true,
        ({ kind, input, estimated_reward_credits }) =>
          kind === "ads.discover" &&
          input.discovery?.platform === "meta" &&
          input.viewer_allowed === true &&
          estimated_reward_credits === 0,
      );
    }
    if (
      (previous.personal && !settings.personal) ||
      (previous.community && !settings.community) ||
      previous.categories.some((category) => !settings.categories.includes(category))
    ) {
      this.cancelActive(
        true,
        (assignment) => !isEligible(settings, assignment.kind, isCommunity(assignment)),
      );
      this.clearRevokedPending(settings);
    }
    this.enforce();
    if (!this.optedIn && this.partition && this.state.earnings[this.partition])
      this.earningsStatus = "stale";
    this.resetExchange();
    this.publish();
    await this.persistOrPause();
    return this.snapshot();
  }

  async run(running: boolean): Promise<WorkerSnapshot> {
    this.requireDesktop();
    if (running && !this.optedIn)
      throw new Error("Choose how this device can participate before starting.");
    this.state = {
      ...this.state,
      running,
      ...(running && this.account && this.state.securityHolds
        ? {
            securityHolds: this.state.securityHolds.filter(
              (owner) => owner !== this.account?.owner,
            ),
          }
        : {}),
    };
    this.enforce();
    this.resetExchange();
    this.publish();
    await this.persistOrPause();
    return this.snapshot();
  }

  private requireDesktop() {
    if (!this.options.supported || this.closed)
      throw new Error("Background workers are available in the desktop app.");
  }

  private async persistOrPause(next = this.state) {
    try {
      await this.persist(next);
    } catch (error) {
      this.state = { ...this.state, running: false };
      this.enforce();
      this.publish();
      throw error;
    }
  }

  async frame(slot: number, assignmentId: string) {
    const active = this.active.get(slot);
    const view = active?.activity.assignmentId === assignmentId ? active.view : undefined;
    const dataUrl = await view?.capture();
    return {
      assignmentId,
      dataUrl: active === this.active.get(slot) && view === active?.view ? (dataUrl ?? null) : null,
    };
  }

  async review(assignmentId: string) {
    this.requireDesktop();
    if (this.transfer || this.transportBlock())
      throw new Error("Connect to a permitted network and try again.");
    const workspace = this.workspace;
    const partition = this.partition;
    if (!workspace || !partition) throw new Error("Sign in to request review.");
    await this.request(workspace, "earnings/review", { assignment_id: assignmentId });
    if (partition === this.partition && !this.transportBlock()) {
      await this.refreshEarnings(workspace, partition);
      this.publish();
    }
    return this.snapshot();
  }

  private recordFailure(diagnostic: WorkerDiagnostic) {
    const partition = this.partition;
    if (!partition) return;
    this.state = {
      ...this.state,
      diagnostics: { ...this.state.diagnostics, [partition]: diagnostic },
    };
    void this.persist().catch(() => undefined);
  }

  private record(
    assignment: Pick<WorkerAssignment, "assignment_id" | "slot" | "kind">,
    status: WorkerHistory["status"],
    details?: HistoryDetails,
  ) {
    const partition = this.partition;
    if (!partition) return;
    const event: WorkerHistory = {
      assignmentId: assignment.assignment_id,
      slot: assignment.slot,
      kind: assignment.kind,
      status,
      finishedAt: DateTime.formatIso(DateTime.makeUnsafe(this.options.now())),
      ...details,
    };
    const scan = event.scan;
    const last = this.state.lastScans?.[partition] ?? [];
    const lastScan: typeof WorkerLastScan.Type | undefined =
      scan && scan.outcome !== "cancelled"
        ? { ...scan, slot: event.slot, finishedAt: event.finishedAt }
        : undefined;
    this.state = {
      ...this.state,
      ...(lastScan
        ? {
            lastScans: {
              ...this.state.lastScans,
              [partition]: [lastScan, ...last.filter((item) => item.slot !== lastScan.slot)],
            },
          }
        : {}),
      daily: { ...this.state.daily, [partition]: this.buckets(partition, "daily", event) },
      hourly: { ...this.state.hourly, [partition]: this.buckets(partition, "hourly", event) },
      history: {
        ...this.state.history,
        [partition]: [event, ...(this.state.history[partition] ?? [])].slice(0, HISTORY_LIMIT),
      },
    };
    void this.persist().catch(() => undefined);
  }

  private clearRevokedPending(settings: WorkerSettings) {
    const partition = this.partition;
    if (!partition) return;
    const revoked = (pending: Pending) =>
      pending.workspace === partition &&
      !isEligible(settings, pending.assignment.kind, pending.assignment.community);
    const current = this.state.pending.filter(revoked);
    if (!current.length) return;
    this.state = {
      ...this.state,
      pending: this.state.pending.filter((pending) => !revoked(pending)),
    };
    for (const pending of current) {
      this.releases.add(pending.assignment.assignment_id);
      if (
        this.active.get(pending.assignment.slot)?.assignment.assignment_id ===
        pending.assignment.assignment_id
      )
        this.active.delete(pending.assignment.slot);
      this.record(pending.assignment, "cancelled", {
        ...pending.timing,
        ...pendingScanHistory(pending, "cancelled"),
        community: pending.assignment.community,
      });
    }
  }

  async refreshAccount() {
    if (!this.options.supported || this.closed) return;
    const read = ++this.accountRead;
    const account = await this.options.workspace();
    if (
      read !== this.accountRead ||
      this.closed ||
      (account?.id === this.account?.id && account?.owner === this.account?.owner)
    )
      return;
    this.stopTransfer();
    this.cancelActive(false);
    this.active.clear();
    this.latest.clear();
    this.releases.clear();
    this.resetExchange();
    this.account = account;
    const ownerChanged = account !== undefined && this.state.owner !== account.owner;
    if (ownerChanged) {
      this.state = {
        ...this.state,
        owner: account.owner,
        ...(this.state.owner
          ? {
              running: false,
              settings: {
                ...this.state.settings,
                personal: false,
                community: false,
                needsConsent: true,
                showWorkerBrowser: false,
                categories: this.state.settings.categories.filter(
                  (kind) => !requiresDirectNetwork(kind),
                ),
              },
            }
          : {}),
      };
    }
    const partition = this.partition;
    this.lastEarningsAt = Number.NEGATIVE_INFINITY;
    this.earningsStatus = partition && this.state.earnings[partition] ? "stale" : "unavailable";
    this.publish();
    if (ownerChanged) await this.persistOrPause();
  }

  async refreshBrowser() {
    if (!this.options.browserReady || this.closed) return;
    const ready = await this.options.browserReady().catch(() => false);
    if (this.browserReady !== ready) {
      this.browserReady = ready;
      this.publish();
    }
  }

  async sampleHost() {
    if (!this.options.supported || this.closed) return;
    const now = this.options.now();
    if (!this.optedIn && now - this.lastHostAt < 10_000) return;
    this.lastHostAt = now;
    const [host] = await Promise.all([
      this.options.host().catch(() => unknownHost),
      this.refreshBrowser(),
    ]);
    if (this.closed) return;
    const previousProfile = this.profile();
    const wasOnline = this.host.online;
    this.host = host;
    if (this.profile() !== previousProfile || host.online !== wasOnline) {
      this.stopTransfer();
      this.cancelActive(true, ({ kind }) => requiresDirectNetwork(kind));
      this.resetExchange();
      this.lastEarningsAt = Number.NEGATIVE_INFINITY;
    }
    if (this.state.running && this.optedIn) this.enforce();
    else if (this.transportBlock()) this.stopTransfer();
    const partition = this.partition;
    if (this.transportBlock() && partition && this.state.earnings[partition])
      this.earningsStatus = "stale";
    const day = this.day();
    if (day !== this.observedDay) {
      this.observedDay = day;
      this.lastEarningsAt = Number.NEGATIVE_INFINITY;
      this.resetExchange();
    }
    for (const active of this.active.values()) {
      if (
        active.activity.step !== "submitting" &&
        Date.parse(active.assignment.expires_at) <= now
      ) {
        active.controller.abort();
        this.finish(active.assignment, "failed", {
          community: isCommunity(active.assignment),
          ...(active.activity.scan ? { scan: { ...active.activity.scan, outcome: "failed" } } : {}),
        });
      }
    }
    const duration = now - this.lastRateAt;
    if (duration >= NETWORK_TICK_MS) {
      this.rates = {
        upload: Math.round((this.bytes.upload * 8) / duration / 10) / 100,
        download: Math.round((this.bytes.download * 8) / duration / 10) / 100,
      };
      this.bytes = { upload: 0, download: 0 };
      this.lastRateAt = now;
    }
    this.publish();
  }

  async tick() {
    if (!this.options.supported || this.closed || this.refreshing) return;
    this.refreshing = true;
    try {
      await this.refreshAccount();
      const workspace = this.workspace;
      const partition = this.partition;
      if (!workspace || !partition || this.transfer || this.transportBlock() || this.securityHold)
        return;
      const now = this.options.now();
      if (now < this.rateLimitedUntil) return;
      if (this.state.running && this.optedIn && !this.executionBlock() && now >= this.exchangeAt) {
        const owner = this.account?.owner;
        const profile = this.profile();
        const settings = this.state.settings;
        try {
          await this.exchange(workspace, partition);
        } catch (error) {
          if (owner && isWorkerNetworkError(error) && error.status === 423) {
            const holds = new Set(this.state.securityHolds);
            holds.add(owner);
            this.state = { ...this.state, securityHolds: [...holds] };
            if (owner === this.state.owner) {
              this.state = { ...this.state, running: false };
              this.resetExchange();
              this.enforce();
              this.latest.clear();
            }
            await this.persistOrPause();
            return;
          }
          if (
            partition !== this.partition ||
            !this.state.running ||
            this.executionBlock() ||
            this.closed ||
            profile !== this.profile() ||
            settings !== this.state.settings
          )
            return;
          this.failures += 1;
          const networkError = isWorkerNetworkError(error) ? error : undefined;
          const failedAt = this.options.now();
          const httpStatus = networkError?.status;
          this.error = httpStatus
            ? `Worker queue returned HTTP ${httpStatus}. Retrying automatically.`
            : "Unable to reach the worker queue. Retrying automatically.";
          this.recordFailure({
            category: "queue",
            ...(httpStatus ? { httpStatus } : {}),
            failedAt: DateTime.formatIso(DateTime.makeUnsafe(failedAt)),
          });
          this.exchangeAt = Math.max(
            this.rateLimitedUntil,
            failedAt +
              Math.max(
                (networkError?.retryAfterSeconds ?? 0) * 1000,
                Math.min(60_000, 1_000 * 2 ** this.failures) * (1 + this.options.jitter()),
              ),
          );
        }
      }
      if (partition !== this.partition || this.transfer || this.transportBlock() || this.closed)
        return;
      const earnings = this.state.earnings[partition];
      const interval =
        (this.state.settings.community && !this.idleQueueMs) ||
        earnings?.pending ||
        earnings?.held ||
        earnings?.history.some(
          ({ status }) => status === "pending_verification" || status === "pending_reward",
        )
          ? EARNINGS_INTERVAL_MS
          : PERSONAL_EARNINGS_INTERVAL_MS;
      if (now >= this.rateLimitedUntil && now - this.lastEarningsAt >= interval && this.optedIn) {
        await this.refreshEarnings(workspace, partition);
      }
    } catch {
      this.error = "Unable to update background worker state.";
    } finally {
      this.refreshing = false;
      this.publish();
    }
  }

  private async request(
    workspace: string,
    path: string,
    data?: unknown,
    params: Record<string, string> = {},
  ) {
    if (this.closed || this.transfer) throw new Error("Another worker request is running.");
    const controller = new AbortController();
    const account = this.account;
    const profile = this.profile();
    const limits = this.limits;
    this.transfer = controller;
    const signal = AbortSignal.any([controller.signal, AbortSignal.timeout(120_000)]);
    try {
      const token = await this.options.token(workspace);
      signal.throwIfAborted();
      if (!token || this.account !== account) throw new Error("Worker sign-in is unavailable.");
      return await this.options.transport(
        path,
        { workspace_id: workspace, ...params },
        token,
        signal,
        {
          speed: (direction) =>
            (direction === "upload" ? limits?.uploadMbps : limits?.downloadMbps) ?? null,
          charge: (bytes, direction) =>
            this.charge(bytes, direction, signal, profile, limits?.dailyMb ?? null),
        },
        data,
      );
    } catch (error) {
      if (isWorkerNetworkError(error) && error.status === 429)
        this.rateLimitedUntil = this.options.now() + (error.retryAfterSeconds || 30) * 1000;
      throw error;
    } finally {
      if (this.transfer === controller) this.transfer = undefined;
    }
  }

  private async charge(
    bytes: number,
    direction: Direction,
    signal: AbortSignal,
    profile: ReturnType<WorkerRuntime["profile"]>,
    limit: number | null,
  ) {
    if (direction === "upload") signal.throwIfAborted();
    const key = `${this.day()}:${profile}`;
    const previous = this.state.bytes[key] ?? 0;
    const remaining = limit === null ? null : Math.max(0, Math.floor(limit * 1_000_000) - previous);
    if (direction === "upload" && remaining !== null && bytes > remaining) {
      throw new Error("The daily data allowance cannot fit the next upload.");
    }
    const ledger =
      previous > 0
        ? this.state.bytes
        : Object.fromEntries(
            Object.entries(this.state.bytes)
              .toSorted(([a], [b]) => b.localeCompare(a))
              .slice(0, 28),
          );
    const total = previous + bytes;
    this.state = { ...this.state, bytes: { ...ledger, [key]: total } };
    this.bytes[direction] += bytes;
    if (remaining === null) return;
    if (bytes > remaining) {
      await this.persistOrPause();
      this.enforce();
      throw new Error("The daily data allowance has been reached.");
    }
    // Reserve ahead on disk so a crash cannot restore spent allowance. The next
    // regular state write replaces the reservation with the exact byte count.
    const reserved = this.reservation;
    if (reserved?.key === key && total <= reserved.through) return reserved.saved;
    const through = Math.min(previous + remaining, total + TRANSFER_RESERVATION_BYTES);
    const saved = this.persistOrPause({
      ...this.state,
      bytes: { ...this.state.bytes, [key]: through },
    });
    this.reservation = { key, through, saved };
    await saved;
  }

  private async refreshEarnings(workspace: string, partition: string) {
    this.lastEarningsAt = this.options.now();
    if (!this.state.earnings[partition]) {
      this.earningsStatus = "loading";
      this.publish();
    }
    const day = this.day();
    try {
      const response = decodeEarnings(
        await this.request(workspace, "earnings", undefined, { timezone: this.options.timezone() }),
      );
      if (partition !== this.partition || day !== this.day()) {
        this.lastEarningsAt = Number.NEGATIVE_INFINITY;
        return;
      }
      const deviceId = this.state.deviceId;
      const hourly =
        response.hourly &&
        new Map(
          response.hourly
            .filter((row) => row.device_id === deviceId)
            .map((row) => [Date.parse(row.hour), row.earned]),
        );
      const slots = response.slots
        .filter((slot) => slot.device_id === deviceId)
        .map((slot) => ({
          slot: slot.slot,
          earnedToday: slot.earned_today,
          earnedAllTime: slot.earned_all_time,
        }));
      const total = (key: "earnedToday" | "earnedAllTime") =>
        slots.reduce((sum, slot) => sum + Math.round(slot[key] * 1_000_000), 0) / 1_000_000;
      this.state = {
        ...this.state,
        hourly: {
          ...this.state.hourly,
          [partition]: this.buckets(partition, "hourly", undefined, hourly),
        },
        daily: {
          ...this.state.daily,
          [partition]: this.buckets(partition, "daily", undefined, total("earnedToday")),
        },
        earnings: {
          ...this.state.earnings,
          [partition]: {
            day,
            earnedToday: total("earnedToday"),
            earnedAllTime: total("earnedAllTime"),
            available: response.available ?? 0,
            pending: response.pending ?? 0,
            held: response.held ?? 0,
            slots,
            history: (response.history ?? [])
              .filter((row) => row.device_id === deviceId)
              .map((row) => ({
                assignmentId: row.assignment_id,
                taskId: row.task_id,
                slot: row.slot,
                status: row.status,
                credits: row.credits,
                createdAt: row.created_at,
                releaseAt: row.release_at ?? null,
                reason: row.reason ?? null,
              })),
          },
        },
      };
      await this.persistOrPause();
      if (partition === this.partition) this.earningsStatus = "fresh";
    } catch {
      if (partition === this.partition)
        this.earningsStatus = this.state.earnings[partition] ? "stale" : "unavailable";
    }
  }

  private async exchange(workspace: string, partition: string) {
    const now = this.options.now();
    const limit = this.limits?.workers ?? 0;
    const registered = Array.from({ length: limit }, (_, index) => index + 1);
    this.clearRevokedPending(this.state.settings);
    const pending: Pending[] = [];
    let bytes = 0;
    let removed = false;
    for (const entry of this.state.pending) {
      if (entry.workspace !== partition) continue;
      const expired = Date.parse(entry.assignment.expires_at) + SUBMISSION_RECOVERY_MS <= now;
      const size = resultBytes(entry.submission.result);
      const bound = matchesAssignment(entry);
      if (expired || !bound || size > resultLimit(entry.assignment.kind)) {
        this.failSubmission(entry, !expired && bound);
        removed = true;
        continue;
      }
      if (pending.length >= this.batchLimit || bytes + size > MAX_RESULT_BYTES) break;
      pending.push(entry);
      bytes += size;
    }
    const queued = this.state.pending.filter((entry) => entry.workspace === partition);
    const submitting = new Set(pending.map((entry) => entry.assignment.assignment_id));
    const occupied = new Set([
      ...[...this.active.values()]
        .filter((entry) => !submitting.has(entry.assignment.assignment_id))
        .map((entry) => entry.assignment.slot),
      ...queued.slice(pending.length).map((entry) => entry.assignment.slot),
    ]);
    const remaining = this.remaining ?? Infinity;
    const available = Math.max(
      0,
      Math.min(
        WORKER_EXCHANGE_LIMIT,
        limit - occupied.size,
        Math.floor((remaining - MIN_CLAIM_BYTES) / MIN_CLAIM_BYTES),
      ),
    );
    const slots = registered.filter((slot) => !occupied.has(slot)).slice(0, available);
    const maxInputBytes = Math.max(0, Math.min(MAX_INPUT_BYTES, remaining - MIN_CLAIM_BYTES));
    const releases = [...this.releases].slice(0, WORKER_EXCHANGE_LIMIT);
    const renewals = [...this.active.values()]
      .filter(
        (entry) =>
          entry.activity.step !== "submitting" &&
          Date.parse(entry.assignment.expires_at) <= now + RENEW_BEFORE_MS,
      )
      .toSorted(
        (left, right) =>
          Date.parse(left.assignment.expires_at) - Date.parse(right.assignment.expires_at),
      );
    if (!slots.length && !pending.length && !releases.length && !renewals.length) {
      if (removed) await this.persistOrPause();
      return;
    }
    const revision = this.state.settings;
    const request = {
      device_id: this.state.deviceId,
      enabled: true,
      personal_enabled: revision.personal,
      community_enabled: revision.community,
      ...(revision.personal && revision.categories.includes("website.discover_external_links")
        ? { partner_scans_enabled: true, partner_peer_checks_enabled: true }
        : {}),
      ...(revision.community && revision.categories.includes("website.discover_external_links")
        ? { community_partner_scans_enabled: true, community_peer_checks_enabled: true }
        : {}),
      slots,
      registered_slots: registered,
      capabilities: [...new Set(revision.categories)]
        .filter((kind) => kind !== "ads.discover" || revision.personal)
        .flatMap((kind) =>
          (kind === "ads.discover" ? [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] : [1]).map((version) => ({
            kind,
            version,
          })),
        ),
      max_input_bytes: maxInputBytes,
      submissions: pending.map((entry) => entry.submission),
      releases,
      renewals: renewals
        .slice(0, WORKER_EXCHANGE_LIMIT)
        .map((entry) => entry.assignment.assignment_id),
    };
    let response: typeof WorkerExchangeResponse.Type;
    try {
      response = decodeExchange(await this.request(workspace, "exchange", request));
    } catch (error) {
      if (
        partition === this.partition &&
        !this.closed &&
        revision === this.state.settings &&
        isWorkerNetworkError(error) &&
        (error.status === 413 || error.status === 422) &&
        pending.length
      ) {
        const first = pending[0];
        if (pending.length > 1) this.batchLimit = Math.floor(pending.length / 2);
        else if (first && this.state.pending.includes(first)) {
          this.failSubmission(first, true);
          await this.persistOrPause();
        }
      }
      throw error;
    }
    if (partition !== this.partition || this.closed) return;
    this.batchLimit = WORKER_EXCHANGE_LIMIT;
    const previousIdleMs = this.idleQueueMs;
    this.resetExchange();
    const minimumMs = Math.max(NETWORK_TICK_MS, response.retry_after_seconds * 1000);
    const idle =
      slots.length > 0 &&
      !response.assignments.length &&
      !this.active.size &&
      !pending.length &&
      !releases.length &&
      !renewals.length;
    if (idle)
      this.idleQueueMs = Math.min(MAX_IDLE_QUEUE_MS, Math.max(minimumMs, previousIdleMs * 2));
    const delay = Math.max(minimumMs, this.idleQueueMs);
    this.exchangeAt = this.options.now() + delay * (1 + this.options.jitter() * (idle ? 0.1 : 1));
    for (const id of releases) this.releases.delete(id);
    for (const acknowledgement of response.acknowledgements) {
      const entry = pending.find(
        (item) => item.assignment.assignment_id === acknowledgement.assignment_id,
      );
      if (entry && this.state.pending.includes(entry)) {
        const accepted = acknowledgement.status === "accepted";
        const adDiscovery = adHistory(entry, accepted);
        const scanHistory = pendingScanHistory(entry, accepted ? undefined : "submission_failed");
        const outcome = scanHistory.scan?.outcome;
        const completed = accepted && outcome !== "failed" && outcome !== "incomplete";
        this.finish(entry.assignment, completed ? "completed" : "failed", {
          ...entry.timing,
          ...scanHistory,
          community: entry.assignment.community,
          ...(adDiscovery ? { adDiscovery } : {}),
        });
      }
    }
    for (const renewed of response.renewals ?? []) {
      for (const active of this.active.values()) {
        if (active.assignment.assignment_id === renewed.assignment_id) {
          active.assignment = { ...active.assignment, expires_at: renewed.expires_at };
        }
      }
    }
    const remainingSubmissions = this.state.pending.filter(
      (entry) => entry.workspace === partition,
    );
    const reserved = new Set([
      ...this.active.keys(),
      ...remainingSubmissions.map((entry) => entry.assignment.slot),
    ]);
    const busyTasks = new Set([
      ...queued.map((entry) => entry.assignment.task_id),
      ...[...this.active.values()].map((entry) => entry.assignment.task_id),
    ]);
    const known = new Set([
      ...queued.map((entry) => entry.assignment.assignment_id),
      ...[...this.active.values()].map((entry) => entry.assignment.assignment_id),
      ...releases,
    ]);
    for (const raw of response.assignments) {
      const decoded = decodeAssignment(
        raw,
        typeof raw === "object" && raw !== null && "community_peer_check" in raw
          ? { onExcessProperty: "error" }
          : undefined,
      );
      if (Option.isNone(decoded)) {
        const ref = decodeAssignmentRef(raw);
        if (Option.isSome(ref) && !known.has(ref.value.assignment_id))
          this.releases.add(ref.value.assignment_id);
        this.taskFailed = true;
        this.recordFailure({
          category: "task",
          failedAt: DateTime.formatIso(DateTime.makeUnsafe(this.options.now())),
        });
        continue;
      }
      const assignment = decoded.value;
      if (known.has(assignment.assignment_id) || this.releases.has(assignment.assignment_id))
        continue;
      known.add(assignment.assignment_id);
      if (
        !this.state.running ||
        this.executionBlock() ||
        !slots.includes(assignment.slot) ||
        reserved.has(assignment.slot) ||
        busyTasks.has(assignment.task_id) ||
        assignment.slot > (this.limits?.workers ?? 0) ||
        reserved.size >= (this.limits?.workers ?? 0) ||
        !isEligible(this.state.settings, assignment.kind, isCommunity(assignment)) ||
        (assignment.kind === "website.discover_external_links" && !validPartnerScan(assignment)) ||
        !(Date.parse(assignment.expires_at) > this.options.now())
      ) {
        this.releases.add(assignment.assignment_id);
        continue;
      }
      reserved.add(assignment.slot);
      busyTasks.add(assignment.task_id);
      this.start(
        isCommunity(assignment) && assignment.input.viewer_allowed
          ? { ...assignment, input: { ...assignment.input, viewer_allowed: false } }
          : assignment,
        partition,
      );
    }
    if (
      this.releases.size ||
      (renewals.length > WORKER_EXCHANGE_LIMIT &&
        response.renewals?.some((entry) => Date.parse(entry.expires_at) > now + RENEW_BEFORE_MS)) ||
      (remainingSubmissions.length > 0 &&
        (remainingSubmissions.some((entry) => !queued.includes(entry)) ||
          (pending.length < queued.length &&
            pending.some((entry) => !remainingSubmissions.includes(entry)))))
    )
      this.exchangeAt = 0;
    await this.persistOrPause();
  }

  private failSubmission(entry: Pending, release: boolean) {
    if (release) this.releases.add(entry.assignment.assignment_id);
    this.finish(entry.assignment, "failed", {
      ...entry.timing,
      ...pendingScanHistory(entry, "submission_failed"),
      community: entry.assignment.community,
    });
  }

  private finish(
    assignment: Pick<WorkerAssignment, "assignment_id" | "slot" | "kind">,
    status: WorkerHistory["status"],
    details?: HistoryDetails,
  ) {
    if (status === "failed") {
      this.taskFailed = true;
      this.recordFailure({
        category: "task",
        slot: assignment.slot,
        taskKind: assignment.kind,
        failedAt: DateTime.formatIso(DateTime.makeUnsafe(this.options.now())),
      });
    }
    this.state = {
      ...this.state,
      pending: this.state.pending.filter(
        (pending) => pending.workspace !== this.partition || pending.assignment !== assignment,
      ),
    };
    this.record(assignment, status, details);
    const { slot } = assignment;
    const active = this.active.get(slot);
    if (active && active.assignment.assignment_id !== assignment.assignment_id) return;
    this.active.delete(slot);
    if (assignment.kind === "website.discover_external_links") {
      this.latest.delete(slot);
      return;
    }
    this.latest.set(slot, {
      slot,
      assignmentId: null,
      kind: assignment.kind,
      step: status === "completed" ? "finished" : "failed",
      startedAt: null,
      viewerAllowed: false,
    });
  }

  private start(assignment: WorkerAssignment, partition: string) {
    this.taskFailed = false;
    const { slot, kind, assignment_id } = assignment;
    const community = isCommunity(assignment);
    const adPlatform =
      kind === "ads.discover" && !community ? assignment.input.discovery?.platform : undefined;
    const adSearchId = adPlatform ? assignment.input.search_id : undefined;
    const controller = new AbortController();
    const isScan = kind === "website.discover_external_links";
    const target = isScan ? partnerScanTarget(assignment.input.url) : undefined;
    const startedAt = DateTime.formatIso(DateTime.makeUnsafe(this.options.now()));
    const active: Active = {
      assignment,
      controller,
      activity: {
        slot,
        kind,
        assignmentId: assignment_id,
        step: "loading",
        startedAt,
        viewerAllowed: false,
        ...(isScan
          ? {
              scan: {
                startedAt,
                ...(assignment.community_peer_check ? { communityPeerCheck: true } : {}),
                ...(target ? { target } : {}),
              },
            }
          : {}),
        ...(adPlatform ? { adPlatform } : {}),
        ...(assignment.estimated_reward_credits && assignment.estimated_reward_credits > 0
          ? { estimatedRewardCredits: assignment.estimated_reward_credits }
          : {}),
      },
    };
    this.active.set(slot, active);
    this.latest.delete(slot);
    let downloadedBytes: number | undefined;
    let lastDownloadReportAt = -Infinity;
    const report = (step: WorkerActivity["step"], view?: WorkerView) => {
      if (controller.signal.aborted || this.active.get(slot) !== active) return;
      const allowed = !isScan && assignment.input.viewer_allowed === true && view !== undefined;
      active.activity = { ...active.activity, step, viewerAllowed: allowed };
      if (active.activity.scan && downloadedBytes !== undefined) {
        active.activity = {
          ...active.activity,
          scan: { ...active.activity.scan, downloadedBytes },
        };
      }
      if (allowed && view) active.view = view;
      else delete active.view;
      this.publish();
    };
    const profile = this.profile();
    const limits = this.limits;
    const signal = controller.signal;
    const account = this.account;
    const metaProfile =
      kind === "ads.discover" &&
      assignment.input.discovery?.platform === "meta" &&
      assignment.input.viewer_allowed === true &&
      assignment.estimated_reward_credits === 0 &&
      this.state.settings.personal &&
      account?.owner &&
      account.id
        ? {
            digest: NodeCrypto.createHash("sha256")
              .update(JSON.stringify([this.options.serverOrigin ?? "", account.owner, account.id]))
              .digest("hex"),
            show: this.state.settings.showWorkerBrowser === true,
          }
        : undefined;
    const execution = (async () => {
      const started = this.options.now();
      const elapsed = () => {
        const finished = this.options.now();
        return {
          durationMs: Math.max(0, Math.round(finished - started)),
          finishedAt: DateTime.formatIso(DateTime.makeUnsafe(finished)),
        };
      };
      let timing: ExecutionTiming | undefined;
      try {
        const raw = await this.options.browser.execute(
          assignment,
          signal,
          report,
          {
            speed: (direction) => {
              const mbps =
                (direction === "upload" ? limits?.uploadMbps : limits?.downloadMbps) ?? null;
              return mbps === null
                ? null
                : mbps / Math.max(this.limits?.workers ?? 1, this.active.size);
            },
            charge: async (bytes, direction) => {
              await this.charge(bytes, direction, signal, profile, limits?.dailyMb ?? null);
              if (
                !isScan ||
                direction !== "download" ||
                signal.aborted ||
                this.active.get(slot) !== active
              )
                return;
              downloadedBytes = Math.min((downloadedBytes ?? 0) + bytes, PARTNER_SCAN_MAX_BYTES);
              const now = this.options.now();
              if (now - lastDownloadReportAt < NETWORK_TICK_MS) return;
              lastDownloadReportAt = now;
              report("loading");
            },
          },
          metaProfile,
        );
        if (controller.signal.aborted || this.active.get(slot) !== active) return;
        timing = elapsed();
        const decoded = decodeResult(raw);
        const result = isPartnerScanResult(decoded) ? cleanPartnerScan(decoded) : decoded;
        if (!resultMatchesKind(kind, result)) throw new Error("Unexpected worker result.");
        if (resultBytes(result) > resultLimit(kind))
          throw new Error("Worker result exceeded the size limit.");
        if (active.activity.scan && isPartnerScanResult(result)) {
          downloadedBytes = result.download_bytes;
          active.activity = {
            ...active.activity,
            scan: { ...active.activity.scan, ...partnerScanCounts(result) },
          };
        }
        report("submitting");
        this.state = {
          ...this.state,
          pending: [
            ...this.state.pending,
            {
              workspace: partition,
              assignment: {
                assignment_id,
                task_id: assignment.task_id,
                kind,
                slot,
                expires_at: active.assignment.expires_at,
                community,
                ...(adPlatform ? { adPlatform } : {}),
                ...(adSearchId ? { adSearchId } : {}),
                ...(adSearchId && assignment.input.domain_id
                  ? { adDomainId: assignment.input.domain_id }
                  : {}),
              },
              submission: { assignment_id, result },
              timing,
              ...(active.activity.scan ? { scan: active.activity.scan } : {}),
            },
          ],
        };
        await this.persistOrPause();
        if (this.failures === 0) this.exchangeAt = 0;
      } catch {
        if (controller.signal.aborted || this.active.get(slot) !== active) return;
        this.finish(assignment, "failed", {
          ...(timing ?? elapsed()),
          community,
          ...(active.activity.scan ? { scan: { ...active.activity.scan, outcome: "failed" } } : {}),
        });
        this.releases.add(assignment_id);
        if (this.failures === 0) this.exchangeAt = 0;
      } finally {
        this.publish();
      }
    })();
    this.taskRuns.add(execution);
    void execution.finally(() => this.taskRuns.delete(execution));
  }

  async dispose() {
    this.closed = true;
    this.stopTransfer();
    this.cancelActive(false);
    await Promise.allSettled([...this.taskRuns, this.storage]);
    if (this.savedBytes !== this.state.bytes) await this.persist();
  }
}
