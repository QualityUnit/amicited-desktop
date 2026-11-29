import type { MessageId, ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { SqlError } from "effect/sql/SqlError";

export type ScheduledTaskRunEvent =
  | {
      type: "started";
      taskId: ScheduledTaskId;
      messageId: MessageId;
      scheduledAt: string | null;
      startedAt: string;
      trigger: "scheduled" | "manual" | "webhook";
    }
  | {
      type: "dispatched";
      messageId: MessageId;
      finishedAt: string;
      threadId: ThreadId | null;
      error: string | null;
    }
  | { type: "missed"; taskId: ScheduledTaskId; scheduledAt: string; finishedAt: string }
  | {
      type: "dispatchFailed";
      taskId: ScheduledTaskId;
      startedAt: string;
      error: string;
      finishedAt: string;
    };

export const ScheduledTaskRunObserver = Context.Reference<
  (event: ScheduledTaskRunEvent) => Effect.Effect<void, SqlError>
>("t3/scheduledTasks/RunObserver", { defaultValue: () => () => Effect.void });
