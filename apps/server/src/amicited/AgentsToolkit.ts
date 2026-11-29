import { AgentDraftInput, OrchestratorMcpFailure } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";

import * as McpInvocationContext from "../mcp/McpInvocationContext.ts";
import * as McpToolAccess from "../mcp/McpToolAccess.ts";
import { readCaller } from "../mcp/threadAccess.ts";
import * as ThreadManagement from "../orchestration-v2/ThreadManagementService.ts";
import * as Agents from "./Agents.ts";
import { jsonToolResult } from "./toolResult.ts";

export const toolkit = Toolkit.make(
  Tool.make("amicited_agent_draft", {
    description:
      "Prepare a scheduled agent for review in this domain's chat. Provide a short name, one-sentence description, and the instruction to send on each run. An optional schedule is a suggestion. The user finishes setup before any run can be scheduled.",
    parameters: AgentDraftInput,
    success: Schema.Unknown,
    failure: OrchestratorMcpFailure,
    failureMode: "return",
    dependencies: [
      ThreadManagement.ThreadManagementService,
      McpInvocationContext.McpInvocationContext,
      Agents.AmicitedAgents,
    ],
  }),
);

const draft = Effect.fn("AmicitedAgents.mcpDraft")(function* (input: AgentDraftInput) {
  const caller = yield* readCaller();
  const projectId = caller.caller?.projectId;
  const threadId = caller.scope.thread?.threadId;
  if (!projectId || !threadId)
    return yield* new OrchestratorMcpFailure({
      code: "invalid_request",
      message: "Open a chat in a domain to draft an agent.",
    });
  const agents = yield* Agents.AmicitedAgents;
  const result = yield* agents.draft(projectId, threadId, input).pipe(
    Effect.mapError(
      (error) =>
        new OrchestratorMcpFailure({
          code: "invalid_request",
          message: error.message,
        }),
    ),
  );
  return yield* jsonToolResult({ draftId: result.id, name: result.name });
});

export const layer = McpToolAccess.toLayer(toolkit, {
  amicited_agent_draft: McpToolAccess.writes(draft),
});
