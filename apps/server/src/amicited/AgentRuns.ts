import type { AgentRun, ScheduledTaskId } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as SqlClient from "effect/sql/SqlClient";

import * as AnalyticsService from "../telemetry/AnalyticsService.ts";
import {
  ScheduledTaskRunObserver,
  type ScheduledTaskRunEvent,
} from "../scheduledTasks/ScheduledTaskRunObserver.ts";

const migrate = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      yield* sql`
      CREATE TABLE IF NOT EXISTS amicited_agents_migrations (
        migration_id INTEGER PRIMARY KEY,
        applied_at TEXT NOT NULL
      )
    `;
      const applied = new Set(
        (yield* sql<{
          migration_id: number;
        }>`SELECT migration_id FROM amicited_agents_migrations`).map((row) => row.migration_id),
      );
      const at = DateTime.formatIso(yield* DateTime.now);
      if (!applied.has(1)) {
        yield* sql`
      CREATE TABLE amicited_agents (
        task_id TEXT PRIMARY KEY REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
        description TEXT,
        template_id TEXT
      )
    `;
        yield* sql`
      CREATE TABLE amicited_agent_runs (
        id TEXT PRIMARY KEY,
        task_id TEXT NOT NULL REFERENCES scheduled_tasks(task_id) ON DELETE CASCADE,
        sort_at TEXT NOT NULL,
        scheduled_at TEXT,
        started_at TEXT,
        finished_at TEXT,
        status TEXT NOT NULL,
        trigger TEXT NOT NULL,
        thread_id TEXT,
        error TEXT
      )
    `;
        yield* sql`CREATE INDEX amicited_agent_runs_task ON amicited_agent_runs(task_id, sort_at DESC)`;
        yield* sql`
      CREATE TABLE amicited_agent_drafts (
        id TEXT PRIMARY KEY,
        thread_id TEXT NOT NULL UNIQUE,
        project_id TEXT NOT NULL,
        name TEXT NOT NULL,
        description TEXT NOT NULL,
        instruction TEXT NOT NULL,
        schedule_json TEXT
      )
    `;
        yield* sql`INSERT INTO amicited_agents_migrations VALUES (1, ${at})`;
      }
      if (!applied.has(2)) {
        // A finished draft keeps its agent so the chat card can link to it.
        yield* sql`ALTER TABLE amicited_agent_drafts ADD COLUMN task_id TEXT`;
        yield* sql`INSERT INTO amicited_agents_migrations VALUES (2, ${at})`;
      }
      if (!applied.has(3)) {
        yield* sql`ALTER TABLE amicited_agents ADD COLUMN color TEXT`;
        yield* sql`ALTER TABLE amicited_agents ADD COLUMN avatar TEXT`;
        yield* sql`INSERT INTO amicited_agents_migrations VALUES (3, ${at})`;
      }
    }),
  );
});

export const layerObserver = Layer.effect(
  ScheduledTaskRunObserver,
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* migrate;
    return Effect.fn("AmicitedAgents.recordAttempt")(function* (event: ScheduledTaskRunEvent) {
      switch (event.type) {
        case "started":
          yield* sql`
            INSERT INTO amicited_agent_runs (id, task_id, sort_at, scheduled_at, started_at, status, trigger)
            VALUES (${event.messageId}, ${event.taskId}, ${event.scheduledAt ?? event.startedAt},
              ${event.scheduledAt}, ${event.startedAt}, 'running', ${event.trigger})
            ON CONFLICT(id) DO NOTHING
          `;
          break;
        case "dispatched":
          yield* sql`
            UPDATE amicited_agent_runs
            SET thread_id = COALESCE(${event.threadId}, (
                  SELECT thread_id FROM orchestration_v2_projection_messages WHERE message_id = ${event.messageId}
                )),
                finished_at = CASE WHEN ${event.threadId} IS NULL THEN ${event.finishedAt} END,
                status = CASE WHEN ${event.threadId} IS NULL THEN 'failed' ELSE 'running' END,
                error = ${event.error}
            WHERE id = ${event.messageId} AND status = 'running'
          `;
          break;
        case "missed":
          yield* sql`
            INSERT INTO amicited_agent_runs (id, task_id, sort_at, scheduled_at, finished_at, status, trigger)
            VALUES (${`missed:${event.taskId}:${event.scheduledAt}`}, ${event.taskId},
              ${event.scheduledAt}, ${event.scheduledAt}, ${event.finishedAt}, 'missed', 'scheduled')
            ON CONFLICT(id) DO NOTHING
          `;
          break;
        case "dispatchFailed":
          yield* sql`
            UPDATE amicited_agent_runs
            SET finished_at = ${event.finishedAt}, status = 'failed', error = ${event.error}
            WHERE task_id = ${event.taskId} AND started_at = ${event.startedAt}
              AND status = 'running' AND thread_id IS NULL
          `;
          break;
      }
    });
  }),
);

interface SettledRun {
  readonly task_id: string;
  readonly trigger: string;
  readonly status: string;
}

export const finishRuns = Effect.fn("AmicitedAgents.finishRuns")(function* (
  messageId: string | null,
) {
  const sql = yield* SqlClient.SqlClient;
  if (messageId !== null) {
    const match =
      yield* sql`SELECT id FROM amicited_agent_runs WHERE id = ${messageId} AND status = 'running'`.pipe(
        NodeSqliteClient.readOnly,
      );
    if (!match.length) return false;
  }
  const candidates =
    messageId === null ? sql`status = 'running'` : sql`id = ${messageId} AND status = 'running'`;
  // The initiating message identifies the run even when several attempts share a chat.
  const updated = yield* sql<SettledRun>`
    UPDATE amicited_agent_runs AS agent
    SET thread_id = run.thread_id,
        finished_at = run.completed_at,
        status = CASE WHEN run.status = 'completed' THEN 'done' ELSE 'failed' END,
        error = CASE WHEN run.status = 'completed' THEN NULL ELSE
          CASE WHEN run.status = 'interrupted' THEN ''
               WHEN run.provider = 'codex' THEN 'Codex · '
               WHEN run.provider = 'claudeAgent' THEN 'Claude · '
               ELSE run.provider || ' · ' END || COALESCE(
          (SELECT json_extract(item.payload_json, '$.failure.message')
           FROM orchestration_v2_projection_turn_items AS item
           WHERE item.run_id = run.run_id AND item.type = 'error' ORDER BY item.ordinal DESC LIMIT 1),
          CASE WHEN run.status = 'interrupted' THEN 'The run was interrupted.' ELSE 'The chat could not finish.' END
        ) END
    FROM orchestration_v2_projection_messages AS message
    JOIN orchestration_v2_projection_runs AS run ON run.run_id = message.run_id
    WHERE agent.id IN (SELECT id FROM amicited_agent_runs WHERE ${candidates})
      AND agent.id = message.message_id
      AND run.status IN ('completed', 'failed', 'interrupted')
    RETURNING task_id, trigger, status
  `;
  yield* recordSettled(updated);
  return updated.length > 0;
});

/** Counts each finished agent or audit run once, where every run is settled. */
const recordSettled = Effect.fn("AmicitedAgents.recordSettled")(
  function* (runs: ReadonlyArray<SettledRun>) {
    const analytics = yield* Effect.serviceOption(AnalyticsService.AnalyticsService);
    if (Option.isNone(analytics) || runs.length === 0) return;
    const sql = yield* SqlClient.SqlClient;
    for (const run of runs) {
      const [agent] = yield* sql`SELECT 1 FROM amicited_agents WHERE task_id = ${run.task_id}`;
      // The issues feature creates the audits table; before that no task is an audit.
      const [audit] = agent
        ? [undefined]
        : yield* sql`SELECT 1 FROM amicited_issue_audits WHERE task_id = ${run.task_id}`.pipe(
            Effect.orElseSucceed(() => []),
          );
      if (!agent && !audit) continue;
      yield* analytics.value.record(agent ? "amicited.agent.run" : "amicited.audit.run", {
        trigger: run.trigger,
        outcome: run.status,
      });
    }
  },
  Effect.ignoreCause({ log: true }),
);

export const recoverRuns = Effect.fn("AmicitedAgents.recoverRuns")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* finishRuns(null);
  yield* sql`
    UPDATE amicited_agent_runs AS run
    SET thread_id = message.thread_id
    FROM orchestration_v2_projection_messages AS message
    WHERE run.id = message.message_id AND run.thread_id IS NULL AND run.status = 'running'
  `;
  yield* sql`
    UPDATE amicited_agent_runs AS run
    SET status = 'failed', error = 'The computer stopped before opening a chat.',
        finished_at = ${DateTime.formatIso(yield* DateTime.now)}
    WHERE run.thread_id IS NULL AND run.status = 'running'
  `;
});

const encodeDays = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);

const rosterDays = Effect.fn("AmicitedAgents.rosterDays")(function* (timeZone?: string) {
  const zone =
    timeZone === undefined
      ? DateTime.zoneMakeLocal()
      : Option.getOrElse(DateTime.zoneMakeNamed(timeZone), DateTime.zoneMakeLocal);
  const today = DateTime.startOf(DateTime.setZone(yield* DateTime.now, zone), "day");
  return yield* encodeDays(
    Array.from({ length: 14 }, (_, index) => [
      DateTime.formatIso(DateTime.add(today, { days: index - 13 })),
      DateTime.formatIso(DateTime.add(today, { days: index - 12 })),
    ]),
  );
});

export const readRuns = Effect.fn("AmicitedAgents.readRuns")(function* (
  id: ScheduledTaskId,
  all: boolean,
  timeZone?: string,
) {
  const sql = yield* SqlClient.SqlClient;
  // The roster needs one attempt per day and the latest attempt even if it is older.
  const window = all
    ? sql`1`
    : sql`agent.id IN (
    SELECT (
      SELECT id FROM amicited_agent_runs
      WHERE task_id = ${id} AND sort_at >= (day.value ->> 0) AND sort_at < (day.value ->> 1)
      ORDER BY sort_at DESC, id DESC LIMIT 1
    )
    FROM json_each(${yield* rosterDays(timeZone)}) AS day
  ) OR agent.id = (
    SELECT id FROM amicited_agent_runs WHERE task_id = ${id} ORDER BY sort_at DESC, id DESC LIMIT 1
  )`;
  return yield* sql<AgentRun>`
    SELECT agent.id, agent.task_id AS taskId, agent.scheduled_at AS scheduledAt,
           agent.started_at AS startedAt, agent.finished_at AS finishedAt, agent.status,
           agent.trigger, agent.thread_id AS threadId, agent.error, thread.title AS chatTitle
    FROM amicited_agent_runs AS agent
    LEFT JOIN orchestration_v2_projection_threads AS thread ON thread.thread_id = agent.thread_id
    WHERE agent.task_id = ${id} AND (${window})
    ORDER BY agent.sort_at DESC, agent.id DESC
  `.pipe(NodeSqliteClient.readOnly);
});
