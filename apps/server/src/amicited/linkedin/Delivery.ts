import { LinkedInFailure, type LinkedInAction } from "@amicited/cloud-client/linkedin";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";
import { Directory, remote, type Session } from "./Directory.ts";
import { canDeleteJob, failureReason, graceWindow, memberOutcome } from "./Jobs.ts";
import { MemberApi } from "./MemberApi.ts";
import { bound, lookupJob, validateTime, type makeQueue } from "./Queue.ts";
import type { makeRoster } from "./Roster.ts";
import type { Profile, StoredJob, Store } from "./Store.ts";

type Review = Extract<LinkedInAction, { action: "approve" | "handoff" | "report" | "delete" }>;
const isFailure = Schema.is(LinkedInFailure);
const invalid = () => new LinkedInFailure({ message: "INVALID_STATE" });
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));

export const makeDelivery = Effect.fn("LinkedIn.makeDelivery")(function* (
  store: Store,
  queue: Effect.Success<ReturnType<typeof makeQueue>>,
  roster: Effect.Success<ReturnType<typeof makeRoster>>,
) {
  const cloud = yield* Directory;
  const provider = yield* MemberApi;
  const dispatch = Effect.fn("LinkedIn.dispatch")(function* (
    scope: Session,
    job: StoredJob,
    profile: Profile,
  ) {
    const task = yield* remote((signal) =>
      cloud.dispatch(scope, bound(profile, store.deviceId), job.dispatch_id, signal),
    );
    const remaining = Date.parse(task.expires_at) - (yield* Clock.currentTimeMillis);
    if (remaining <= 0 || remaining > 305000 || (job.task_id && job.task_id !== task.task_id))
      return yield* new LinkedInFailure({ message: "STALE_REVISION" });
    return task;
  });
  const restrict = Effect.fn("LinkedIn.restrict")(function* (
    scope: Session,
    profile: Profile,
    error: LinkedInFailure,
  ) {
    if (error.message === "RATE_LIMITED") {
      const until = (yield* Clock.currentTimeMillis) + (error.retryAfter ?? 86400) * 1000;
      yield* store.coolDown(until);
      yield* store.putProfile(scope, { ...profile, restricted_until: until });
    } else if (
      ["SESSION_EXPIRED", "IDENTITY_MISMATCH", "PROVIDER_REFUSED", "CONSENT_REQUIRED"].includes(
        error.message,
      )
    ) {
      yield* store.putProfile(scope, { ...profile, consent: false });
      yield* roster.stop(scope, profile.account.account_id, failureReason(error.message));
    }
  });
  const review = Effect.fn("LinkedIn.review")(function* (scope: Session, command: Review) {
    const job = yield* lookupJob(
      yield* store.jobs(scope),
      command.job_id,
      command.expected_revision,
    );
    const now = yield* Clock.currentTimeMillis;
    const revision = job.revision + 1;
    switch (command.action) {
      case "delete":
        if (!canDeleteJob(job.state)) return yield* invalid();
        yield* store.removeJob(scope, job);
        break;
      case "report": {
        const state = memberOutcome(job, command.outcome, now);
        if (!state) return yield* invalid();
        const restricted = command.outcome === "restricted";
        yield* store.putJob(scope, {
          ...job,
          revision,
          state,
          evidence: "member",
          reason: restricted ? "PROVIDER_REFUSED" : null,
        });
        if (restricted) {
          const profile = (yield* store.profiles(scope)).find(
            (p) => p.profile_id === job.profile_id,
          );
          if (profile)
            yield* restrict(scope, profile, new LinkedInFailure({ message: "PROVIDER_REFUSED" }));
        }
        break;
      }
      case "handoff":
      case "approve": {
        const resume = command.action === "handoff";
        if (job.state !== (resume ? "awaiting_member" : "awaiting_approval"))
          return yield* invalid();
        if (job.retry_at && Date.parse(job.retry_at) > now)
          return yield* new LinkedInFailure({
            message: "RATE_LIMITED",
            retryAfter: Math.ceil((Date.parse(job.retry_at) - now) / 1000),
          });
        yield* validateTime(job, now);
        const profile = yield* queue.validate(scope, job, { previous: job });
        if (job.delivery === "assisted") {
          const task = yield* dispatch(scope, job, profile).pipe(
            Effect.tapError((e) => {
              if (e.message !== "RATE_LIMITED" || resume) return Effect.void;
              const retry_at = iso(now + (e.retryAfter ?? 3600) * 1000);
              return store.putJob(scope, { ...job, revision, reason: "RATE_LIMITED", retry_at });
            }),
          );
          yield* validateTime(job, yield* Clock.currentTimeMillis);
          if (!resume) yield* store.claim(scope, job, task.task_id);
        } else {
          yield* store.putJob(scope, {
            ...job,
            revision,
            state: "queued",
            reason: null,
            retry_at: null,
          });
        }
        break;
      }
    }
    yield* store.setPrompt(scope, null);
  });
  const deliver = Effect.fn("LinkedIn.deliver")(function* (scope: Session, job: StoredJob) {
    const now = yield* Clock.currentTimeMillis;
    const revision = job.revision + 1;
    if (job.state === "sending" || job.state === "awaiting_member")
      return yield* store.putJob(scope, {
        ...job,
        revision,
        state: "unverified",
        reason: "OUTCOME_UNKNOWN",
      });
    if (job.state === "awaiting_approval" || now - Date.parse(job.run_at) > graceWindow)
      return yield* store.putJob(scope, {
        ...job,
        revision,
        state: "missed",
        reason: "MISSED_WINDOW",
      });
    if (job.state !== "queued" || job.delivery !== "automatic" || job.post.kind === "article")
      return yield* invalid();
    const post = job.post;
    const prepared = yield* Effect.gen(function* () {
      const profile = yield* queue.validate(scope, job, { previous: job });
      const task = yield* dispatch(scope, job, profile);
      const submit = yield* remote((signal) =>
        provider.prepare(profile.profile_id, profile.identity_id, post, now, signal),
      ).pipe(
        Effect.tapError((error) =>
          error.message === "RATE_LIMITED" ? restrict(scope, profile, error) : Effect.void,
        ),
      );
      yield* remote((signal) => cloud.check(scope, bound(profile, store.deviceId), signal));
      const at = yield* Clock.currentTimeMillis;
      if (at >= Date.parse(task.expires_at) || at - Date.parse(job.run_at) > graceWindow)
        return yield* new LinkedInFailure({ message: "STALE_REVISION" });
      return { task, profile, submit };
    }).pipe(Effect.catchTags({ LinkedInFailure: (e) => Effect.succeed(e) }));
    if (isFailure(prepared)) {
      const retry_at = prepared.retryAfter ? iso(now + prepared.retryAfter * 1000) : null;
      const blocked = yield* store.putJob(scope, {
        ...job,
        revision,
        state: "blocked",
        reason: failureReason(prepared.message),
        retry_at,
      });
      const p = (yield* store.profiles(scope)).find((p) => p.profile_id === job.profile_id);
      if (
        p &&
        ["IDENTITY_MISMATCH", "SESSION_EXPIRED", "PROVIDER_REFUSED"].includes(prepared.message)
      )
        yield* restrict(scope, p, prepared);
      return blocked;
    }
    // A restart after this durable claim can only ask the member to reconcile the outcome.
    const claimed = yield* store.claim(scope, job, prepared.task.task_id);
    const next = { ...claimed, revision: claimed.revision + 1 };
    const result = yield* remote(prepared.submit).pipe(Effect.catch((e) => Effect.succeed(e)));
    if (typeof result === "string")
      return yield* store.putJob(scope, {
        ...next,
        state: "published",
        evidence: "provider",
        receipt: result,
      });
    if (!["RATE_LIMITED", "SESSION_EXPIRED", "PROVIDER_REFUSED"].includes(result.message))
      return yield* store.putJob(scope, {
        ...next,
        state: "unverified",
        reason: "OUTCOME_UNKNOWN",
      });
    yield* restrict(scope, prepared.profile, result);
    const retry_at = result.retryAfter
      ? iso((yield* Clock.currentTimeMillis) + result.retryAfter * 1000)
      : null;
    return yield* store.putJob(scope, {
      ...next,
      state: "failed",
      reason: failureReason(result.message),
      retry_at,
    });
  });
  return { review, deliver };
});
