import { DomainConnections, type Domain } from "@amicited/cloud-client/domains";
import { CloudClient } from "@amicited/cloud-client";
import { auditFindings } from "@amicited/cloud-client/issues";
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
import { TestClock } from "effect/testing";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as OrchestrationRuntime from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import { ProjectService } from "../project/ProjectService.ts";
import { ProviderInstanceRegistry } from "../provider/ProviderInstanceRegistry.ts";
import { ScheduledTaskService } from "../scheduledTasks/ScheduledTaskService.ts";
import { ServerSettingsService } from "../serverSettings.ts";
import { AmicitedCloud } from "./Cloud.ts";
import * as Issues from "./Issues.ts";
import * as MarketingTools from "@amicited/tools/service";

const secrets = { read: async () => undefined, write: async () => {}, clear: async () => {} };
const issueTestLayer = (
  cloud = new CloudClient({ secrets, openExternal: async () => {} }),
  tools = MarketingTools.layer,
) =>
  Issues.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        SqlitePersistence.layerMemory,
        NodeCrypto.layer,
        tools,
        Layer.mock(ScheduledTaskService)({
          list: () => Effect.succeed({ tasks: [] }),
          subscribeList: () => Stream.make({ tasks: [] }),
        }),
        Layer.mock(ProjectService)({}),
        Layer.mock(ServerSettingsService)({}),
        Layer.mock(ProviderInstanceRegistry)({}),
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

it.effect(
  "saves local evidence by website, deduplicates findings and requires a measured pass to verify",
  () =>
    Effect.gen(function* () {
      const group = "Search and social preview";
      for (const [title, description, status] of [
        ["Page title is descriptive", "Search description is useful", "pass"],
        ["Add a page title", "Add a search description", "fail"],
        ["Lengthen the page title", "Lengthen the search description", "fail"],
        ["Shorten the page title", "Shorten the search description", "fail"],
      ] as const) {
        const findings = [title, description].map((title) => ({ title, status, why: "", fix: "" }));
        const decoded = auditFindings({
          status: "checked",
          groups: [{ name: group, result: { findings } }],
        });
        assert.deepStrictEqual(
          decoded?.map((finding) => finding.fingerprint),
          [
            `local-audit:${group}:Write a descriptive page title`,
            `local-audit:${group}:Add a search description`,
          ],
        );
      }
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
      const reports = ["fail", "unavailable", "partial", "pass"] as const;
      let calls = 0;
      const tools = Layer.succeed(MarketingTools.MarketingTools, {
        list: Effect.succeed([]),
        run: (name, input) =>
          Effect.sync(() => {
            const phase = reports[calls++];
            const failed = phase === "unavailable";
            const finding =
              phase === "pass"
                ? { title: "Page title is descriptive", status: "pass" }
                : phase === "partial"
                  ? { title: "Homepage unavailable", status: "unknown" }
                  : { title: "Write a descriptive page title", status: "fail" };
            return {
              id: `run:${calls}`,
              tool: name,
              input,
              status: "success" as const,
              startedAt: `2026-11-20T12:00:0${calls}Z`,
              durationMs: 0,
              output: {
                status: failed ? "could_not_check" : phase === "partial" ? "partial" : "checked",
                groups: [
                  {
                    name: group,
                    result: {
                      findings: [
                        {
                          ...finding,
                          why: "The title is too short.",
                          fix: "Write a more descriptive title.",
                        },
                      ],
                    },
                  },
                ],
              },
            };
          }),
      });
      yield* Effect.gen(function* () {
        const issues = yield* Issues.AmicitedIssues;
        assert.strictEqual(yield* issues.canonicalProject("old-folder"), "website");
        assert.strictEqual(yield* issues.canonicalProject("detached"), "website");
        const { audit } = yield* issues.localAudit({ projectId: "old-folder" });
        assert.strictEqual(audit.projectId, "website");
        assert.deepStrictEqual(audit.result.input, { url: "https://acme.example" });
        assert.deepStrictEqual((yield* issues.snapshot()).localAudits, [audit]);
        const request = {
          projectId: "detached",
          fingerprint: `local-audit:${group}:Write a descriptive page title`,
          auditId: "run:1",
        };
        const created = yield* issues.addFinding(request);
        assert.strictEqual((yield* issues.addFinding(request)).id, created.id);
        assert.lengthOf(yield* issues.list("website", "all"), 1);

        const recheck = { projectId: "website", issueId: created.id };
        // A website whose workspace is no longer signed in is out of reach.
        signedIn = ["other-workspace"];
        assert.isTrue((yield* Effect.exit(issues.localAudit(recheck)))._tag === "Failure");
        assert.isTrue(
          (yield* Effect.exit(issues.updateScoped({ id: created.id, status: "done" })))._tag ===
            "Failure",
        );
        signedIn = ["workspace"];
        assert.isTrue((yield* Effect.exit(issues.localAudit(recheck)))._tag === "Failure");
        assert.deepStrictEqual((yield* issues.snapshot()).localAudits, [audit]);
        assert.strictEqual((yield* issues.localAudit(recheck)).verdict, "unknown");
        assert.strictEqual((yield* issues.list("website", "all"))[0]?.status, "open");
        assert.strictEqual((yield* issues.localAudit(recheck)).verdict, "clear");
        const [verified] = yield* issues.list("website", "all");
        assert.strictEqual(verified?.status, "done");
        assert.strictEqual(verified?.resolution, "audit");
        assert.strictEqual(verified?.lastRecheck?.verdict, "clear");
      }).pipe(Effect.provide(issueTestLayer(cloud, tools)));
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

it.effect("starts one audit for a connected domain and leaves a turned-off audit off", () => {
  const tasks: Array<ScheduledTask> = [];
  let runs = 0;
  let setup = { finished: false, automaticCloudAudit: false };
  const deps = Layer.mergeAll(
    SqlitePersistence.layerMemory,
    NodeCrypto.layer,
    MarketingTools.layer,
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
        textGenerationModelSelection: { instanceId: "claude", model: "default" },
      } as never),
    }),
    Layer.mock(ProviderInstanceRegistry)({ listInstances: Effect.succeed([]) }),
    Layer.succeed(AmicitedCloud, {
      domains: { metadata: async () => [{ projectId: "domain", hostname: "example.com" }] },
      setup: { read: async () => setup },
      forProject: () => ({ status: () => ({ state: "connected" }) }),
    } as never),
  );
  return Effect.gen(function* () {
    const issues = yield* Issues.AmicitedIssues;
    yield* issues.ensureAudit("domain");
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
    assert.include(tasks[0]!.prompt, "this is the first audit");
    assert.isTrue(yield* issues.isAuditThread("audit-thread"));
    assert.isFalse(yield* issues.isAuditThread("chat-thread"));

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
      MarketingTools.layer,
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
