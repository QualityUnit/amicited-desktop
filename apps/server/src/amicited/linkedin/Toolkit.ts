import {
  LinkedInInstant,
  LinkedInSessionAction,
  LinkedInState,
  linkedInContent,
  linkedInProposal,
  linkedInTarget,
  linkedInTime,
} from "@amicited/cloud-client/linkedin";
import { LinkedInId, LinkedInPage } from "@amicited/cloud-client/linkedinDirectory";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import * as McpInvocationContext from "../../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../../mcp/McpToolAccess.ts";
import { readCaller, assertLiveCaller } from "../../mcp/threadAccess.ts";
import * as ThreadManagement from "../../orchestration-v2/ThreadManagementService.ts";
import { Connections } from "../Connections.ts";
import { jsonToolResult } from "../toolResult.ts";
import { Publishing } from "./Publishing.ts";
import type { ToolInput } from "./Queue.ts";

const shared = {
  success: Schema.Unknown,
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    Publishing,
    Connections,
    ThreadManagement.ThreadManagementService,
    McpInvocationContext.McpInvocationContext,
  ],
};
const key = { request_id: LinkedInId };
const mutation = { ...key, ...linkedInTarget };
export const LinkedInToolkit = Toolkit.make(
  Tool.make("amicited_linkedin_list_accounts", {
    ...shared,
    description:
      "Find LinkedIn members and delivery options. Use names with people, IDs only in tools. Ask if ambiguous.",
    parameters: Schema.Struct(LinkedInPage),
  })
    .annotate(Tool.Strict, true)
    .annotate(Tool.Readonly, true),
  Tool.make("amicited_linkedin_request_session", {
    ...shared,
    description:
      "Ask the member to manage this account in Connections. Never collect credentials or control LinkedIn.",
    parameters: Schema.Struct({ ...key, account_id: LinkedInId, action: LinkedInSessionAction }),
  }).annotate(Tool.Strict, true),
  Tool.make("amicited_linkedin_list_assets", {
    ...shared,
    description: "List local article image IDs shared with this chat.",
    parameters: Schema.Struct(LinkedInPage),
  })
    .annotate(Tool.Strict, true)
    .annotate(Tool.Readonly, true),
  Tool.make("amicited_linkedin_preview", {
    ...shared,
    description:
      "Validate a proposed LinkedIn job without saving or publishing. Use an offset matching the IANA time zone.",
    parameters: Schema.Struct(linkedInProposal),
  })
    .annotate(Tool.Strict, true)
    .annotate(Tool.Readonly, true),
  Tool.make("amicited_linkedin_schedule", {
    ...shared,
    description:
      "Save for human review on this desktop. Native articles require assisted delivery and the member sets the LinkedIn clock. Use one UUID per request, reuse on replay. Never claim publication on approval.",
    parameters: Schema.Struct({ ...key, ...linkedInProposal }),
  }).annotate(Tool.Strict, true),
  Tool.make("amicited_linkedin_get_job", {
    ...shared,
    description:
      "Read current local status, revision and evidence. Unverified requires a member check.",
    parameters: Schema.Struct({ job_id: LinkedInId }),
  })
    .annotate(Tool.Strict, true)
    .annotate(Tool.Readonly, true),
  Tool.make("amicited_linkedin_list_jobs", {
    ...shared,
    description: "List this project's LinkedIn jobs in [from,to), up to 93 days.",
    parameters: Schema.Struct({
      from: LinkedInInstant,
      to: LinkedInInstant,
      account_id: Schema.optionalKey(LinkedInId),
      state: Schema.optionalKey(LinkedInState),
      ...LinkedInPage,
    }),
  })
    .annotate(Tool.Strict, true)
    .annotate(Tool.Readonly, true),
  Tool.make("amicited_linkedin_replace_job", {
    ...shared,
    description: "Update an unsent job for the same author. Requires fresh approval.",
    parameters: Schema.Struct({ ...mutation, ...linkedInContent }),
  }).annotate(Tool.Strict, true),
  Tool.make("amicited_linkedin_cancel_job", {
    ...shared,
    description: "Cancel before dispatch. The member must cancel native schedules on LinkedIn.",
    parameters: Schema.Struct(mutation),
  }).annotate(Tool.Strict, true),
  Tool.make("amicited_linkedin_request_review", {
    ...shared,
    description: "Show this job in Connections for a member to review.",
    parameters: Schema.Struct(mutation),
  }).annotate(Tool.Strict, true),
  Tool.make("amicited_linkedin_retry_job", {
    ...shared,
    description: "Repropose a failed or missed job at a new time after checking the cause.",
    parameters: Schema.Struct({ ...mutation, ...linkedInTime }),
  }).annotate(Tool.Strict, true),
);
const call = Effect.fn("LinkedIn.mcp")(function* (input: ToolInput) {
  const caller = yield* readCaller();
  yield* assertLiveCaller(caller);
  const threadId = caller.scope.thread?.threadId;
  const projectId = caller.caller?.projectId;
  if (!projectId || !threadId)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Run this in a workspace project chat.",
    });
  const result = yield* (yield* Publishing).tool({ threadId, projectId }, input).pipe(
    Effect.mapError(
      (e) =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: e.retryAfter
            ? `${e.message}. Wait at least ${e.retryAfter} seconds.`
            : e.message,
        }),
    ),
  );
  if (
    input.action === "review" ||
    input.action === "session" ||
    input.action === "schedule" ||
    input.action === "retry" ||
    input.action === "replace"
  )
    (yield* Connections).engine.requestConnection(
      threadId,
      "linkedin",
      input.action === "session" ? "Manage LinkedIn accounts" : "Review LinkedIn job",
    );
  return yield* jsonToolResult(result);
});
export const layer = McpToolAccess.toLayer(LinkedInToolkit, {
  amicited_linkedin_list_accounts: McpToolAccess.readsAsCaller((p) =>
    call({ ...p, action: "list_accounts" }),
  ),
  amicited_linkedin_request_session: McpToolAccess.writes((p) =>
    call({ ...p, operation: p.action, action: "session" }),
  ),
  amicited_linkedin_list_assets: McpToolAccess.readsAsCaller((p) =>
    call({ ...p, action: "list_assets" }),
  ),
  amicited_linkedin_preview: McpToolAccess.readsAsCaller((p) => call({ ...p, action: "preview" })),
  amicited_linkedin_schedule: McpToolAccess.writes((p) => call({ ...p, action: "schedule" })),
  amicited_linkedin_get_job: McpToolAccess.readsAsCaller((p) => call({ ...p, action: "get" })),
  amicited_linkedin_list_jobs: McpToolAccess.readsAsCaller((p) =>
    call({ ...p, action: "list_jobs" }),
  ),
  amicited_linkedin_replace_job: McpToolAccess.writes((p) => call({ ...p, action: "replace" })),
  amicited_linkedin_cancel_job: McpToolAccess.writes((p) => call({ ...p, action: "cancel" })),
  amicited_linkedin_request_review: McpToolAccess.writes((p) => call({ ...p, action: "review" })),
  amicited_linkedin_retry_job: McpToolAccess.writes((p) => call({ ...p, action: "retry" })),
});
