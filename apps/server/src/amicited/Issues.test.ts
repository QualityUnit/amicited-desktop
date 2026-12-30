import { DomainConnections, type Domain } from "@amicited/cloud-client/domains";
import { CloudClient } from "@amicited/cloud-client";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { assert, it } from "@effect/vitest";
import {
  CommandId,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  EventId,
  type ModelSelection,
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
import { TestClock } from "effect/testing";

import { McpInvocationContext } from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadShell } from "../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as OrchestrationRuntime from "../orchestration-v2/runtimeLayer.ts";
import { ThreadManagementService } from "../orchestration-v2/ThreadManagementService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ProviderRegistry } from "../provider/ProviderRegistry.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { AmicitedCloud } from "./Cloud.ts";
import * as Issues from "./Issues.ts";
import { IssuesToolkit, layer as issuesHandlers } from "./IssuesToolkit.ts";

const secrets = { read: async () => undefined, write: async () => {}, clear: async () => {} };
const issueTestLayer = (cloud = new CloudClient({ secrets, openExternal: async () => {} })) =>
  Issues.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        SqlitePersistence.layerMemory,
        NodeCrypto.layer,
        Layer.mock(ScheduledTaskService)({
          list: () => Effect.succeed({ tasks: [] }),
          subscribeList: () => Stream.make({ tasks: [] }),
        }),
        Layer.mock(ProjectService)({}),
        Layer.mock(ServerSettingsService)({ streamChanges: Stream.empty }),
        Layer.mock(ProviderInstanceRegistry)({}),
        Layer.mock(ProviderRegistry)({ streamChanges: Stream.empty }),
        Layer.succeed(AmicitedCloud, cloud),
      ),
    ),
  );
const layer = issueTestLayer();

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

const settleIssueThread = Effect.fn("IssuesTest.settleIssueThread")(function* (
  thread: OrchestrationV2AppThread,
  commandType: "thread.settle" | "thread.auto-settle" = "thread.settle",
) {
  const sink = yield* EventSink.EventSinkV2;
  const now = yield* DateTime.now;
  yield* sink.commitCommand({
    commandId: CommandId.make(`${thread.id}:${commandType}`),
    threadId: thread.id,
    commandType,
    acceptedAt: now,
    events: [
      {
        id: EventId.make(`${thread.id}:settled`),
        type: "thread.settled",
        threadId: thread.id,
        occurredAt: now,
        payload: { ...thread, settledOverride: "settled", settledAt: now, updatedAt: now },
      },
    ],
    effects: [],
  });
});

const settlementLayer = Layer.merge(
  layer,
  OrchestrationRuntime.layerEventSink.pipe(Layer.provide(SqlitePersistence.layerMemory)),
);

it.effect("completes linked issues for new and previously committed explicit settlements", () =>
  Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    const previous = yield* createIssueThread("previously-settled");
    const reopened = yield* createIssueThread("reopened");
    const automatic = yield* createIssueThread("automatic");
    const dismissed = yield* createIssueThread("dismissed");
    const live = yield* createIssueThread("live");
    yield* issues.update({ id: dismissed.issue.id, status: "dismissed" });
    yield* issues.update({ id: reopened.issue.id, status: "done" });
    yield* settleIssueThread(previous.thread);
    yield* settleIssueThread(reopened.thread);
    yield* TestClock.adjust("1 second");
    yield* issues.update({ id: reopened.issue.id, status: "open" });

    const waitForDone = (id: string) =>
      issues.subscribe().pipe(
        Stream.filter(({ issues }) =>
          issues.some((issue) => issue.id === id && issue.status === "done"),
        ),
        Stream.take(1),
        Stream.runDrain,
      );
    yield* Effect.gen(function* () {
      yield* waitForDone(previous.issue.id);
      yield* settleIssueThread(automatic.thread, "thread.auto-settle");
      yield* settleIssueThread(dismissed.thread);
      yield* settleIssueThread(live.thread);
      yield* waitForDone(live.issue.id);
      const completed = yield* issues.forThread(live.thread.id);
      assert.strictEqual(completed?.resolution, "settled");
      assert.strictEqual(completed?.resolvedAt, DateTime.formatIso(yield* DateTime.now));
      assert.strictEqual((yield* issues.forThread(automatic.thread.id))?.status, "open");
      assert.strictEqual((yield* issues.forThread(dismissed.thread.id))?.status, "dismissed");
      assert.strictEqual((yield* issues.forThread(reopened.thread.id))?.status, "open");
    }).pipe(Effect.provide(Issues.layerSettlementWorker));
  }).pipe(Effect.provide(settlementLayer)),
);

it.effect("files issues under the website and keeps updates within the current workspace", () =>
  Effect.gen(function* () {
    const cloud = new CloudClient({ secrets, openExternal: async () => {} });
    const domains: Domain[] = [
      {
        projectId: "website",
        workspaceId: "workspace",
        hostname: "acme.example",
        brand: "Acme",
        connectionRef: "website",
        chatProjectId: "detached",
        chatProjects: [
          { projectId: "old-folder", siteFiles: "/old/site", framework: "Astro" },
          { projectId: "detached", siteFiles: null, framework: null },
        ],
      },
      {
        projectId: "private-website",
        workspaceId: "other-workspace",
        hostname: "private.example",
        brand: "Private",
        connectionRef: "private-website",
      },
    ];
    let signedIn = ["workspace"];
    cloud.domains = new DomainConnections({
      read: async () => domains,
      write: async () => {},
      client: () => cloud,
      changed: () => {},
      legacy: secrets,
      secrets: () => secrets,
      account: {
        currentId: () => signedIn[0],
        workspaceIds: () => signedIn,
        client: () => cloud,
        resolveCloudDomain: async () => "unused",
      },
    });
    yield* Effect.gen(function* () {
      const issues = yield* Issues.AmicitedIssues;
      assert.strictEqual(yield* issues.canonicalProject("old-folder"), "website");
      assert.strictEqual(yield* issues.canonicalProject("detached"), "website");
      const created = yield* issues.upsert("detached", problem);
      assert.strictEqual((yield* issues.upsert("website", problem)).id, created.id);
      assert.lengthOf(yield* issues.list("website", "all"), 1);

      // A website whose workspace is no longer signed in is out of reach.
      signedIn = ["other-workspace"];
      assert.isTrue(
        (yield* Effect.exit(issues.updateScoped({ id: created.id, status: "done" })))._tag ===
          "Failure",
      );
      signedIn = ["workspace"];
      assert.strictEqual(
        (yield* issues.updateScoped({ id: created.id, status: "done" })).status,
        "done",
      );
    }).pipe(Effect.provide(issueTestLayer(cloud)));
  }),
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

it.effect("links several issues to the thread that fixes them, and only this website's", () =>
  Effect.gen(function* () {
    const cloud = new CloudClient({ secrets, openExternal: async () => {} });
    const website = (projectId: string): Domain => ({
      projectId,
      workspaceId: "workspace",
      hostname: `${projectId}.example`,
      brand: projectId,
      connectionRef: projectId,
    });
    cloud.domains = new DomainConnections({
      read: async () => [website("acme"), website("other")],
      write: async () => {},
      client: () => cloud,
      changed: () => {},
      legacy: secrets,
      secrets: () => secrets,
    });
    const fixThread = ThreadId.make("fix-thread");
    const dependencies = Layer.mergeAll(
      issueTestLayer(cloud),
      Layer.mock(ThreadManagementService)({
        getThreadShell: (threadId) =>
          Effect.succeed({ ...liveThreadShell(threadId), projectId: ProjectId.make("acme") }),
      }),
      Layer.succeed(McpInvocationContext, {
        environmentId: EnvironmentId.make("issues-test"),
        requestNamespace: "issues-test",
        thread: {
          threadId: fixThread,
          providerSessionId: "issues-test",
          providerInstanceId: ProviderInstanceId.make("codex"),
        },
        client: undefined,
        capabilities: new Set(["orchestration" as const]),
        issuedAt: 0,
      }),
    );
    yield* Effect.gen(function* () {
      const issues = yield* Issues.AmicitedIssues;
      const toolkit = yield* IssuesToolkit;
      const link = (issueIds: string[]) =>
        toolkit.handle("issue_link_thread", { issueIds, threadId: fixThread }).pipe(
          Stream.unwrap,
          Stream.runCollect,
          Effect.map((parts) => parts.at(-1)?.result),
        );
      const first = yield* issues.upsert("acme", problem);
      const second = yield* issues.upsert("acme", { ...problem, fingerprint: "second" });
      const foreign = yield* issues.upsert("other", problem);

      assert.include(yield* link([first.id, foreign.id]), { code: "invalid_request" });
      assert.deepEqual(
        (yield* issues.list("acme", "all")).map((issue) => issue.threadId),
        [null, null],
      );
      assert.deepEqual(yield* link([first.id, second.id]), { linked: 2 });
      assert.deepEqual(
        (yield* issues.list("acme", "all")).map((issue) => issue.threadId),
        [fixThread, fixThread],
      );

      const ambiguous = yield* toolkit
        .handle("issue_set_status", { status: "done" })
        .pipe(Stream.unwrap, Stream.runCollect);
      assert.include(ambiguous.at(-1)?.result, { code: "invalid_request" });
      assert.lengthOf(yield* issues.list("acme", "open"), 2);
    }).pipe(
      Effect.provide(
        McpToolAccess.HandlersLayer.layer(issuesHandlers).pipe(Layer.provideMerge(dependencies)),
      ),
    );
  }),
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
  models: [{ slug: "claude-opus-5-6" }, { slug: "claude-opus-5-5" }],
};

it.effect("starts one audit for a connected domain and leaves a turned-off audit off", () => {
  const tasks: Array<ScheduledTask> = [];
  let runs = 0;
  let setup = { finished: false, automaticCloudAudit: false };
  const deps = Layer.mergeAll(
    SqlitePersistence.layerMemory,
    NodeCrypto.layer,
    Layer.mock(ScheduledTaskService)({
      list: () => Effect.sync(() => ({ tasks: [...tasks] })),
      upsert: (input) =>
        Effect.sync(() => {
          const id = input.id ?? ScheduledTaskId.make(`task-${tasks.length + 1}`);
          const task = { ...input, id, threadId: ThreadId.make("audit-thread") } as ScheduledTask;
          const index = tasks.findIndex((existing) => existing.id === id);
          if (index === -1) tasks.push(task);
          else tasks[index] = task;
          return { task, created: index === -1 };
        }),
      runNow: () =>
        Effect.sync(() => {
          runs += 1;
          return {} as never;
        }),
    }),
    Layer.mock(ProjectService)({
      getById: () => Effect.succeedSome({ defaultModelSelection: undefined } as never),
    }),
    Layer.mock(ServerSettingsService)({
      getSettings: Effect.succeed({
        ...DEFAULT_SERVER_SETTINGS,
        textGenerationModelSelection: { instanceId: "claude", model: "default" },
      } as never),
      streamChanges: Stream.empty,
    }),
    Layer.mock(ProviderInstanceRegistry)({ listInstances: Effect.succeed([]) }),
    Layer.mock(ProviderRegistry)({ streamChanges: Stream.empty }),
    Layer.succeed(AmicitedCloud, {
      domains: { metadata: async () => [{ projectId: "domain", hostname: "example.com" }] },
      setup: { read: async () => setup },
      forProject: () => ({ status: () => ({ state: "connected" }) }),
    } as never),
  );
  return Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    yield* issues.ensureAudit("domain");
    const unavailable = yield* Effect.flip(issues.runAudit("domain"));
    assert.include(unavailable.message, "No assistant");
    setup = { finished: true, automaticCloudAudit: false };
    yield* issues.ensureAudit("domain");
    assert.strictEqual(tasks.length, 0);
    assert.strictEqual(runs, 0);
    setup = { finished: true, automaticCloudAudit: true };
    yield* Effect.all([issues.ensureAudit("domain"), issues.ensureAudit("domain")], {
      concurrency: "unbounded",
    });
    assert.strictEqual(tasks.length, 1);
    assert.strictEqual(runs, 1);
    assert.isTrue(tasks[0]!.enabled);
    assert.strictEqual(tasks[0]!.runtimeMode, "full-access");
    assert.include(tasks[0]!.prompt, "this is the first audit");
    assert.include(tasks[0]!.prompt, "confirmation settings");
    assert.isTrue(yield* issues.isAuditRun(tasks[0]!.id));
    assert.isFalse(yield* issues.isAuditRun("other-task"));

    yield* issues.configureAudit({ projectId: "domain", enabled: false });
    yield* issues.ensureAudit("domain");
    assert.strictEqual(tasks.length, 1);
    assert.isFalse(tasks[0]!.enabled);
    assert.strictEqual(runs, 1);
  }).pipe(Effect.provide(Issues.layer.pipe(Layer.provideMerge(deps))));
});
const signedOut = { ...ready, auth: { status: "unauthenticated" } };

it.effect.each([
  {
    name: "Claude is the assistant but signed out, so Codex runs it on Sol",
    claude: signedOut,
    assistant: "claudeAgent",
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
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-6",
      options: [{ id: "effort", value: "high" }],
    },
  },
  {
    name: "Claude Code is too old for the newest Opus, so Claude runs it on the previous one",
    claude: { ...ready, models: [{ slug: "claude-opus-5-5" }] },
    assistant: "claudeAgent",
    expected: {
      instanceId: ProviderInstanceId.make("claudeAgent"),
      model: "claude-opus-5-5",
      options: [{ id: "effort", value: "high" }],
    },
  },
])("moves an audit saved on the background model: $name", ({ claude, assistant, expected }) => {
  const task = {
    id: ScheduledTaskId.make("task-1"),
    title: "Daily audit · example.com",
    prompt:
      "Audit example.com. AmICited checks, reads and setup are pre-approved in this thread, so run them without asking. Keep my custom instructions.",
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
    driverKind: ProviderDriverKind.make(id),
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
          ...DEFAULT_SERVER_SETTINGS,
          providerInstances: { cursor: { driver: "cursor" } },
          defaultModelSelection: { instanceId: assistant, model: "default" },
        } as never),
        streamChanges: Stream.empty,
      }),
      Layer.mock(ProviderRegistry)({ streamChanges: Stream.empty }),
      Layer.mock(ProviderInstanceRegistry)({
        listInstances: Effect.succeed([
          provider("claudeAgent", claude),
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
    assert.strictEqual(moved.runtimeMode, "approval-required");
    assert.include(moved.prompt, "confirmation settings");
    assert.include(moved.prompt, "Keep my custom instructions.");
    assert.notInclude(moved.prompt, "pre-approved");
  });
});

const opus = {
  instanceId: ProviderInstanceId.make("claudeAgent"),
  model: "claude-opus-5-6",
  options: [{ id: "effort", value: "high" }],
};
const off = { ...ready, enabled: false, status: "disabled" };

it.effect.each([
  { name: "Codex is turned off", codex: off, codexForDomain: undefined, assistant: "codex" },
  { name: "Codex is off for this domain", codex: ready, codexForDomain: false, assistant: "codex" },
  {
    name: "the default model is Claude",
    codex: ready,
    codexForDomain: undefined,
    assistant: "claudeAgent",
  },
  { name: "no default model is saved", codex: ready, codexForDomain: undefined, assistant: null },
])("a clicked audit saved on Codex runs on Claude when $name", (row) => {
  const tasks: Array<ScheduledTask> = [];
  const runs: Array<ModelSelection> = [];
  let state = {
    claudeAgent: ready,
    codex: ready,
    codexForDomain: undefined as boolean | undefined,
    assistant: "codex" as string | null,
  };
  const provider = (id: "claudeAgent" | "codex") => ({
    instanceId: ProviderInstanceId.make(id),
    driverKind: ProviderDriverKind.make(id),
    enabled: true,
    snapshot: { getSnapshot: Effect.sync(() => state[id]) },
  });
  const deps = Layer.mergeAll(
    SqlitePersistence.layerMemory,
    NodeCrypto.layer,
    Layer.mock(ScheduledTaskService)({
      list: () => Effect.sync(() => ({ tasks: [...tasks] })),
      upsert: (input) =>
        Effect.sync(() => {
          const id = input.id ?? ScheduledTaskId.make("task-1");
          const task = { ...input, id, threadId: ThreadId.make("audit-thread") } as ScheduledTask;
          const index = tasks.findIndex((existing) => existing.id === id);
          if (index === -1) tasks.push(task);
          else tasks[index] = task;
          return { task, created: index === -1 };
        }),
      runNow: ({ id }) =>
        Effect.sync(() => {
          runs.push(tasks.find((task) => task.id === id)!.modelSelection);
          return {} as never;
        }),
    }),
    Layer.mock(ProjectService)({
      getById: () => Effect.succeedSome({ defaultModelSelection: undefined } as never),
    }),
    Layer.mock(ServerSettingsService)({
      getSettings: Effect.sync(
        () =>
          ({
            ...DEFAULT_SERVER_SETTINGS,
            defaultModelSelection:
              state.assistant === null ? null : { instanceId: state.assistant, model: "default" },
            projectSettingsOverrides: {
              domain: {
                defaultRuntimeMode: "approval-required",
                ...(state.codexForDomain === undefined
                  ? {}
                  : { providerInstances: { codex: { enabled: state.codexForDomain } } }),
              },
            },
          }) as never,
      ),
      streamChanges: Stream.empty,
    }),
    Layer.mock(ProviderInstanceRegistry)({
      listInstances: Effect.succeed([provider("claudeAgent"), provider("codex")] as never),
    }),
    Layer.mock(ProviderRegistry)({ streamChanges: Stream.empty }),
    Layer.succeed(AmicitedCloud, {
      domains: { metadata: async () => [{ projectId: "domain", hostname: "example.com" }] },
      forProject: () => ({ status: () => ({ state: "connected" }) }),
    } as never),
  );
  return Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    yield* issues.configureAudit({ projectId: "domain", enabled: true });
    assert.strictEqual(runs[0]?.instanceId, ProviderInstanceId.make("codex"));
    assert.strictEqual(tasks[0]?.runtimeMode, "approval-required");

    state = { ...state, ...row };
    yield* issues.runAudit("domain");
    assert.deepStrictEqual(runs[1], opus);

    state = { ...state, claudeAgent: off, codex: off };
    const failed = yield* Effect.flip(issues.runAudit("domain"));
    assert.include(failed.message, "No assistant can run the audit");
    assert.strictEqual(runs.length, 2);
  }).pipe(Effect.provide(Issues.layer.pipe(Layer.provideMerge(deps))));
});
