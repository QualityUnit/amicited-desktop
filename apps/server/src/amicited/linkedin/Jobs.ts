import type {
  LinkedInJob,
  LinkedInPost,
  LinkedInReason,
  LinkedInState,
} from "@amicited/cloud-client/linkedin";
import type { LinkedInAccount } from "@amicited/cloud-client/linkedinDirectory";

export const graceWindow = 15 * 60 * 1000;

const day = 24 * 60 * 60 * 1000;
const reservedStates: ReadonlySet<LinkedInState> = new Set([
  "queued",
  "sending",
  "awaiting_member",
  "member_scheduled",
  "published",
  "unverified",
]);
type ScheduledPost = Pick<LinkedInJob, "account_id" | "run_at" | "post">;
const draft = (post: LinkedInPost) => post.kind === "article" && post.mode === "draft";
function overLimit(times: number[], limit: number) {
  times.sort((a, b) => a - b);
  return times.some((start, i) => i + limit < times.length && times[i + limit]! - start < day);
}

// Cloud limits task issue times. Only this device knows the times selected for publication.
export function scheduleConflict(
  candidate: ScheduledPost,
  jobs: readonly (ScheduledPost & Pick<LinkedInJob, "job_id" | "state">)[],
  exclude?: string,
) {
  if (draft(candidate.post)) return false;
  const at = Date.parse(candidate.run_at);
  const workspace = [at],
    member = [at];
  for (const job of jobs) {
    if (job.job_id === exclude || !reservedStates.has(job.state) || draft(job.post)) continue;
    const time = Date.parse(job.run_at);
    const distance = Math.abs(time - at);
    if (distance >= day) continue;
    const same = job.account_id === candidate.account_id;
    if (distance < (same ? 60 : 5) * 60000) return true;
    workspace.push(time);
    if (same) member.push(time);
  }
  return overLimit(member, 3) || overLimit(workspace, 20);
}

export function scheduledInstant(runAt: string, zone: string) {
  const ms = Date.parse(runAt);
  if (!Number.isFinite(ms) || (zone !== "UTC" && !zone.includes("/"))) return undefined;
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hourCycle: "h23",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }).formatToParts(ms);
    const local = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
    const clock = `${local.year}-${local.month}-${local.day}T${local.hour}:${local.minute}:${local.second}`;
    return runAt.slice(0, 19) === clock ? ms : undefined;
  } catch {
    return undefined;
  }
}

export function jobSummary(job: LinkedInJob) {
  const {
    job_id,
    account_id,
    revision,
    attempt,
    run_at,
    timezone,
    delivery,
    state,
    evidence,
    reason,
    post,
  } = job;
  return {
    job_id,
    account_id,
    revision,
    attempt,
    run_at,
    timezone,
    delivery,
    state,
    evidence,
    reason,
    kind: post.kind,
    mode: post.kind === "article" ? post.mode : "publish",
  };
}

export function assetIds(post: LinkedInPost) {
  if (post.kind !== "article") return [];
  return [
    ...new Set([
      ...(post.cover_asset_id ? [post.cover_asset_id] : []),
      ...(post.blocks ?? []).flatMap((b) => (b.type === "image" ? [b.asset_id] : [])),
    ]),
  ];
}

export function failureReason(code: string): LinkedInReason {
  switch (code) {
    case "SCHEDULE_CONFLICT":
    case "RATE_LIMITED":
    case "CONSENT_REQUIRED":
    case "SESSION_EXPIRED":
    case "IDENTITY_MISMATCH":
    case "ACCOUNT_PAUSED":
    case "ASSET_UNAVAILABLE":
    case "BINDING_MISMATCH":
    case "PLAN_LOCKED":
    case "KEYRING_LOCKED":
    case "DELIVERY_UNAVAILABLE":
    case "PROVIDER_REFUSED":
    case "STALE_REVISION":
      return code;
    case "FORBIDDEN":
    case "OPERATOR_REQUIRED":
      return "ROLE_REVOKED";
    case "NOT_FOUND":
    case "RESERVATION_EXPIRED":
      return "REMOVED";
    default:
      return "CLOUD_UNAVAILABLE";
  }
}

export function accountProblem(row: LinkedInAccount, deviceId: string): LinkedInReason | null {
  if (row.plan_locked) return "PLAN_LOCKED";
  if (row.state === "paused") return "ACCOUNT_PAUSED";
  if (row.state !== "enabled" || !row.device_id) return "CONSENT_REQUIRED";
  if (row.device_id !== deviceId) return "BINDING_MISMATCH";
  return null;
}

export const canEditJob = (state: LinkedInState) =>
  state === "awaiting_approval" || state === "queued" || state === "blocked";
export const canRetryJob = (state: LinkedInState) => state === "failed" || state === "missed";
export const canDeleteJob = (state: LinkedInState) =>
  canRetryJob(state) || state === "cancelled" || state === "published" || state === "drafted";

export function memberOutcome(
  job: LinkedInJob,
  outcome: "drafted" | "member_scheduled" | "published" | "cancelled" | "absent" | "restricted",
  now: number,
): LinkedInState | undefined {
  const draft = job.post.kind === "article" && job.post.mode === "draft";
  if (job.state === "member_scheduled")
    return outcome === "cancelled" || outcome === "published" ? outcome : undefined;
  if (job.state !== "awaiting_member" && job.state !== "unverified") return undefined;
  if (outcome === "absent") return "failed";
  if (outcome === "restricted") return "unverified";
  if (draft) return outcome === "drafted" ? outcome : undefined;
  if (outcome === "member_scheduled" && job.delivery === "assisted" && Date.parse(job.run_at) > now)
    return outcome;
  return outcome === "published" ? outcome : undefined;
}
