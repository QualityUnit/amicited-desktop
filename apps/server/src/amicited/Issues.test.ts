import { CloudClient } from "@amicited/cloud-client";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  EventId,
  ProjectId,
  ProviderDriverKind,
  ProviderInstanceId,
  ScheduledTaskId,
  ThreadId,
  type OrchestrationV2AppThread,
  type ScheduledTask,
  type ScheduledTaskUpsertInput,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as OrchestrationRuntime from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { AmicitedCloud } from "./Cloud.ts";
import * as Issues from "./Issues.ts";

const layer = Issues.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      SqlitePersistence.layerMemory,
      NodeCrypto.layer,
      Layer.mock(ScheduledTaskService)({
        list: () => Effect.succeed({ tasks: [] }),
        subscribeList: () => Stream.make({ tasks: [] }),
      }),
      Layer.mock(ProjectService)({}),
      Layer.mock(ServerSettingsService)({}),
      Layer.mock(ProviderInstanceRegistry)({}),
      Layer.succeed(
        AmicitedCloud,
        new CloudClient({
          secrets: { read: async () => undefined, write: async () => {}, clear: async () => {} },
          openExternal: async () => {},
        }),
      ),
    ),
  ),
);

const problem = {
  fingerprint: "website-audit:meta-description:site",
  kind: "fix",
  title: "12 pages are missing a meta description",
  body: "/pricing and 11 more",
  report: "Website audit",
  priority: "high",
} as const;

const createIssueThread = Effect.fn("IssuesTest.createIssueThread")(function* (name: string) {
  const sink = yield* EventSink.EventSinkV2;
  const issues = yield* Issues.AmicitedIssues;
  const issue = yield* issues.upsert("domain", { ...problem, fingerprint: name });
  const threadId = ThreadId.make(`issue-thread:${name}`);
  const providerInstanceId = ProviderInstanceId.make("codex");
  const now = yield* DateTime.now;
  const thread: OrchestrationV2AppThread = {
    id: threadId,
    projectId: ProjectId.make(issue.projectId),
    title: issue.title,
    providerInstanceId,
    modelSelection: { instanceId: providerInstanceId, model: "test-model" },
    runtimeMode: "full-access",
    interactionMode: "default",
    branch: null,
    worktreePath: null,
    activeProviderThreadId: null,
    lineage: { parentThreadId: null, relationshipToParent: null, rootThreadId: threadId },
    forkedFrom: null,
    createdBy: "user",
    creationSource: "web",
    createdAt: now,
    updatedAt: now,
    archivedAt: null,
    settledOverride: null,
    settledAt: null,
    lastVisitedAt: null,
    deletedAt: null,
  };
  yield* sink.write({
    events: [
      {
        id: EventId.make(`${threadId}:created`),
        type: "thread.created",
        threadId,
        occurredAt: now,
        payload: thread,
      },
    ],
  });
  yield* issues.update({ id: issue.id, threadId });
  return { issue, thread };
});

const changeThreadSettlement = Effect.fn("IssuesTest.changeThreadSettlement")(function* (
  thread: OrchestrationV2AppThread,
  commandType: "thread.settle" | "thread.auto-settle" | "thread.unsettle" = "thread.settle",
  commandId = `${thread.id}:${commandType}`,
) {
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  const settling = commandType !== "thread.unsettle";
  yield* sink.commitCommand({
    commandId: CommandId.make(commandId),
    threadId: thread.id,
    commandType,
    acceptedAt: now,
    events: [
      {
        id: EventId.make(commandId),
        type: settling ? "thread.settled" : "thread.unsettled",
        threadId: thread.id,
        occurredAt: now,
        payload: {
          ...thread,
          settledOverride: settling ? "settled" : "active",
          settledAt: settling ? now : null,
          updatedAt: now,
        },
      },
    ],
    effects: [],
  });
});

const settlementLayer = Layer.merge(
  layer,
  OrchestrationRuntime.layerEventSink.pipe(Layer.provideMerge(SqlitePersistence.layerMemory)),
);

it.effect(
  "reconciles linked issues with explicit settlement and undo, including pruned history",
  () =>
    Effect.gen(function* () {
      const issues = yield* Issues.AmicitedIssues;
      const sql = yield* SqlClient.SqlClient;
      const previous = yield* createIssueThread("previously-settled");
      const duplicateLink = yield* createIssueThread("duplicate-link");
      const reopened = yield* createIssueThread("reopened");
      const automatic = yield* createIssueThread("automatic");
      const dismissed = yield* createIssueThread("dismissed");
      const live = yield* createIssueThread("live");
      const manuallyDone = yield* issues.upsert("domain", {
        ...problem,
        fingerprint: "manually-done",
      });
      yield* issues.update({ id: manuallyDone.id, threadId: live.thread.id, status: "done" });
      yield* issues.update({ id: dismissed.issue.id, status: "dismissed" });
      yield* issues.update({ id: reopened.issue.id, status: "done" });
      const beforeSettlement = DateTime.formatIso(
        DateTime.subtract(yield* DateTime.now, { seconds: 1 }),
      );
      yield* sql`UPDATE amicited_issues SET last_edit_sequence = NULL, updated_at = ${beforeSettlement} WHERE issue_id = ${previous.issue.id}`;
      yield* changeThreadSettlement(previous.thread);
      yield* changeThreadSettlement(duplicateLink.thread);
      yield* issues.update({ id: duplicateLink.issue.id, threadId: duplicateLink.thread.id });
      yield* changeThreadSettlement(reopened.thread);
      yield* sql`DELETE FROM orchestration_events WHERE event_id = ${`${previous.thread.id}:thread.settle`}`;
      yield* issues.update({ id: reopened.issue.id, status: "open" });

      const waitForStatus = (id: string, status: "open" | "done") =>
        issues.subscribe().pipe(
          Stream.filter(({ issues }) =>
            issues.some((issue) => issue.id === id && issue.status === status),
          ),
          Stream.take(1),
          Stream.runDrain,
        );
      yield* Effect.gen(function* () {
        yield* waitForStatus(previous.issue.id, "done");
        assert.strictEqual((yield* issues.forThread(duplicateLink.thread.id))?.status, "done");
        yield* changeThreadSettlement(automatic.thread, "thread.auto-settle");
        yield* changeThreadSettlement(dismissed.thread);
        yield* changeThreadSettlement(live.thread);
        yield* waitForStatus(live.issue.id, "done");
        const completed = (yield* issues.snapshot()).issues.find(
          (issue) => issue.id === live.issue.id,
        );
        assert.strictEqual(completed?.resolution, "user");
        assert.strictEqual(completed?.resolvedAt, DateTime.formatIso(yield* DateTime.now));
        assert.strictEqual((yield* issues.forThread(automatic.thread.id))?.status, "open");
        assert.strictEqual((yield* issues.forThread(dismissed.thread.id))?.status, "dismissed");
        assert.strictEqual((yield* issues.forThread(reopened.thread.id))?.status, "open");
        yield* changeThreadSettlement(live.thread, "thread.unsettle");
        yield* waitForStatus(live.issue.id, "open");
        const { issues: rows } = yield* issues.snapshot();
        assert.strictEqual(rows.find((issue) => issue.id === live.issue.id)?.resolvedAt, null);
        assert.strictEqual(rows.find((issue) => issue.id === manuallyDone.id)?.status, "done");
        yield* changeThreadSettlement(duplicateLink.thread, "thread.settle", "repeated-settlement");
        yield* changeThreadSettlement(duplicateLink.thread, "thread.unsettle");
        yield* issues.reconcileThreadSettlement(duplicateLink.thread.id);
        assert.strictEqual((yield* issues.forThread(duplicateLink.thread.id))?.status, "done");
      }).pipe(Effect.provide(Issues.layerSettlementWorker));
    }).pipe(Effect.provide(settlementLayer)),
);

it.effect(
  "an audit updates a known problem and only reopens it when the user closed it as done",
  () =>
    Effect.gen(function* () {
      const issues = yield* Issues.AmicitedIssues;
      const first = yield* issues.upsert("domain", problem);
      const again = yield* issues.upsert("domain", {
        ...problem,
        title: "13 pages are missing a meta description",
      });
      assert.strictEqual(again.id, first.id);
      assert.strictEqual(again.title, "13 pages are missing a meta description");
      assert.lengthOf(yield* issues.list("domain", "all"), 1);

      const done = yield* issues.update({ id: first.id, status: "done" });
      assert.strictEqual(done.resolution, "user");
      assert.isNotNull(done.resolvedAt);
      const reopened = yield* issues.upsert("domain", problem);
      assert.strictEqual(reopened.status, "open");
      assert.isNull(reopened.resolution);

      yield* issues.update({ id: first.id, status: "dismissed" });
      const stillDismissed = yield* issues.upsert("domain", problem);
      assert.strictEqual(stillDismissed.status, "dismissed");

      const other = yield* issues.upsert("other-domain", problem);
      assert.notStrictEqual(other.id, first.id);
      const connection = {
        ...problem,
        fingerprint: "tracking:connection:google",
        kind: "connect" as const,
      };
      const evidence = {
        affectedPromptCount: 2,
        questions: ["Question one", "Question two"],
        destination: "/prompts?site=domain&run=check",
      };
      const google = yield* issues.upsert("domain", { ...connection, evidence });
      assert.deepEqual(
        (yield* issues.list("domain", "all")).find((i) => i.id === google.id)?.evidence,
        evidence,
      );
      assert.strictEqual((yield* issues.upsert("other-domain", connection)).id, google.id);
      yield* issues.update({ id: google.id, status: "done", resolution: "audit" });
      assert.strictEqual((yield* issues.upsert("other-domain", connection)).status, "open");
      yield* issues.update({ id: google.id, status: "dismissed" });
      assert.strictEqual((yield* issues.upsert("domain", connection)).status, "dismissed");
    }).pipe(Effect.provide(layer)),
);

it.effect("links one thread to an issue and finds the issue from that thread", () =>
  Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    const issue = yield* issues.upsert("domain", problem);
    yield* issues.update({ id: issue.id, threadId: "thread-1" });
    assert.strictEqual((yield* issues.forThread("thread-1"))?.id, issue.id);
    const closed = yield* issues.update({ id: issue.id, status: "done", resolution: "audit" });
    assert.strictEqual(closed.resolution, "audit");
    assert.strictEqual(closed.threadId, "thread-1");
  }).pipe(Effect.provide(layer)),
);

it.effect("refuses to start an audit for a domain that is not connected to AmICited", () =>
  Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    const turnedOn = yield* Effect.flip(
      issues.configureAudit({ projectId: "domain", enabled: true }),
    );
    assert.strictEqual(turnedOn.message, "Connect AmICited to this domain first.");
    const ran = yield* Effect.flip(issues.runAudit("domain"));
    assert.strictEqual(ran.message, "Connect AmICited to this domain first.");
  }).pipe(Effect.provide(layer)),
);

const ready = {
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
};
const signedOut = { ...ready, auth: { status: "unauthenticated" } };

it.effect.each([
  {
    name: "Claude is the assistant but signed out, so Codex runs it on Sol",
    claude: signedOut,
    assistant: "claude",
    expected: {
      instanceId: ProviderInstanceId.make("codex"),
      model: "gpt-6.1-sol",
      options: [{ id: "reasoningEffort", value: "high" }],
    },
  },
  {
    name: "the assistant is neither Claude nor Codex, so Claude runs it on Opus",
    claude: ready,
    assistant: "cursor",
    expected: {
      instanceId: ProviderInstanceId.make("claude"),
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    },
  },
])("moves an audit saved on the background model: $name", ({ claude, assistant, expected }) => {
  const task = {
    id: ScheduledTaskId.make("task-1"),
    title: "Daily audit · example.com",
    prompt: "Audit example.com",
    enabled: true,
    schedule: { type: "fixed_time", timeOfDay: "06:00" },
    projectId: ProjectId.make("domain"),
    threadId: null,
    workspaceStrategy: { type: "root" },
    modelSelection: { instanceId: ProviderInstanceId.make("codex"), model: "gpt-6-luna" },
    runtimeMode: "approval-required",
    interactionMode: "default",
  } as ScheduledTask;
  const provider = (id: string, snapshot: object) => ({
    instanceId: ProviderInstanceId.make(id),
    driverKind: ProviderDriverKind.make(id === "claude" ? "claudeAgent" : id),
    enabled: true,
    snapshot: { getSnapshot: Effect.succeed(snapshot) },
  });
  const oldAudit = Layer.effectDiscard(
    Effect.gen(function* () {
      const sql = yield* SqlClient.SqlClient;
      yield* sql`CREATE TABLE amicited_migrations (migration_id INTEGER PRIMARY KEY, name TEXT NOT NULL, applied_at TEXT NOT NULL)`;
      yield* sql`INSERT INTO amicited_migrations VALUES (1, 'Issues', '2026-11-01T00:00:00Z')`;
      yield* sql`CREATE TABLE amicited_issues (issue_id TEXT PRIMARY KEY, project_id TEXT NOT NULL, fingerprint TEXT NOT NULL, kind TEXT NOT NULL, title TEXT NOT NULL, body TEXT NOT NULL, report TEXT NOT NULL, priority TEXT NOT NULL, effort TEXT, status TEXT NOT NULL, resolution TEXT, thread_id TEXT, first_seen_at TEXT NOT NULL, last_seen_at TEXT NOT NULL, resolved_at TEXT, updated_at TEXT NOT NULL, UNIQUE (project_id, fingerprint))`;
      yield* sql`CREATE TABLE amicited_issue_audits (project_id TEXT PRIMARY KEY, task_id TEXT NOT NULL, instructions TEXT NOT NULL DEFAULT '')`;
      yield* sql`INSERT INTO amicited_issue_audits VALUES ('domain', 'task-1', '')`;
    }),
  ).pipe(Layer.provideMerge(SqlitePersistence.layerMemory));
  return Effect.gen(function* () {
    const saved = yield* Deferred.make<ScheduledTaskUpsertInput>();
    const deps = Layer.mergeAll(
      oldAudit,
      NodeCrypto.layer,
      Layer.mock(ScheduledTaskService)({
        list: () => Effect.succeed({ tasks: [task] }),
        upsert: (input) => Deferred.succeed(saved, input).pipe(Effect.as({ task, created: false })),
      }),
      Layer.mock(ProjectService)({
        getById: () => Effect.succeedSome({ defaultModelSelection: undefined } as never),
      }),
      Layer.mock(ServerSettingsService)({
        getSettings: Effect.succeed({
          textGenerationModelSelection: { instanceId: assistant, model: "default" },
        } as never),
      }),
      Layer.mock(ProviderInstanceRegistry)({
        listInstances: Effect.succeed([
          provider("claude", claude),
          provider("codex", ready),
          provider("cursor", ready),
        ] as never),
      }),
      Layer.succeed(AmicitedCloud, {} as never),
    );
    const moved = yield* Deferred.await(saved).pipe(
      Effect.provide(Issues.layer.pipe(Layer.provideMerge(deps))),
    );
    assert.deepStrictEqual(moved.modelSelection, expected);
  });
});
