import {
  LinkedInFailure,
  type LinkedInAction,
  type LinkedInLocalAccount,
  type LinkedInReason,
} from "@amicited/cloud-client/linkedin";
import type { LinkedInAccount } from "@amicited/cloud-client/linkedinDirectory";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import { Directory, remote, type Session } from "./Directory.ts";
import { accountProblem, canEditJob } from "./Jobs.ts";
import { MemberApi } from "./MemberApi.ts";
import { bound } from "./Queue.ts";
import type { Profile, Store } from "./Store.ts";

export const makeRoster = Effect.fn("LinkedIn.makeRoster")(function* (
  store: Store,
  notify: Effect.Effect<void>,
) {
  const cloud = yield* Directory;
  const provider = yield* MemberApi;
  const random = yield* SecureRandom.SecureRandom;
  const lifetime = yield* Effect.scope;
  type Member = Awaited<ReturnType<typeof provider.connect>>;
  // Only the confirmed name and a resized photo may leave Desktop. An unfinished grant stays in memory.
  let pendingGrant:
    | {
        id: string;
        scope: Session;
        accountId: string;
        revision: number;
        profileId: string;
        expires: number;
        member: Pick<Member, "label" | "identityId" | "commit">;
      }
    | undefined;
  const expire = (id: string) =>
    Effect.sleep("5 minutes").pipe(
      Effect.tap(() =>
        Effect.sync(() => {
          if (pendingGrant?.id === id) pendingGrant = undefined;
        }),
      ),
      Effect.forkIn(lifetime),
    );
  const stop = Effect.fn("LinkedIn.stopAccount")(function* (
    scope: Session,
    id: string,
    reason: LinkedInReason,
  ) {
    for (const job of yield* store.jobs(scope)) {
      if (job.account_id !== id || job.state === "blocked") continue;
      if (canEditJob(job.state))
        yield* store.putJob(scope, {
          ...job,
          state: "blocked",
          reason,
          revision: job.revision + 1,
        });
      else if (job.state === "awaiting_member")
        yield* store.putJob(scope, {
          ...job,
          state: "unverified",
          reason: "OUTCOME_UNKNOWN",
          revision: job.revision + 1,
        });
    }
  });
  const purge = Effect.fn("LinkedIn.purge")(function* (scope: Session, p: Profile) {
    yield* store.putProfile(scope, { ...p, consent: false });
    yield* stop(scope, p.account.account_id, "REMOVED");
    if (p.kind === "member_api") yield* remote(() => provider.forget(p.profile_id));
    yield* store.transaction(store.dropProfile(scope, p));
    yield* notify;
  });
  const revoke = Effect.fn("LinkedIn.revoke")(function* (scope: Session, p: Profile) {
    yield* stop(scope, p.account.account_id, "ROLE_REVOKED");
    const inactive = { ...p, consent: false, revoking: true };
    yield* store.putProfile(scope, inactive);
    if (p.kind === "member_api") yield* remote(() => provider.forget(p.profile_id));
    const replacement = { ...inactive, revoking: false, profile_id: yield* random.uuidV4() };
    yield* store.transaction(
      Effect.gen(function* () {
        yield* store.dropProfile(scope, p);
        yield* store.putProfile(scope, replacement);
      }),
    );
    yield* notify;
    return replacement;
  });
  const connect = Effect.fn("LinkedIn.connect")(function* (
    scope: Session,
    command: Extract<LinkedInAction, { action: "connect" | "prepare" | "authorize" }>,
  ) {
    const { account_id, expected_revision } = command;
    const connection_kind =
      command.action === "prepare"
        ? "assisted"
        : command.action === "authorize"
          ? "member_api"
          : command.connection_kind;
    const row = yield* remote((signal) => cloud.get(scope, account_id, signal));
    if (row.revision !== expected_revision)
      return yield* new LinkedInFailure({ message: "STALE_REVISION" });
    const all = yield* store.profiles(scope);
    const previous = all.find((p) => p.account.account_id === account_id);
    if (previous?.revoking) return yield* new LinkedInFailure({ message: "KEYRING_LOCKED" });
    const now = yield* Clock.currentTimeMillis;
    yield* store.checkCooldown(now);
    if (previous?.restricted_until && previous.restricted_until > now)
      return yield* new LinkedInFailure({
        message: "RATE_LIMITED",
        retryAfter: Math.ceil((previous.restricted_until - now) / 1000),
      });
    if (
      row.plan_locked ||
      row.state === "paused" ||
      (row.state === "enabled" &&
        (!previous || row.device_id !== store.deviceId || previous.kind !== connection_kind))
    )
      return yield* new LinkedInFailure({ message: "BINDING_MISMATCH" });
    if (
      previous &&
      (previous.kind !== connection_kind ||
        previous.account.operator_user_id !== row.operator_user_id)
    )
      return yield* new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
    if (command.action === "authorize") {
      const profileId = previous?.profile_id ?? (yield* random.uuidV4());
      const member = yield* remote((signal) =>
        provider.connect(
          {
            profileId,
            workspaceId: scope.id,
            identityId: previous?.identity_id,
            otherIdentities: all
              .filter((p) => p.profile_id !== profileId)
              .map((p) => p.identity_id),
          },
          now,
          signal,
        ),
      ).pipe(
        Effect.tapError((e) =>
          e.message === "RATE_LIMITED"
            ? store.coolDown(now + (e.retryAfter ?? 86400) * 1000)
            : Effect.void,
        ),
      );
      yield* remote(() => cloud.confirm(scope));
      const id = yield* random.uuidV4();
      const { photo, ...grant } = member;
      pendingGrant = {
        id,
        scope,
        accountId: account_id,
        revision: expected_revision,
        profileId,
        expires: (yield* Clock.currentTimeMillis) + 300000,
        member: grant,
      };
      yield* expire(id);
      return { authorization_id: id, display_name: member.label, ...(photo ? { photo } : {}) };
    }
    const label = command.label.trim();
    const grant = connection_kind === "member_api" ? pendingGrant : undefined;
    if (
      connection_kind === "member_api" &&
      (command.action !== "connect" ||
        !grant ||
        grant.id !== command.authorization_id ||
        grant.scope.id !== scope.id ||
        grant.scope.email !== scope.email ||
        grant.expires <= now ||
        grant.accountId !== account_id ||
        grant.revision !== expected_revision ||
        grant.member.label !== label ||
        (previous &&
          (previous.profile_id !== grant.profileId ||
            previous.identity_id !== grant.member.identityId)))
    ) {
      return yield* new LinkedInFailure({ message: "AUTHORIZATION_EXPIRED" });
    }
    const changingMember = command.action === "prepare" && previous && previous.label !== label;
    if (changingMember && row.state !== "pending")
      return yield* new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
    const existing = changingMember ? undefined : previous;
    const identity_id =
      grant?.member.identityId ?? existing?.identity_id ?? store.assistedId(scope, label);
    const profile_id = grant?.profileId ?? existing?.profile_id ?? (yield* random.uuidV4());
    if (
      all.some(
        (p) =>
          p.account.account_id !== account_id &&
          (p.label.toLowerCase() === label.toLowerCase() || p.identity_id === identity_id),
      )
    )
      return yield* new LinkedInFailure({ message: "DUPLICATE_IDENTITY" });
    if (command.action === "prepare") {
      if (previous?.consent) return yield* new LinkedInFailure({ message: "INVALID_STATE" });
      yield* store.transaction(
        Effect.gen(function* () {
          if (previous && changingMember) yield* store.dropProfile(scope, previous);
          yield* store.putProfile(scope, {
            account: row,
            identity_id,
            profile_id,
            label,
            kind: "assisted",
            consent: false,
            restricted_until: null,
          });
        }),
      );
      return;
    }
    if (connection_kind === "assisted" && (!previous || previous.label !== label))
      return yield* new LinkedInFailure({ message: "CONSENT_REQUIRED" });
    if (grant) pendingGrant = undefined;
    if (previous) {
      yield* store.putProfile(scope, { ...previous, consent: false });
      yield* stop(scope, account_id, "CONSENT_REQUIRED");
    }
    const pending: Profile = {
      account: row,
      identity_id,
      profile_id,
      label,
      kind: connection_kind,
      consent: false,
      restricted_until: null,
    };
    yield* store.putProfile(scope, pending);
    const binding = bound(pending, store.deviceId);
    const account =
      row.state === "pending" || row.display_name !== label || command.avatar_base64 !== undefined
        ? yield* remote((signal) =>
            cloud.bind(scope, binding, connection_kind, label, command.avatar_base64, signal),
          )
        : row;
    yield* remote((signal) =>
      cloud.check(scope, { ...binding, revision: account.revision }, signal),
    );
    if (grant) yield* remote(grant.member.commit);
    yield* store.putProfile(scope, { ...pending, account, consent: true });
    yield* store.setPrompt(scope, null);
  });
  const forget = Effect.fn("LinkedIn.forget")(function* (
    scope: Session,
    command: Extract<LinkedInAction, { action: "forget" }>,
  ) {
    const p = (yield* store.profiles(scope)).find(
      (p) => p.account.account_id === command.account_id,
    );
    if (p) yield* purge(scope, p);
    yield* store.setPrompt(scope, null);
    yield* remote((signal) =>
      cloud.remove(scope, command.account_id, command.expected_revision, signal),
    ).pipe(
      Effect.catchIf(
        (e) => e.message === "NOT_FOUND",
        () => Effect.void,
      ),
    );
  });
  const list = Effect.fn("LinkedIn.roster")(function* (scope: Session) {
    const profiles = yield* Effect.forEach(yield* store.profiles(scope), (p) =>
      p.revoking ? revoke(scope, p) : Effect.succeed(p),
    );
    const byAccount = new Map(profiles.map((p) => [p.account.account_id, p]));
    const directory = yield* remote((signal) => cloud.list(scope, signal)).pipe(
      Effect.tapError((e) =>
        e.message === "FORBIDDEN"
          ? Effect.forEach(
              profiles.filter((p) => p.consent),
              (p) => revoke(scope, p),
              { discard: true },
            )
          : Effect.void,
      ),
      Effect.catchIf(
        (e) =>
          profiles.length > 0 &&
          ["CLOUD_UNAVAILABLE", "CHECK_UNAVAILABLE", "FORBIDDEN", "SESSION_EXPIRED"].includes(
            e.message,
          ),
        () => Effect.succeed(null),
      ),
    );
    const prompt = yield* store.prompt(scope);
    const rows = directory?.items ?? profiles.map((p) => p.account);
    if (directory) {
      for (const p of profiles) {
        const row = rows.find((a) => a.account_id === p.account.account_id);
        if (!row) {
          const removed = yield* remote((signal) =>
            cloud.get(scope, p.account.account_id, signal),
          ).pipe(
            Effect.as(false),
            Effect.catch((e) =>
              Effect.succeed(e.message === "NOT_FOUND" || e.message === "RESERVATION_EXPIRED"),
            ),
          );
          if (removed) yield* purge(scope, p);
        } else if (row.revision !== p.account.revision) {
          const problem = accountProblem(row, store.deviceId);
          const updated = { ...p, account: row };
          if (!problem && p.consent) {
            const revoked = yield* remote((signal) =>
              cloud.check(scope, bound(updated, store.deviceId), signal),
            ).pipe(
              Effect.as(false),
              Effect.catchIf(
                (e) => ["NOT_FOUND", "OPERATOR_REQUIRED", "FORBIDDEN"].includes(e.message),
                () => Effect.succeed(true),
              ),
            );
            if (revoked) {
              byAccount.set(row.account_id, yield* revoke(scope, updated));
              continue;
            }
          }
          yield* stop(scope, row.account_id, problem ?? "STALE_REVISION");
          yield* store.putProfile(scope, updated);
          yield* notify;
        }
      }
    }
    const now = yield* Clock.currentTimeMillis;
    const local = (row: LinkedInAccount): LinkedInLocalAccount => {
      const p = byAccount.get(row.account_id);
      const status = !directory
        ? "offline"
        : row.plan_locked
          ? "plan_locked"
          : row.state === "paused"
            ? "paused"
            : row.state === "pending"
              ? "unbound"
              : row.device_id !== store.deviceId || !p
                ? "other_device"
                : !p.consent || (p.restricted_until && now < p.restricted_until)
                  ? "needs_consent"
                  : "ready";
      const ready = status === "ready";
      return {
        ...row,
        connection_kind: row.connection_kind ?? p?.kind ?? null,
        local_label: p?.label ?? row.display_name ?? null,
        profile_id: p?.profile_id ?? null,
        status,
        automatic: ready && p?.kind === "member_api" && provider.available ? ["text", "link"] : [],
        assisted: ready && p?.kind === "assisted",
        requested:
          prompt && "account_id" in prompt && prompt.account_id === row.account_id
            ? prompt.action
            : null,
      };
    };
    return {
      accounts: rows.map(local),
      capacity: directory?.capacity ?? null,
      requesting_thread: prompt?.thread_id ?? null,
      needs_review: prompt && "job_id" in prompt ? prompt.job_id : null,
      api_available: provider.available,
    };
  });
  return { list, connect, forget, stop };
});
