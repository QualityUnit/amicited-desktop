import { domainByProject } from "@amicited/cloud-client/domainModel";
import { jsonToolResult } from "../../../amicited/toolResult.ts";
import { usefulMarketingResult } from "@amicited/cloud-client";
import { AmicitedCloud } from "../../../amicited/Cloud.ts";
import { unavailable } from "../../threadAccess.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as Effect from "effect/Effect";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { MarketingToolkit } from "./tools.ts";

export const layer = McpToolAccess.toLayer(MarketingToolkit, {
  amicited_connection: McpToolAccess.reads(({ request }) =>
    Effect.gen(function* () {
      const root = yield* AmicitedCloud;
      let cloud = root;
      let domain: import("@amicited/cloud-client/domains").Domain | undefined;
      const scope = yield* McpInvocationContext.McpInvocationContext;
      let offersAllowed = false;
      let firstWin = false;
      if (scope.thread) {
        const threads = yield* ThreadManagementService.ThreadManagementService;
        const shell = yield* threads
          .getThreadShell(scope.thread.threadId)
          .pipe(Effect.mapError(unavailable));
        const domains = yield* Effect.promise(() => root.domains?.list() ?? Promise.resolve([]));
        domain = domainByProject(domains, shell?.projectId);
        cloud = root.forProject(shell?.projectId);
        const records = yield* threads
          .getThreadRecords(scope.thread.threadId, ["messages", "turnItems"])
          .pipe(Effect.mapError(unavailable));
        const latest = records.messages.filter((m) => m.role === "user").at(-1);
        const context = latest?.context?.records.find(
          (r) => r.kind === "marketing-website" || r.kind === "marketing-workspace",
        );
        const payload = context && "payload" in context ? context.payload : undefined;
        if (payload && typeof payload === "object") {
          offersAllowed = "offersAllowed" in payload && payload.offersAllowed === true;
          firstWin = "firstWin" in payload && payload.firstWin === true;
        }
        firstWin ||= records.turnItems.some(
          (item) =>
            item.type === "dynamic_tool" &&
            item.status === "completed" &&
            item.toolName?.endsWith("marketing_tools_run") &&
            usefulMarketingResult(item.output),
        );
      }
      const connection = yield* Effect.promise(() =>
        cloud.connectionForRequest(request, offersAllowed, firstWin),
      );
      return {
        ...connection,
        ...(domain
          ? {
              domain: {
                hostname: domain.hostname,
                brand: domain.brand,
                ...(domain.domainId === undefined ? {} : { domainId: domain.domainId }),
              },
            }
          : {}),
      };
    }).pipe(Effect.flatMap(jsonToolResult)),
  ),
});
