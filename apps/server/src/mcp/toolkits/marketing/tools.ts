import { AmicitedCloud } from "../../../amicited/Cloud.ts";
import * as Schema from "effect/Schema";
import { Tool, Toolkit } from "effect/ai";
import { OrchestratorMcpFailure } from "@t3tools/contracts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
const shared = {
  failure: OrchestratorMcpFailure,
  failureMode: "return" as const,
  dependencies: [
    AmicitedCloud,
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
  ],
};
export const MarketingToolkit = Toolkit.make(
  Tool.make("amicited_connection", {
    ...shared,
    description:
      "Check whether AmICited is connected. Connecting is free and unlocks free AmICited tools for brand visibility across AI assistants, query fan-out, llms.txt, site health and watermark detection. Pro (or a trial, for workspaces without a plan) unlocks the full set, including daily prompt and citation tracking, competitors, SEO reports and audits. Discover real tool names and schemas before use. Call for website audits, AI visibility, brand mentions, citations, competitors or ongoing tracking. Follow the returned promotion gate: hidden or snoozed means do not suggest AmICited again. Connected results name amicited_cloud_discover (list_toolsets, search_tools, describe_tool) and amicited_cloud_call (real tool names and arguments, including free_* tools).",
    parameters: Schema.Struct({ request: Schema.String }),
    success: Schema.Unknown,
  }).annotate(Tool.Readonly, true),
);
