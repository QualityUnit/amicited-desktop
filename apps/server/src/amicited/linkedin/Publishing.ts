import {
  LinkedInFailure,
  LinkedInJob,
  type LinkedInAction,
  type LinkedInChange,
  type LinkedInSnapshot,
} from "@amicited/cloud-client/linkedin";
import type { LinkedInDisplay } from "@amicited/cloud-client/linkedinDirectory";
import * as Clock from "effect/Clock";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as Stream from "effect/Stream";
import { makeDelivery } from "./Delivery.ts";
import { Directory, remote, type Session } from "./Directory.ts";
import { assetIds, jobSummary } from "./Jobs.ts";
import { lookupJob, makeQueue, page, type Actor, type ToolInput } from "./Queue.ts";
import { makeRoster } from "./Roster.ts";
import { makeStore } from "./Store.ts";

export class Publishing extends Context.Service<
  Publishing,
  {
    readonly display: (
      projectId: string,
      accountId: string,
      revision?: number,
    ) => Effect.Effect<LinkedInDisplay, LinkedInFailure>;
    readonly manage: (
      workspaceId: string,
      command: LinkedInAction,
    ) => Effect.Effect<LinkedInSnapshot, LinkedInFailure>;
    readonly tool: (actor: Actor, input: ToolInput) => Effect.Effect<unknown, LinkedInFailure>;
    readonly asset: (workspaceId: string, id: string) => Effect.Effect<string, LinkedInFailure>;
    readonly changes: (workspaceId: string, withMembers?: boolean) => Stream.Stream<LinkedInChange>;
    readonly tick: Effect.Effect<void, LinkedInFailure>;
    readonly reconcile: Effect.Effect<void, LinkedInFailure>;
  }
>()("t3/amicited/linkedin/Publishing") {}

const isFailure = Schema.is(LinkedInFailure);
const safeError = (e: unknown) =>
  isFailure(e) ? e : new LinkedInFailure({ message: "STORAGE_UNAVAILABLE" });
const localJob = Schema.decodeEffect(LinkedInJob);
export const layer = Layer.effect(
  Publishing,
  Effect.gen(function* () {
    const store = yield* makeStore.pipe(Effect.mapError(safeError));
    const queue = yield* makeQueue(store);
    const cloud = yield* Directory;
    const lock = yield* Semaphore.make(1);
    const changes = yield* PubSub.sliding<void>(1);
    const notify = PubSub.publish(changes, undefined).pipe(Effect.asVoid);
    const roster = yield* makeRoster(store, notify);
    const delivery = yield* makeDelivery(store, queue, roster);
    const session = Effect.fn("LinkedIn.session")(function* (id: string) {
      const scope = yield* remote(() => cloud.current());
      if (scope.id !== id) return yield* new LinkedInFailure({ message: "WORKSPACE_MISMATCH" });
      return scope;
    });
    const display = Effect.fn("LinkedIn.display")(function* (
      projectId: string,
      id: string,
      revision?: number,
    ) {
      const scope = yield* remote(() => cloud.current(projectId));
      const row = yield* remote((signal) => cloud.get(scope, id, signal));
      if (revision !== undefined && row.revision !== revision)
        return yield* new LinkedInFailure({ message: "STALE_REVISION" });
      return { display_name: row.display_name ?? null, avatar_base64: row.avatar_base64 ?? null };
    });
    const snapshot = Effect.fn("LinkedIn.snapshot")(function* (scope: Session) {
      const directory = yield* roster.list(scope);
      const jobs = yield* Effect.forEach(yield* store.jobs(scope), (job) => localJob(job));
      const assets = yield* store.assets(scope);
      yield* remote(() => cloud.confirm(scope));
      return {
        workspace_id: scope.id,
        ...directory,
        jobs,
        assets,
        retired_profiles: yield* store.retired(scope),
      };
    });
    const update = Effect.fn("LinkedIn.update")(function* (
      scope: Session,
      command: LinkedInAction,
    ) {
      switch (command.action) {
        case "refresh":
          break;
        case "reserve":
          yield* remote((signal) => cloud.reserve(scope, command.request_id, signal));
          break;
        case "prepare":
        case "authorize":
        case "connect":
          return yield* roster.connect(scope, command);
        case "cleared":
          yield* store.cleared(scope, command.profile_id);
          break;
        case "forget":
          yield* roster.forget(scope, command);
          break;
        case "dismiss":
          yield* store.setPrompt(scope, null);
          break;
        case "import":
          if (
            command.thread_id !== undefined &&
            (!command.thread_id || (yield* store.prompt(scope))?.thread_id !== command.thread_id)
          )
            return yield* new LinkedInFailure({ message: "STALE_REVISION" });
          yield* store.putAsset(scope, command);
          break;
        case "remove_asset": {
          if ((yield* store.jobs(scope)).some((j) => assetIds(j.post).includes(command.asset_id)))
            return yield* new LinkedInFailure({ message: "ASSET_IN_USE" });
          yield* store.removeAsset(scope, command.asset_id);
          break;
        }
        case "cancel":
        case "replace":
        case "retry":
        case "schedule":
          yield* queue.mutate(scope, command);
          break;
        case "approve":
        case "handoff":
        case "report":
        case "delete":
          yield* delivery.review(scope, command);
          break;
      }
    });
    const manage = Effect.fn("LinkedIn.manage")(
      function* (workspaceId: string, command: LinkedInAction) {
        const scope = yield* session(workspaceId);
        const authorization = yield* update(scope, command).pipe(
          Effect.ensuring(command.action === "refresh" ? Effect.void : notify),
        );
        const view = yield* snapshot(scope);
        return authorization ? { ...view, authorization } : view;
      },
      Effect.mapError(safeError),
      lock.withPermits(1),
    );
    const asset = Effect.fn("LinkedIn.readAsset")(function* (workspaceId: string, id: string) {
      return yield* store.asset(yield* session(workspaceId), id);
    }, Effect.mapError(safeError));
    const tool = Effect.fn("LinkedIn.tool")(
      function* (actor: Actor, input: ToolInput) {
        const scope = yield* remote(() => cloud.current(actor.projectId));
        switch (input.action) {
          case "list_accounts": {
            const { accounts } = yield* roster.list(scope);
            return page(
              accounts.map(
                ({
                  account_id,
                  display_name,
                  local_label,
                  status,
                  assisted,
                  automatic,
                  revision,
                }) => ({
                  account_id,
                  local_label: display_name ?? local_label,
                  status,
                  assisted,
                  automatic,
                  revision,
                }),
              ),
              input,
            );
          }
          case "list_assets":
            return page(yield* store.assets(scope, actor.threadId), input);
          case "list_jobs":
            return yield* queue.list(scope, input, actor);
          case "get":
            return jobSummary(
              yield* lookupJob(yield* store.jobs(scope), input.job_id, undefined, actor),
            );
          case "preview":
            return yield* queue.preview(scope, input, actor);
          default:
            return yield* queue.mutate(scope, input, actor).pipe(Effect.tap(() => notify));
        }
      },
      Effect.mapError(safeError),
      lock.withPermits(1),
    );
    const tick = Effect.gen(function* () {
      const scope = yield* remote(() => cloud.current()).pipe(Effect.option);
      if (scope._tag === "None") return;
      const due = yield* store.jobs(scope.value, yield* Clock.currentTimeMillis);
      if (!due.length) return;
      yield* Effect.forEach(due, (job) => delivery.deliver(scope.value, job), {
        discard: true,
      }).pipe(Effect.ensuring(notify));
    }).pipe(Effect.mapError(safeError), lock.withPermits(1));
    const reconcile = Effect.gen(function* () {
      const scope = yield* remote(() => cloud.current()).pipe(Effect.option);
      if (scope._tag === "None") return;
      const profiles = yield* store.profiles(scope.value);
      if ((yield* store.retired(scope.value)).length) yield* notify;
      if (profiles.length) yield* roster.list(scope.value);
    }).pipe(Effect.mapError(safeError), lock.withPermits(1));
    const pending = Effect.fn("LinkedIn.pendingSessions")(
      function* (id: string, withMembers: boolean) {
        const scope = yield* session(id);
        const retired = yield* store.retired(scope);
        const profiles = yield* store.profiles(scope);
        const close = profiles
          .filter(
            (p) => p.kind === "assisted" && (p.account.state === "paused" || p.account.plan_locked),
          )
          .map((p) => p.profile_id);
        if (!withMembers) return { retired, close };
        const members = profiles
          .filter((p) => p.consent)
          .map(({ account, label }) => ({
            account_id: account.account_id,
            display_name: account.display_name ?? label,
            avatar_base64: account.avatar_base64 ?? null,
          }));
        return { retired, close, members };
      },
      Effect.orElseSucceed(() => ({ retired: [], close: [] })),
    );
    const subscribe = (id: string, withMembers = false) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(changes);
          return Stream.concat(
            Stream.fromEffect(pending(id, withMembers)),
            Stream.fromSubscription(subscription).pipe(
              Stream.mapEffect(() => pending(id, withMembers)),
            ),
          );
        }),
      );
    return { display, manage, asset, tool, tick, reconcile, changes: subscribe };
  }),
);
