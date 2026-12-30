import * as Digest from "effect/crypto/Digest";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Hex from "effect/encoding/Hex";
import {
  LinkedInFailure,
  type LinkedInAction,
  type LinkedInState,
} from "@amicited/cloud-client/linkedin";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Directory, remote, type Session, type Binding } from "./Directory.ts";
import {
  accountProblem,
  assetIds,
  canEditJob,
  canRetryJob,
  failureReason,
  jobSummary,
  scheduleConflict,
  scheduledInstant,
} from "./Jobs.ts";
import { MemberApi } from "./MemberApi.ts";
import { type StoredJob, type Profile, type Store } from "./Store.ts";

export type Actor = { projectId: string; threadId: string };
type Changes = Extract<LinkedInAction, { action: "schedule" | "cancel" | "replace" | "retry" }>;
type Proposal = Omit<Extract<Changes, { action: "schedule" }>, "action" | "request_id">;
type Page = { limit?: number; offset?: number };
export type ToolInput =
  | Changes
  | ({ action: "list_accounts" | "list_assets" } & Page)
  | ({
      action: "list_jobs";
      from: string;
      to: string;
      account_id?: string;
      state?: LinkedInState;
    } & Page)
  | ({ action: "preview" } & Proposal)
  | { action: "get"; job_id: string }
  | { action: "review"; job_id: string; request_id: string; expected_revision: number }
  | {
      action: "session";
      account_id: string;
      request_id: string;
      operation: "connect" | "reconnect" | "forget";
    };

export function page<T>(items: readonly T[], { limit = 20, offset = 0 }: Page) {
  return { items: items.slice(offset, offset + limit), total: items.length };
}
export function lookupJob(
  jobs: readonly StoredJob[],
  id: string,
  revision?: number,
  actor?: Actor,
) {
  const job = jobs.find((j) => j.job_id === id && (!actor || j.project_id === actor.projectId));
  if (!job) return Effect.fail(new LinkedInFailure({ message: "NOT_FOUND" }));
  if (revision !== undefined && job.revision !== revision)
    return Effect.fail(new LinkedInFailure({ message: "STALE_REVISION" }));
  return Effect.succeed(job);
}
export function bound(profile: Profile, device_id: string): Binding {
  return {
    account_id: profile.account.account_id,
    identity_id: profile.identity_id,
    device_id,
    revision: profile.account.revision,
  };
}
export const validateTime = (proposal: Pick<Proposal, "run_at" | "timezone">, now: number) => {
  const at = scheduledInstant(proposal.run_at, proposal.timezone);
  if (at === undefined || at <= now)
    return Effect.fail(new LinkedInFailure({ message: "INVALID_TIME" }));
  return Effect.succeed(at);
};
const encode = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
export const makeQueue = Effect.fn("LinkedIn.makeQueue")(function* (store: Store) {
  const random = yield* SecureRandom.SecureRandom;
  const hashes = yield* Digest.Digest;
  const cloud = yield* Directory;
  const provider = yield* MemberApi;
  const validate = Effect.fn("LinkedIn.validate")(function* (
    scope: Session,
    input: Proposal,
    opts: { thread?: string; previous?: StoredJob; replacing?: string } = {},
  ) {
    const { thread, previous, replacing } = opts;
    const now = yield* Clock.currentTimeMillis;
    const profile = (yield* store.profiles(scope)).find(
      (p) => p.account.account_id === input.account_id,
    );
    if (!profile?.consent) return yield* new LinkedInFailure({ message: "CONSENT_REQUIRED" });
    yield* store.checkCooldown(now);
    if (input.delivery === "assisted" && profile.kind !== "assisted")
      return yield* new LinkedInFailure({ message: "DELIVERY_UNAVAILABLE" });
    if (profile.restricted_until && now < profile.restricted_until)
      return yield* new LinkedInFailure({
        message: "RATE_LIMITED",
        retryAfter: Math.ceil((profile.restricted_until - now) / 1000),
      });
    if (
      input.delivery === "automatic" &&
      (profile.kind !== "member_api" || !provider.available || input.post.kind === "article")
    )
      return yield* new LinkedInFailure({ message: "DELIVERY_UNAVAILABLE" });
    if (scheduleConflict(input, yield* store.jobs(scope), previous?.job_id ?? replacing))
      return yield* new LinkedInFailure({ message: "SCHEDULE_CONFLICT" });
    const required = assetIds(input.post);
    if (required.length) {
      const assets = yield* store.assets(scope, thread);
      if (required.some((id) => !assets.some((a) => a.asset_id === id)))
        return yield* new LinkedInFailure({ message: "ASSET_UNAVAILABLE" });
    }
    const row = yield* remote((signal) => cloud.get(scope, input.account_id, signal));
    const problem = accountProblem(row, store.deviceId);
    if (problem) return yield* new LinkedInFailure({ message: problem });
    if (
      row.connection_kind !== profile.kind ||
      row.operator_user_id !== profile.account.operator_user_id ||
      (previous &&
        (previous.profile_id !== profile.profile_id || previous.account_revision !== row.revision))
    )
      return yield* new LinkedInFailure({ message: "STALE_REVISION" });
    const current = { ...profile, account: row };
    yield* remote((signal) => cloud.check(scope, bound(current, store.deviceId), signal));
    return current;
  });
  const mutate = Effect.fn("LinkedIn.propose")(function* (
    scope: Session,
    input: Changes | Extract<ToolInput, { action: "review" | "session" }>,
    actor?: Actor,
  ) {
    const digest = Hex.encode(
      yield* hashes.digest(
        Digest.sha256,
        new TextEncoder().encode(yield* encode({ actor, input })),
      ),
    );
    const id = input.request_id;
    const prior = yield* store.replay(scope, id, digest);
    if (prior !== undefined) return prior;
    const prompt = { request_id: id, state: "prompt_requested" };
    const source = actor ? { thread_id: actor.threadId } : {};
    const previous =
      "job_id" in input
        ? yield* lookupJob(yield* store.jobs(scope), input.job_id, input.expected_revision, actor)
        : undefined;
    if (input.action === "review" || input.action === "session") {
      if (input.action === "session")
        yield* remote((signal) => cloud.get(scope, input.account_id, signal));
      return yield* store.transaction(
        Effect.gen(function* () {
          yield* store.setPrompt(
            scope,
            input.action === "review"
              ? { job_id: input.job_id, ...source }
              : { account_id: input.account_id, action: input.operation, ...source },
          );
          yield* store.record(scope, id, digest, prompt);
          return prompt;
        }),
      );
    }
    let job: StoredJob;
    if (input.action === "cancel") {
      if (!previous || !canEditJob(previous.state))
        return yield* new LinkedInFailure({ message: "INVALID_STATE" });
      job = {
        ...previous,
        state: "cancelled",
        revision: previous.revision + 1,
        reason: null,
        retry_at: null,
      };
    } else {
      if (
        previous &&
        (input.action === "retry" ? !canRetryJob(previous.state) : !canEditJob(previous.state))
      )
        return yield* new LinkedInFailure({ message: "INVALID_STATE" });
      const account_id = input.action === "schedule" ? input.account_id : previous?.account_id;
      const content = input.action === "retry" ? previous : input;
      if (!account_id || !content) return yield* new LinkedInFailure({ message: "NOT_FOUND" });
      const proposal = {
        account_id,
        post: content.post,
        delivery: content.delivery,
        run_at: input.run_at,
        timezone: input.timezone,
      };
      const now = yield* Clock.currentTimeMillis;
      yield* validateTime(proposal, now);
      const retryAt =
        previous?.retry_at && Date.parse(previous.retry_at) > now ? previous.retry_at : null;
      const threadId = actor?.threadId ?? null;
      const profile = yield* validate(scope, proposal, {
        ...(actor && { thread: actor.threadId }),
        ...(previous && { replacing: previous.job_id }),
      });
      if (previous && previous.profile_id !== profile.profile_id)
        return yield* new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
      const job_id = previous?.job_id ?? (yield* random.uuidV4());
      job = {
        ...proposal,
        job_id,
        revision: (previous?.revision ?? 0) + 1,
        attempt: (previous?.attempt ?? 1) + (input.action === "retry" ? 1 : 0),
        state: "awaiting_approval",
        evidence: "none",
        reason: retryAt ? "RATE_LIMITED" : null,
        retry_at: retryAt,
        account_revision: profile.account.revision,
        profile_id: profile.profile_id,
        project_id: actor?.projectId ?? previous?.project_id ?? null,
        thread_id: threadId,
        dispatch_id: previous ? yield* random.uuidV4() : job_id,
        task_id: null,
        receipt: null,
      };
    }
    return yield* store.transaction(
      Effect.gen(function* () {
        const result = jobSummary(yield* store.putJob(scope, job));
        yield* store.record(scope, id, digest, result);
        if (job.state === "awaiting_approval")
          yield* store.setPrompt(scope, { job_id: job.job_id, ...source });
        else yield* store.setPrompt(scope, null);
        return result;
      }),
    );
  });
  const preview = Effect.fn("LinkedIn.preview")(function* (
    scope: Session,
    input: Proposal,
    actor: Actor,
  ) {
    yield* validateTime(input, yield* Clock.currentTimeMillis);
    const { post, account_id, run_at, timezone, delivery } = input;
    const reason = yield* validate(scope, input, { thread: actor.threadId }).pipe(
      Effect.as(null),
      Effect.catchTags({ LinkedInFailure: (e) => Effect.succeed(failureReason(e.message)) }),
    );
    return {
      account_id,
      kind: post.kind,
      mode: post.kind === "article" ? post.mode : "publish",
      run_at,
      timezone,
      delivery,
      can_request: !reason,
      reason,
    };
  });
  const list = Effect.fn("LinkedIn.listJobs")(function* (
    scope: Session,
    input: Extract<ToolInput, { action: "list_jobs" }>,
    actor: Actor,
  ) {
    const from = Date.parse(input.from),
      to = Date.parse(input.to);
    if (!Number.isFinite(from) || !Number.isFinite(to) || to <= from || to - from > 93 * 86400000)
      return yield* new LinkedInFailure({ message: "INVALID_TIME" });
    return page(
      (yield* store.jobs(scope))
        .filter((job) => {
          const at = Date.parse(job.run_at);
          return (
            job.project_id === actor.projectId &&
            at >= from &&
            at < to &&
            (!input.account_id || input.account_id === job.account_id) &&
            (!input.state || input.state === job.state)
          );
        })
        .map(jobSummary),
      input,
    );
  });
  return { mutate, validate, preview, list };
});
