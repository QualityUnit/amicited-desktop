import { domainByProject } from "@amicited/cloud-client/domainModel";
import type { Domain } from "@amicited/cloud-client/domains";
import {
  agentLookFromId,
  agentTemplates,
  defaultAgentColor,
  defaultAgentFace,
} from "@amicited/cloud-client/setup";
import {
  type AgentColor,
  type AgentFace,
  AgentDraft,
  AgentFailure,
  type ScheduledTaskListResult,
  AgentDraftInput,
  type AgentsInput,
  type AgentsSnapshot,
  type AgentSaveInput,
  ProjectId,
  type ScheduledTaskId,
  type ScheduledTaskDeleteInput,
  type ScheduledTaskSetEnabledInput,
  type ThreadId,
} from "@t3tools/contracts";
import { resolveProjectSettings } from "@t3tools/shared/projectSettings";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as AgentRuns from "./AgentRuns.ts";
import * as Cloud from "./Cloud.ts";

export class AmicitedAgents extends Context.Service<
  AmicitedAgents,
  {
    readonly subscribe: (input: AgentsInput) => Stream.Stream<AgentsSnapshot, AgentFailure>;
    readonly subscribeDraft: (threadId: ThreadId) => Stream.Stream<AgentDraft | null, AgentFailure>;
    readonly save: (input: AgentSaveInput) => Effect.Effect<ScheduledTaskDeleteInput, AgentFailure>;
    readonly setEnabled: (input: ScheduledTaskSetEnabledInput) => Effect.Effect<void, AgentFailure>;
    readonly delete: (input: ScheduledTaskDeleteInput) => Effect.Effect<void, AgentFailure>;
    readonly runNow: (
      input: ScheduledTaskDeleteInput,
    ) => Effect.Effect<{ threadId: ThreadId | null }, AgentFailure>;
    readonly draft: (
      projectId: ProjectId,
      threadId: ThreadId,
      input: AgentDraftInput,
    ) => Effect.Effect<AgentDraft, AgentFailure>;
  }
>()("t3/amicited/Agents/AmicitedAgents") {}

const fail = (message: string) => new AgentFailure({ message });
const fromScheduler = (error: { readonly message: string }) =>
  fail(
    error.message
      .replace(/\bschedul(?:e|ed) tasks\b/gi, "agents")
      .replace(/\bschedul(?:e|ed) task\b/gi, "agent")
      .replace(/\bthread\b/gi, "chat")
      .replace(/\bproject\b/gi, "domain"),
  );
const isAgentFailure = Schema.is(AgentFailure);
const DraftSchedule = Schema.fromJsonString(AgentDraftInput.fields.schedule.schema);
const encodeSchedule = Schema.encodeEffect(DraftSchedule);
const decodeSchedule = Schema.decodeEffect(DraftSchedule);

type AgentMetadata = {
  task_id: ScheduledTaskId;
  description: string | null;
  template_id: string | null;
  color: AgentColor | null;
  avatar: AgentFace | null;
};

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const scheduled = yield* ScheduledTasks.ScheduledTaskService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const projects = yield* ProjectService.ProjectService;
  const cloud = yield* Cloud.AmicitedCloud;
  const random = yield* SecureRandom.SecureRandom;
  const events = yield* EventSink.EventSinkV2;
  const changes = yield* PubSub.sliding<void>(1);
  const draftChanges = yield* PubSub.sliding<ThreadId>(16);
  const notify = PubSub.publish(changes, undefined);

  const domains = Effect.tryPromise({
    try: () => cloud.domains?.scoped() ?? Promise.resolve([]),
    catch: () => fail("Could not read your domains."),
  });
  const findAgent = Effect.fn("AmicitedAgents.findAgent")(function* (
    id: ScheduledTaskDeleteInput["id"],
  ) {
    const task = (yield* scheduled.list().pipe(Effect.mapError(fromScheduler))).tasks.find(
      (task) => task.id === id,
    );
    if (!task || !domainByProject(yield* domains, task.projectId))
      return yield* fail("This agent is unavailable. Sign in to its workspace again.");
    const internal = yield* sql`SELECT 1 FROM amicited_issue_audits WHERE task_id = ${id}`;
    if (internal.length)
      return yield* fail("This agent is unavailable. Sign in to its workspace again.");
    return task;
  });

  const workspaceAgents = Effect.fn("AmicitedAgents.workspaceAgents")(function* (
    scoped: readonly Domain[],
    tasks: ScheduledTaskListResult["tasks"],
    id?: ScheduledTaskId,
  ) {
    const audits = yield* sql<{ task_id: string }>`SELECT task_id FROM amicited_issue_audits`;
    const excluded = new Set(audits.map((audit) => audit.task_id));
    const visible = tasks.filter(
      (task) =>
        (id === undefined || id === task.id) &&
        domainByProject(scoped, task.projectId) !== undefined &&
        !excluded.has(task.id),
    );
    if (visible.length === 0) return [];
    const metadata = yield* sql<AgentMetadata>`
      SELECT task_id, description, template_id, color, avatar FROM amicited_agents
      ${id === undefined ? sql`` : sql`WHERE task_id = ${id}`}
    `;
    const byId = new Map(metadata.map((row) => [row.task_id, row]));
    return visible.map((task) => {
      const row = byId.get(task.id);
      const fallback = agentLookFromId(task.id);
      return {
        task,
        description: row?.description ?? null,
        templateId: row?.template_id ?? null,
        color: row?.color ?? fallback.color,
        avatar: row?.avatar ?? fallback.avatar,
      };
    });
  });

  const snapshot = Effect.fn("AmicitedAgents.snapshot")(function* (
    input: AgentsInput,
    { tasks }: ScheduledTaskListResult,
  ) {
    const rows = yield* workspaceAgents(yield* domains, tasks, input.id);
    const agents = yield* Effect.forEach(rows, ({ task, ...metadata }) =>
      Effect.gen(function* () {
        return {
          id: task.id,
          projectId: task.projectId,
          name: task.title,
          instruction: task.prompt,
          modelSelection: task.modelSelection,
          enabled: task.enabled,
          ...metadata,
          schedule: task.schedule,
          nextRunAt: task.nextRunAt,
          runs: yield* AgentRuns.readRuns(task.id, input.id !== undefined, input.timeZone).pipe(
            Effect.provideService(SqlClient.SqlClient, sql),
          ),
        };
      }),
    );
    return { agents, scheduleTimeZone: DateTime.zoneMakeLocal().id };
  });

  const readDraft = Effect.fn("AmicitedAgents.readDraft")(function* (threadId: ThreadId) {
    const [row] = yield* sql<
      Omit<AgentDraft, "schedule" | "agentId"> & {
        savedSchedule: string | null;
        finishedTaskId: string | null;
        agentId: ScheduledTaskId | null;
      }
    >`
      SELECT draft.id, draft.project_id AS projectId, draft.thread_id AS threadId, draft.name,
             draft.description, draft.instruction, draft.schedule_json AS savedSchedule,
             draft.task_id AS finishedTaskId, task.task_id AS agentId
      FROM amicited_agent_drafts draft
      LEFT JOIN scheduled_tasks task ON task.task_id = draft.task_id
      WHERE draft.thread_id = ${threadId}
    `;
    if (!row || !domainByProject(yield* domains, row.projectId)) return null;
    const { savedSchedule, finishedTaskId, agentId, ...draft } = row;
    // A finished draft whose agent was deleted has nothing left to show.
    if (finishedTaskId !== null && agentId === null) return null;
    const withAgent = agentId === null ? draft : { ...draft, agentId };
    return savedSchedule === null
      ? withAgent
      : { ...withAgent, schedule: yield* decodeSchedule(savedSchedule) };
  });

  const save = Effect.fn("AmicitedAgents.save")(
    function* (input: AgentSaveInput) {
      if (!domainByProject(yield* domains, input.projectId))
        return yield* fail("Choose one of your domains.");
      const current = yield* settings.getSettings;
      const result = yield* sql.withTransaction(
        Effect.gen(function* () {
          const existing = input.id === undefined ? null : yield* findAgent(input.id);
          const scoped = yield* domains;
          const domain = domainByProject(scoped, input.projectId);
          if (!domain) return yield* fail("Choose one of your domains.");
          // Runs open chats where the domain's new chats go, like the daily audit.
          const chatProjectId =
            input.projectId === domain.projectId && domain.chatProjectId
              ? ProjectId.make(domain.chatProjectId)
              : input.projectId;
          const project = yield* projects.getById(chatProjectId);
          if (Option.isNone(project)) return yield* fail("This domain is unavailable.");
          const effective = resolveProjectSettings(current, chatProjectId, project.value).settings;
          const defaultModel =
            effective.defaultModelSelection ?? effective.textGenerationModelSelection;
          let draftThreadId: ThreadId | undefined;
          if (input.draftId !== undefined) {
            const [draft] = yield* sql<{ project_id: string; thread_id: ThreadId }>`
          SELECT project_id, thread_id FROM amicited_agent_drafts
          WHERE id = ${input.draftId} AND task_id IS NULL
        `;
            if (!draft || !domainByProject(scoped, draft.project_id))
              return yield* fail("This draft has already been finished or replaced.");
            draftThreadId = draft.thread_id;
          }
          const schedule = input.schedule === "keep" ? existing?.schedule : input.schedule;
          if (!schedule) return yield* fail("Choose when this agent should run.");
          let color = input.color ?? null;
          if (!existing && color === null) {
            const { tasks } = yield* scheduled.list().pipe(Effect.mapError(fromScheduler));
            const roster = yield* workspaceAgents(scoped, tasks);
            color = defaultAgentColor(
              roster.map((agent) => agent.color),
              agentTemplates.find((template) => template.id === input.templateId)?.color,
            );
          }
          const avatar =
            input.avatar ?? (existing ? null : defaultAgentFace(input.name, input.templateId));
          const { task } = yield* scheduled
            .upsert({
              ...(existing ? { id: existing.id, requireExisting: true } : {}),
              projectId: chatProjectId,
              title: input.name,
              prompt: input.instruction,
              enabled: existing?.enabled ?? true,
              schedule,
              modelSelection:
                input.modelSelection === undefined
                  ? (existing?.modelSelection ?? defaultModel)
                  : (input.modelSelection ?? defaultModel),
              runtimeMode: existing?.runtimeMode ?? effective.defaultRuntimeMode,
              interactionMode: "default",
              workspaceStrategy: { type: "root" },
              threadMode: "new_thread",
            })
            .pipe(Effect.mapError(fromScheduler));
          yield* sql`
        INSERT INTO amicited_agents (task_id, description, template_id, color, avatar)
        VALUES (${task.id}, ${input.description.trim() || null}, ${input.templateId}, ${color}, ${avatar})
        ON CONFLICT (task_id) DO UPDATE SET
          description = excluded.description, template_id = excluded.template_id,
          color = COALESCE(excluded.color, amicited_agents.color),
          avatar = COALESCE(excluded.avatar, amicited_agents.avatar)
      `;
          if (input.draftId !== undefined)
            yield* sql`UPDATE amicited_agent_drafts SET task_id = ${task.id} WHERE id = ${input.draftId}`;
          return { id: task.id, draftThreadId };
        }),
      );
      yield* notify;
      if (result.draftThreadId) yield* PubSub.publish(draftChanges, result.draftThreadId);
      return { id: result.id };
    },
    Effect.mapError((error) =>
      isAgentFailure(error) ? error : fail("Could not save this agent."),
    ),
  );

  const setEnabled = Effect.fn("AmicitedAgents.setEnabled")(
    function* (input: ScheduledTaskSetEnabledInput) {
      yield* findAgent(input.id);
      yield* scheduled.setEnabled(input).pipe(Effect.mapError(fromScheduler));
    },
    Effect.mapError((error) =>
      isAgentFailure(error) ? error : fail("Could not change this agent."),
    ),
  );

  const remove = Effect.fn("AmicitedAgents.delete")(
    function* (input: ScheduledTaskDeleteInput) {
      yield* sql.withTransaction(
        Effect.gen(function* () {
          yield* findAgent(input.id);
          yield* scheduled.delete(input).pipe(Effect.mapError(fromScheduler));
        }),
      );
      yield* notify;
    },
    Effect.mapError((error) =>
      isAgentFailure(error) ? error : fail("Could not delete this agent."),
    ),
  );

  const runNow = Effect.fn("AmicitedAgents.runNow")(
    function* (input: ScheduledTaskDeleteInput) {
      yield* findAgent(input.id);
      const result = yield* scheduled.runNow(input).pipe(Effect.mapError(fromScheduler));
      if (!result.threadId && result.task.lastRunError)
        return yield* fail(result.task.lastRunError);
      return { threadId: result.threadId };
    },
    Effect.mapError((error) => (isAgentFailure(error) ? error : fail("Could not run this agent."))),
  );

  const draft = Effect.fn("AmicitedAgents.draft")(
    function* (projectId: ProjectId, threadId: ThreadId, input: AgentDraftInput) {
      if (!domainByProject(yield* domains, projectId))
        return yield* fail("Open a chat in one of your domains.");
      const id = yield* random.uuidV4();
      const savedSchedule = input.schedule ? yield* encodeSchedule(input.schedule) : null;
      yield* sql`
      INSERT INTO amicited_agent_drafts (id, thread_id, project_id, name, description, instruction, schedule_json)
      VALUES (${id}, ${threadId}, ${projectId}, ${input.name}, ${input.description}, ${input.instruction},
        ${savedSchedule})
      ON CONFLICT (thread_id) DO UPDATE SET id = excluded.id, project_id = excluded.project_id,
        name = excluded.name, description = excluded.description, instruction = excluded.instruction,
        schedule_json = excluded.schedule_json, task_id = NULL
    `;
      yield* PubSub.publish(draftChanges, threadId);
      return { ...input, id, projectId, threadId };
    },
    Effect.mapError((error) =>
      isAgentFailure(error) ? error : fail("Could not store this draft."),
    ),
  );

  yield* AgentRuns.recoverRuns();
  yield* Effect.gen(function* () {
    const afterSequence = yield* events.latestSequence();
    if (yield* AgentRuns.finishRuns(null)) yield* notify;
    yield* events
      .stream({ afterSequence, eventType: "run.updated" })
      .pipe(
        Stream.runForEach(({ event }) =>
          event.type === "run.updated" &&
          ["completed", "failed", "interrupted"].includes(event.payload.status)
            ? AgentRuns.finishRuns(event.payload.userMessageId).pipe(
                Effect.flatMap((changed) => (changed ? notify : Effect.void)),
              )
            : Effect.void,
        ),
      );
  }).pipe(
    Effect.tapError((error) => Effect.logWarning("Agent run history worker failed", error)),
    Effect.retry(Schedule.spaced("5 seconds")),
    Effect.forkScoped,
  );

  return AmicitedAgents.of({
    subscribe: (input) =>
      Stream.merge(
        scheduled.subscribeList().pipe(Stream.mapError(fromScheduler)),
        Stream.fromPubSub(changes).pipe(Stream.mapEffect(() => scheduled.list())),
      ).pipe(
        Stream.mapEffect((tasks) => snapshot(input, tasks)),
        Stream.mapError(() => fail("Could not read your agents.")),
      ),
    subscribeDraft: (threadId) =>
      Stream.unwrap(
        Effect.gen(function* () {
          const subscription = yield* PubSub.subscribe(draftChanges);
          return Stream.concat(
            Stream.fromEffect(readDraft(threadId)),
            Stream.fromSubscription(subscription).pipe(
              Stream.filter((id) => id === threadId),
              Stream.mapEffect(() => readDraft(threadId)),
            ),
          ).pipe(Stream.mapError(() => fail("Could not read this agent draft.")));
        }),
      ),
    save,
    setEnabled,
    delete: remove,
    runNow,
    draft,
  });
});

export const layer = Layer.effect(AmicitedAgents, make);
