import { agentColors, agentFaces } from "@amicited/cloud-client/setup";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

import { ModelSelection } from "./modelSelection.ts";
import { ProjectId, ScheduledTaskId, ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import {
  ScheduledTaskDeleteInput,
  ScheduledTaskSchedule,
  ScheduledTaskSetEnabledInput,
  ScheduledTaskUpsertSchedule,
} from "./scheduledTask.ts";

const AgentSchedule = Schema.Union([
  ScheduledTaskUpsertSchedule.members[0],
  ScheduledTaskUpsertSchedule.members[1],
  ScheduledTaskUpsertSchedule.members[2],
]);

const AgentColor = Schema.Literals(agentColors);
export type AgentColor = typeof AgentColor.Type;
const AgentFace = Schema.Literals(agentFaces);
export type AgentFace = typeof AgentFace.Type;

export const AgentDraftInput = Schema.Struct({
  name: TrimmedNonEmptyString.check(Schema.isMaxLength(120)),
  description: TrimmedNonEmptyString.check(Schema.isMaxLength(500)),
  instruction: TrimmedNonEmptyString,
  schedule: Schema.optionalKey(AgentSchedule),
});
export type AgentDraftInput = typeof AgentDraftInput.Type;

export const AgentSaveInput = Schema.Struct({
  id: Schema.optionalKey(ScheduledTaskId),
  name: AgentDraftInput.fields.name,
  description: Schema.String.check(Schema.isMaxLength(500)),
  instruction: AgentDraftInput.fields.instruction,
  projectId: ProjectId,
  templateId: Schema.NullOr(Schema.String),
  modelSelection: Schema.optionalKey(Schema.NullOr(ModelSelection)),
  color: Schema.optionalKey(AgentColor),
  avatar: Schema.optionalKey(AgentFace),
  schedule: Schema.Union([AgentSchedule, Schema.Literal("keep")]),
  draftId: Schema.optionalKey(Schema.String),
});
export type AgentSaveInput = typeof AgentSaveInput.Type;

export const AgentDraft = Schema.Struct({
  ...AgentDraftInput.fields,
  id: Schema.String,
  projectId: ProjectId,
  threadId: ThreadId,
  /** Set once setup is finished; the agent this draft became. */
  agentId: Schema.optionalKey(ScheduledTaskId),
});
export type AgentDraft = typeof AgentDraft.Type;

export const AgentRun = Schema.Struct({
  id: Schema.String,
  taskId: ScheduledTaskId,
  scheduledAt: Schema.NullOr(Schema.String),
  startedAt: Schema.NullOr(Schema.String),
  finishedAt: Schema.NullOr(Schema.String),
  status: Schema.Literals(["running", "done", "failed", "missed"]),
  trigger: Schema.Literals(["scheduled", "manual", "webhook"]),
  error: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  chatTitle: Schema.NullOr(Schema.String),
});
export type AgentRun = typeof AgentRun.Type;

export const MarketingAgent = Schema.Struct({
  id: ScheduledTaskId,
  projectId: ProjectId,
  name: Schema.String,
  instruction: Schema.String,
  description: Schema.NullOr(Schema.String),
  templateId: Schema.NullOr(Schema.String),
  modelSelection: ModelSelection,
  color: AgentColor,
  avatar: AgentFace,
  enabled: Schema.Boolean,
  schedule: ScheduledTaskSchedule,
  nextRunAt: Schema.NullOr(Schema.String),
  runs: Schema.Array(AgentRun),
});
export type MarketingAgent = typeof MarketingAgent.Type;

const AgentsSnapshot = Schema.Struct({
  agents: Schema.Array(MarketingAgent),
  scheduleTimeZone: Schema.String,
});
export type AgentsSnapshot = typeof AgentsSnapshot.Type;

const AgentsInput = Schema.Struct({
  id: Schema.optionalKey(ScheduledTaskId),
  timeZone: Schema.optionalKey(Schema.String.check(Schema.isMaxLength(100))),
});
export type AgentsInput = typeof AgentsInput.Type;
const AgentDraftInputScope = Schema.Struct({ threadId: ThreadId });

export class AgentFailure extends Schema.TaggedError<AgentFailure>()("AgentFailure", {
  message: Schema.String,
}) {}

export const agentRpcs = [
  Rpc.make("amicited.agents.subscribe", {
    payload: AgentsInput,
    success: AgentsSnapshot,
    error: AgentFailure,
    stream: true,
  }),
  Rpc.make("amicited.agents.subscribeDraft", {
    payload: AgentDraftInputScope,
    success: Schema.NullOr(AgentDraft),
    error: AgentFailure,
    stream: true,
  }),
  Rpc.make("amicited.agents.save", {
    payload: AgentSaveInput,
    success: ScheduledTaskDeleteInput,
    error: AgentFailure,
  }),
  Rpc.make("amicited.agents.setEnabled", {
    payload: ScheduledTaskSetEnabledInput,
    success: Schema.Void,
    error: AgentFailure,
  }),
  Rpc.make("amicited.agents.delete", {
    payload: ScheduledTaskDeleteInput,
    success: Schema.Void,
    error: AgentFailure,
  }),
  Rpc.make("amicited.agents.runNow", {
    payload: ScheduledTaskDeleteInput,
    success: Schema.Struct({ threadId: Schema.NullOr(ThreadId) }),
    error: AgentFailure,
  }),
] as const;
