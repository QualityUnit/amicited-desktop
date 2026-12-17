import { WorkerKind } from "@amicited/cloud-client/workers";
import * as Schema from "effect/Schema";

const Id = Schema.String.check(Schema.isUUID(4));
export const WorkerAssignmentRef = Schema.Struct({ assignment_id: Id });
const Slot = Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 64 }));
const Credits = Schema.Number;
const SnapshotHtml = Schema.String.check(Schema.isMaxLength(512_000));
export const WORKER_INPUT_LIMIT = 192_000;
export const WORKER_EXCHANGE_LIMIT = 8;
const bounded = (max: number) => Schema.String.check(Schema.isMaxLength(max));

export const WorkerAssignment = Schema.Struct({
  assignment_id: Id,
  task_id: Id,
  slot: Slot,
  kind: WorkerKind,
  version: Schema.Literal(1),
  estimated_reward_credits: Schema.optionalKey(Credits),
  expires_at: Schema.String,
  input: Schema.Struct({
    url: bounded(4096),
    html: SnapshotHtml,
    viewer_allowed: Schema.optionalKey(Schema.Boolean),
  }),
});
export type WorkerAssignment = typeof WorkerAssignment.Type;

const WorkerResult = Schema.Union([
  Schema.Struct({ content: bounded(32_768) }),
  Schema.Struct({ structured_data: bounded(32_768) }),
  Schema.Struct({ links: Schema.Array(bounded(2048)).check(Schema.isMaxLength(64)) }),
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
