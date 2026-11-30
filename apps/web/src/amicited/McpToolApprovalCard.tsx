import type {
  ProviderApprovalDecision,
  RuntimeRequestId,
  ScopedThreadRef,
} from "@t3tools/contracts";
import type { PendingApproval } from "../session-logic";
import { mcpServerDisplayName } from "./mcpApprovals.logic";
import {
  humanizeToolName,
  ToolApprovalCard,
  type ToolApprovalChoice,
  type ToolApprovalPresentation,
} from "./ToolApprovalCard";
import { useRecordToolApproval, useToolApprovalPreference } from "./useToolApprovalState";

type McpPendingApproval = PendingApproval & {
  mcpTool: NonNullable<PendingApproval["mcpTool"]>;
};

function mcpPresentation(approval: McpPendingApproval): ToolApprovalPresentation {
  const { server, tool, arguments: args } = approval.mcpTool;
  const app = mcpServerDisplayName(server);
  return {
    app,
    title: `${humanizeToolName(tool)} in ${app}`,
    subtitle: tool,
    arguments: args,
    amicited: app === "AmICited",
    ...(approval.reason ? { consequenceDetail: approval.reason } : {}),
  };
}

export function McpToolApprovalCard({
  approval,
  pending,
  disabled,
  threadRef,
  respond,
}: {
  approval: McpPendingApproval;
  pending: readonly PendingApproval[];
  disabled: boolean;
  threadRef: ScopedThreadRef | null;
  respond:
    | ((requestId: RuntimeRequestId, decision: ProviderApprovalDecision) => Promise<unknown>)
    | undefined;
}) {
  const preference = useToolApprovalPreference(threadRef?.environmentId);
  const record = useRecordToolApproval(threadRef);
  const { server, supportsSession, supportsAlways, keyboardAccept } = approval.mcpTool;
  const target = { kind: "mcp", key: server } as const;
  const presentation = mcpPresentation(approval);

  const submit = async (id: RuntimeRequestId, choice: ToolApprovalChoice) => {
    const result = await respond?.(id, choice);
    if (!result || (typeof result === "object" && "_tag" in result && result._tag !== "Success")) {
      throw new Error("This approval is no longer pending.");
    }
  };

  return (
    <ToolApprovalCard
      presentation={presentation}
      disabled={disabled || !respond}
      supportsSession={supportsSession}
      keyboardAccept={keyboardAccept}
      always={
        supportsAlways !== false
          ? {
              label: `Always allow ${presentation.app}`,
              subtitle: `Every ${presentation.app} tool, in all chats`,
              locked: preference.locked(target),
              disabled: !preference.canUpdate(target),
            }
          : undefined
      }
      onChoice={async (choice) => {
        if (choice === "acceptAlways") {
          const matches = pending.flatMap((item) =>
            item.mcpTool &&
            item.mcpTool.supportsAlways !== false &&
            item.responseCapability === "live"
              ? [{ id: item.requestId, key: item.mcpTool.server }]
              : [],
          );
          const undo = await preference.allow(target, {
            current: approval.requestId,
            pending: matches,
            accept: async (id, primary) => {
              await submit(id, "acceptAlways");
              if (primary) return;
              const other = pending.find((item) => item.requestId === id);
              if (other?.mcpTool) {
                record({
                  id,
                  source: "provider",
                  presentation: mcpPresentation({ ...other, mcpTool: other.mcpTool }),
                });
              }
            },
          });
          record({
            id: approval.requestId,
            source: "provider",
            presentation,
            always: {
              family: presentation.app,
              undo: async () => {
                await undo();
                record({ id: approval.requestId, source: "provider", presentation });
              },
            },
          });
          return;
        }
        await submit(approval.requestId, choice);
        if (choice !== "decline")
          record({ id: approval.requestId, source: "provider", presentation });
      }}
    />
  );
}
