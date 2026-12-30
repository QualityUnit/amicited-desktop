import { CloudClient } from "@amicited/cloud-client";
import { DomainConnections } from "@amicited/cloud-client/domains";
import { agentLookFromId } from "@amicited/cloud-client/setup";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import {
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProjectId,
  ProviderInstanceId,
  ScheduledTaskUpsertInput,
  ThreadId,
} from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import * as TestClock from "effect/testing/TestClock";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { liveThreadsLayer } from "../mcp/McpToolAccess.testkit.ts";
import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ThreadLaunchService from "../orchestration-v2/ThreadLaunchService.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ManagedPolicy from "../policy/ManagedPolicy.ts";
import * as ManagedProjectFolders from "../project/ManagedProjectFolders.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";
import * as Scheduler from "../scheduling/Scheduler.ts";
import * as SecretRequests from "../secrets/SecretRequests.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentRuns from "./AgentRuns.ts";
import * as AnalyticsService from "../telemetry/AnalyticsService.ts";
import * as Agents from "./Agents.ts";
import * as AgentsToolkit from "./AgentsToolkit.ts";
import * as Cloud from "./Cloud.ts";

const projectId = ProjectId.make("project:mcp-test");
const threadId = ThreadId.make("agent-chat");
const selection = { instanceId: ProviderInstanceId.make("codex"), model: "domain-default" };
const secrets = { read: async () => undefined, write: async () => {}, clear: async () => {} };
const decodeInput = Schema.decodeUnknownSync(ScheduledTaskUpsertInput);
const tomorrow = "2026-12-01T09:00:00.000Z";
const agentInput = {
  name: "Citation report",
  description: "Find gaps in recent answers.",
  instruction: "Read the visibility results.",
  projectId,
  templateId: "citation-gaps",
  schedule: { type: "once", runAt: tomorrow },
} as const;

const makeFixture = Effect.fn("AgentsTest.fixture")(function* (settings = DEFAULT_SERVER_SETTINGS) {
  yield* TestClock.setTime(Date.parse("2026-11-30T09:00:00.000Z"));
  const tick = yield* Deferred.make<Effect.Effect<void>>();
  const scheduler = Layer.succeed(Scheduler.Scheduler, {
    register: <E, R>(_name: string, work: Effect.Effect<void, E, R>) =>
      Effect.context<R>().pipe(
        Effect.flatMap((context) =>
          Deferred.succeed(tick, work.pipe(Effect.provideContext(context), Effect.orDie)),
        ),
        Effect.asVoid,
      ),
  });
  const launches: unknown[] = [];
  const launch = Layer.mock(ThreadLaunchService.ThreadLaunchService)({
    launch: (input) => {
      launches.push({ modelSelection: input.modelSelection, runtimeMode: input.runtimeMode });
      return input.title === "Dispatch failed"
        ? Effect.die("Synthetic dispatch failure")
        : Effect.succeed({ threadId, resumed: false } as never);
    },
  });
  const cloud = new CloudClient({ secrets, openExternal: async () => {} });
  cloud.domains = new DomainConnections({
    read: async () => [
      {
        projectId,
        hostname: "example.com",
        brand: "Example",
        cms: "unknown",
        connectionRef: "example",
      },
    ],
    write: async () => {},
    secrets: () => secrets,
    legacy: secrets,
    client: () => cloud,
    changed: () => {},
  });
  const scheduling = ScheduledTasks.layer.pipe(
    Layer.provide(
      Layer.mergeAll(
        AgentRuns.layerObserver,
        scheduler,
        launch,
        liveThreadsLayer,
        ManagedPolicy.layerTest(),
        Layer.mock(ManagedProjectFolders.ManagedProjectFolders)({
          namedProjectsRoot: "/projects",
        }),
        Layer.mock(SecretRequests.SecretRequests)({}),
      ),
    ),
  );
  const agents = Agents.layer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        scheduling,
        Layer.succeed(Cloud.AmicitedCloud, cloud),
        Layer.mock(EventSink.EventSinkV2)({
          latestSequence: () => Effect.succeed(0),
          stream: () => Stream.never,
        }),
        Layer.mock(ProjectService.ProjectService)({
          getById: () => Effect.succeedSome({ defaultModelSelection: selection } as never),
        }),
        Layer.mock(ServerSettings.ServerSettingsService)({
          getSettings: Effect.succeed(settings),
        }),
      ),
    ),
  );
  return {
    layer: agents.pipe(
      Layer.provideMerge(NodeCrypto.layer),
      Layer.provideMerge(SqlitePersistence.layerMemory),
    ),
    launches,
    tick: Deferred.await(tick).pipe(Effect.flatten),
  };
});

const fixture = makeFixture();

const prepareIssuesTable = Effect.fn("AgentsTest.prepareIssuesTable")(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE amicited_issue_audits (task_id TEXT PRIMARY KEY)`;
});

const createExternal = (overrides: object) =>
  decodeInput({
    title: "From chat",
    prompt: "Read visibility results.",
    enabled: true,
    schedule: agentInput.schedule,
    projectId,
    threadMode: "new_thread",
    workspaceStrategy: { type: "root" },
    modelSelection: selection,
    runtimeMode: "approval-required",
    interactionMode: "default",
    creationSource: "mcp",
    ...overrides,
  });

const roster = Effect.fn("AgentsTest.roster")(function* () {
  const agents = yield* Agents.AmicitedAgents;
  return Option.getOrThrow(yield* Stream.runHead(agents.subscribe({}))).agents;
});

it.effect("adds nullable looks to a version 2 agent database", () =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* sql`CREATE TABLE amicited_agents_migrations (migration_id INTEGER PRIMARY KEY, applied_at TEXT NOT NULL)`;
    yield* sql`INSERT INTO amicited_agents_migrations VALUES (1, '2026-11-01'), (2, '2026-11-01')`;
    yield* sql`CREATE TABLE amicited_agents (task_id TEXT PRIMARY KEY, description TEXT, template_id TEXT)`;
    yield* sql`INSERT INTO amicited_agents VALUES ('agent-v2', 'Existing agent', 'citation-gaps')`;
    yield* Layer.build(AgentRuns.layerObserver);
    expect(yield* sql`SELECT * FROM amicited_agents`).toEqual([
      {
        task_id: "agent-v2",
        description: "Existing agent",
        template_id: "citation-gaps",
        color: null,
        avatar: null,
      },
    ]);
    expect(yield* sql`SELECT migration_id FROM amicited_agents_migrations`).toEqual([
      { migration_id: 1 },
      { migration_id: 2 },
      { migration_id: 3 },
    ]);
  }).pipe(Effect.provide(SqlitePersistence.layerMemory)),
);

it.effect("lists domain agents from chat and hides audits and other projects", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture;
    yield* Effect.gen(function* () {
      yield* prepareIssuesTable();
      const sql = yield* SqlClient.SqlClient;
      const scheduled = yield* ScheduledTasks.ScheduledTaskService;
      const chat = yield* scheduled.upsert(createExternal({}));
      const audit = yield* scheduled.upsert(createExternal({ title: "Audit" }));
      yield* scheduled.upsert(createExternal({ projectId: "outside-workspace" }));
      yield* sql`INSERT INTO amicited_issue_audits VALUES (${audit.task.id})`;
      const expected = [
        {
          id: chat.task.id,
          description: null,
          ...agentLookFromId(chat.task.id),
        },
      ];
      expect(yield* roster()).toMatchObject(expected);
      expect(yield* roster()).toMatchObject(expected);
      expect(yield* sql`SELECT task_id FROM amicited_agents`).toEqual([]);
      const agents = yield* Agents.AmicitedAgents;
      yield* agents.save({ ...agentInput, id: chat.task.id });
      expect(
        (yield* scheduled.list()).tasks.find((task) => task.id === chat.task.id)?.runtimeMode,
      ).toBe("approval-required");
      expect((yield* agents.delete({ id: audit.task.id }).pipe(Effect.flip)).message).toContain(
        "unavailable",
      );
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("stores a draft through MCP and keeps metadata in sync on save, edit and delete", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture;
    const toolkitLayer = McpToolAccess.HandlersLayer.layer(AgentsToolkit.layer).pipe(
      Layer.provideMerge(
        Layer.mergeAll(
          layer,
          liveThreadsLayer,
          Layer.succeed(McpInvocationContext.McpInvocationContext, {
            environmentId: EnvironmentId.make("agents-test"),
            requestNamespace: "agents-test",
            thread: {
              threadId,
              providerSessionId: "agents-session",
              providerInstanceId: ProviderInstanceId.make("codex"),
            },
            client: undefined,
            capabilities: new Set(["orchestration" as const]),
            issuedAt: 0,
          }),
        ),
      ),
    );
    yield* Effect.gen(function* () {
      yield* prepareIssuesTable();
      const sql = yield* SqlClient.SqlClient;
      const agents = yield* Agents.AmicitedAgents;
      const scheduled = yield* ScheduledTasks.ScheduledTaskService;
      const toolkit = yield* AgentsToolkit.toolkit;
      yield* toolkit
        .handle("amicited_agent_draft", {
          name: agentInput.name,
          description: agentInput.description,
          instruction: agentInput.instruction,
          schedule: agentInput.schedule,
        })
        .pipe(Stream.unwrap, Stream.runDrain);
      const draft = Option.getOrThrow(yield* Stream.runHead(agents.subscribeDraft(threadId)));
      expect(draft).toMatchObject({
        name: agentInput.name,
        projectId,
        threadId,
        schedule: agentInput.schedule,
      });
      if (!draft) return yield* Effect.die("MCP did not store a draft");
      const { id } = yield* agents.save({ ...agentInput, draftId: draft.id });
      expect(yield* roster()).toMatchObject([{ id, color: "violet", avatar: "falling" }]);
      expect(
        Option.getOrThrow(yield* Stream.runHead(agents.subscribeDraft(threadId))),
      ).toMatchObject({ id: draft.id, agentId: id });
      expect(
        (yield* agents.save({ ...agentInput, draftId: draft.id }).pipe(Effect.flip)).message,
      ).toContain("already been finished");
      expect((yield* scheduled.list()).tasks[0]).toMatchObject({
        id,
        modelSelection: selection,
        threadMode: "new_thread",
        runtimeMode: "full-access",
      });
      yield* agents.save({
        ...agentInput,
        id,
        description: "Updated description",
        templateId: null,
      });
      expect(yield* roster()).toMatchObject([
        {
          id,
          description: "Updated description",
          templateId: null,
          color: "violet",
          avatar: "falling",
        },
      ]);
      const { id: secondId } = yield* agents.save(agentInput);
      expect((yield* roster()).find((agent) => agent.id === secondId)).toMatchObject({
        color: "blue",
        avatar: "falling",
      });
      yield* agents.delete({ id: secondId });
      yield* agents.delete({ id });
      expect(yield* sql`SELECT task_id FROM amicited_agents`).toEqual([]);
      expect((yield* scheduled.list()).tasks).toEqual([]);
      expect(Option.getOrThrow(yield* Stream.runHead(agents.subscribeDraft(threadId)))).toBeNull();
      expect(yield* sql`SELECT name FROM sqlite_schema WHERE name = 'amicited_migrations'`).toEqual(
        [],
      );
    }).pipe(Effect.provide(toolkitLayer));
  }),
);

it.effect("runs template agents with the chosen provider and preserves it across edits", () =>
  Effect.gen(function* () {
    const { layer, launches } = yield* fixture;
    yield* Effect.gen(function* () {
      yield* prepareIssuesTable();
      const agents = yield* Agents.AmicitedAgents;
      const modelSelection = {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-sonnet",
      };
      const { id } = yield* agents.save({ ...agentInput, modelSelection });
      yield* agents.save({ ...agentInput, id, description: "Edited" });
      expect(yield* roster()).toMatchObject([{ id, modelSelection }]);
      yield* agents.runNow({ id });
      expect(launches).toEqual([{ modelSelection, runtimeMode: "full-access" }]);
      yield* agents.save({ ...agentInput, id, modelSelection: null });
      expect(yield* roster()).toMatchObject([{ id, modelSelection: selection }]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect("saves an explicit look and keeps omitted choices on edit", () =>
  Effect.gen(function* () {
    const { layer } = yield* fixture;
    yield* Effect.gen(function* () {
      yield* prepareIssuesTable();
      const agents = yield* Agents.AmicitedAgents;
      const { id } = yield* agents.save({ ...agentInput, color: "teal", avatar: "steps" });
      expect(yield* roster()).toMatchObject([{ id, color: "teal", avatar: "steps" }]);
      yield* agents.save({ ...agentInput, id, color: "pink" });
      expect(yield* roster()).toMatchObject([{ id, color: "pink", avatar: "steps" }]);
      yield* agents.save({ ...agentInput, id, avatar: "peak" });
      expect(yield* roster()).toMatchObject([{ id, color: "pink", avatar: "peak" }]);
    }).pipe(Effect.provide(layer));
  }),
);

it.effect(
  "journals manual and scheduled runs, missed times and launch failures with exact chat links",
  () =>
    Effect.gen(function* () {
      const { layer, tick } = yield* fixture;
      yield* Effect.gen(function* () {
        yield* prepareIssuesTable();
        const sql = yield* SqlClient.SqlClient;
        const scheduled = yield* ScheduledTasks.ScheduledTaskService;
        const { task } = yield* scheduled.upsert(
          createExternal({ schedule: { type: "interval", everyMs: 60_000 } }),
        );
        expect((yield* scheduled.runNow({ id: task.id })).threadId).toBe(threadId);
        const [manual] = yield* AgentRuns.readRuns(task.id, true);
        expect(manual).toMatchObject({ status: "running", trigger: "manual", threadId });
        yield* TestClock.adjust("1 minute");
        yield* tick;
        const [timed] = yield* AgentRuns.readRuns(task.id, true);
        expect(timed).toMatchObject({
          status: "running",
          trigger: "scheduled",
          threadId,
          scheduledAt: task.nextRunAt,
        });
        if (!manual || !timed) return yield* Effect.die("Attempts were not recorded");
        yield* sql`INSERT INTO amicited_agents (task_id) VALUES (${task.id})`;
        const recorded: Array<{ event: string; properties: unknown }> = [];
        const analytics = AnalyticsService.AnalyticsService.of({
          record: (event, properties) => Effect.sync(() => recorded.push({ event, properties })),
          flush: Effect.void,
          recordOwners: () => Effect.void,
        });

        for (const [attempt, status] of [
          [manual, "completed"],
          [timed, "failed"],
        ] as const) {
          const at = DateTime.formatIso(yield* DateTime.now);
          yield* sql`
          INSERT INTO orchestration_v2_projection_runs
            (run_id, thread_id, ordinal, provider, status, requested_at, completed_at, payload_json)
          VALUES (${attempt.id}, ${threadId}, ${status === "completed" ? 1 : 2}, 'codex', ${status}, ${at}, ${at}, '{}')
        `;
          yield* sql`
          INSERT INTO orchestration_v2_projection_messages
            (message_id, thread_id, run_id, role, streaming, created_at, updated_at, payload_json)
          VALUES (${attempt.id}, ${threadId}, ${attempt.id}, 'user', 0, ${at}, ${at}, '{}')
        `;
          expect(
            yield* AgentRuns.finishRuns(attempt.id).pipe(
              Effect.provideService(AnalyticsService.AnalyticsService, analytics),
            ),
          ).toBe(true);
          // A settled run is counted once, even when the worker sees it settle again.
          yield* AgentRuns.finishRuns(attempt.id).pipe(
            Effect.provideService(AnalyticsService.AnalyticsService, analytics),
          );
        }
        expect(recorded).toEqual([
          { event: "amicited.agent.run", properties: { trigger: "manual", outcome: "done" } },
          { event: "amicited.agent.run", properties: { trigger: "scheduled", outcome: "failed" } },
        ]);
        expect(yield* AgentRuns.readRuns(task.id, true)).toMatchObject([
          { id: timed.id, status: "failed", error: "Codex · The chat could not finish.", threadId },
          { id: manual.id, status: "done", error: null, threadId },
        ]);
        expect(yield* AgentRuns.readRuns(task.id, false, "UTC")).toMatchObject([
          { id: timed.id, status: "failed" },
        ]);
        const failure = yield* scheduled.upsert(createExternal({ title: "Dispatch failed" }));
        yield* scheduled.runNow({ id: failure.task.id });
        expect(yield* AgentRuns.readRuns(failure.task.id, true)).toMatchObject([
          {
            status: "failed",
            trigger: "manual",
            threadId: null,
            error: expect.stringContaining("Synthetic dispatch failure"),
          },
        ]);
        const missed = yield* scheduled.upsert(
          createExternal({
            schedule: { type: "fixed_time", timeOfDay: "08:00", catchUp: false },
          }),
        );
        if (!missed.task.nextRunAt) return yield* Effect.die("Expected a due time");
        yield* TestClock.setTime(Date.parse(missed.task.nextRunAt) + 11 * 60_000);
        yield* tick;
        expect(yield* AgentRuns.readRuns(missed.task.id, true)).toMatchObject([
          {
            status: "missed",
            trigger: "scheduled",
            scheduledAt: missed.task.nextRunAt,
            startedAt: null,
            threadId: null,
          },
        ]);
      }).pipe(Effect.provide(layer));
    }),
);

it.effect(
  "uses the current domain assistant instead of a stale project model for template runs",
  () =>
    Effect.gen(function* () {
      const claude = {
        instanceId: ProviderInstanceId.make("claudeAgent"),
        model: "claude-opus-5-5",
      };
      const { layer } = yield* makeFixture({
        ...DEFAULT_SERVER_SETTINGS,
        projectSettingsFolded: true,
        projectSettingsOverrides: {
          [projectId]: { defaultModelSelection: claude, defaultRuntimeMode: "approval-required" },
        },
      });
      yield* Effect.gen(function* () {
        yield* prepareIssuesTable();
        const agents = yield* Agents.AmicitedAgents;
        const scheduled = yield* ScheduledTasks.ScheduledTaskService;
        const { id } = yield* agents.save(agentInput);
        expect((yield* scheduled.list()).tasks[0]).toMatchObject({
          id,
          modelSelection: claude,
          runtimeMode: "approval-required",
        });
      }).pipe(Effect.provide(layer));
    }),
);
