import type { PendingCloudApproval } from "@amicited/cloud-client/rpc";
import type { ScopedThreadRef } from "@t3tools/contracts";
import {
  AllowedToolApprovalRow,
  ToolApprovalCard,
  type ToolApprovalPresentation,
} from "../amicited/ToolApprovalCard";
import {
  useRecordToolApproval,
  useResolvedToolApprovals,
  useToolApprovalPreference,
} from "../amicited/useToolApprovalState";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "../components/ui/collapsible";
import { ChevronRight } from "lucide-react";
import { useThreadVisibleTurnItems } from "../state/entities";
import { useWorkspaceMode } from "@amicited/ui-marketing";
import { useAtomValue } from "@effect/atom-react";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
export function CloudDisclosure({
  label,
  children,
}: {
  label: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <Collapsible>
      <CollapsibleTrigger className="group flex items-center gap-2 text-xs text-muted-foreground">
        <ChevronRight className="size-3 group-data-open:rotate-90" />
        {label}
      </CollapsibleTrigger>
      <CollapsiblePanel animate={false}>{children}</CollapsiblePanel>
    </Collapsible>
  );
}
const approval = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.cloud.answerApproval",
  label: "cloud:approval",
});
const approvalStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.cloud.subscribeApprovals",
  label: "cloud:approvals",
  idleTtlMs: 0,
});
const emptyPending: readonly PendingCloudApproval[] = [];
const noApprovals = Atom.make(AsyncResult.success(emptyPending));
export function useCloudApprovals(
  environmentId: import("@t3tools/contracts").EnvironmentId | null | undefined,
) {
  const value = useAtomValue(
    environmentId ? approvalStream({ environmentId, input: undefined }) : noApprovals,
  );
  return Option.getOrElse(AsyncResult.value(value), () => emptyPending);
}
type CloudCallAnchor = { id: string; tool: unknown; arguments: unknown; active: boolean };

export function CloudPendingApprovals({
  threadRef,
  tool,
  arguments: args,
  fallback,
  unclaimed,
  anchor,
  active = true,
}: {
  threadRef: ScopedThreadRef | null;
  fallback?: React.ReactNode;
  unclaimed?: readonly CloudCallAnchor[];
  tool?: unknown;
  arguments?: unknown;
  anchor?: string | undefined;
  active?: boolean;
}) {
  const requests = useCloudApprovals(threadRef?.environmentId);
  const resolved = useResolvedToolApprovals(threadRef);
  const matching = !active
    ? []
    : requests.filter(
        (request) =>
          request.threadId === threadRef?.threadId &&
          !resolved.has(request.requestId) &&
          (unclaimed
            ? !unclaimed.some(
                (call) => call.active && matchesCloudApproval(request, call.tool, call.arguments),
              )
            : tool === undefined || matchesCloudApproval(request, tool, args)),
      );
  const allowed = [...resolved.values()].filter(
    (result) =>
      result.source === "cloud" &&
      (unclaimed ? !unclaimed.some((call) => call.id === result.anchor) : result.anchor === anchor),
  );
  const content = (
    <>
      {allowed.map((result) => (
        <AllowedToolApprovalRow key={result.id} result={result} />
      ))}
      {matching.length && threadRef
        ? matching.map((request) => (
            <CloudApproval
              key={request.requestId}
              request={request}
              threadRef={threadRef}
              anchor={anchor}
            />
          ))
        : fallback}
    </>
  );
  if (!unclaimed || (allowed.length === 0 && matching.length === 0)) return content;
  return (
    <div className="messages-timeline-row-frame">
      <div className="chat-content-lane">{content}</div>
    </div>
  );
}

export function CloudUnclaimedApprovals({ threadRef }: { threadRef: ScopedThreadRef | null }) {
  const visible = useThreadVisibleTurnItems(threadRef);
  const marketer = useWorkspaceMode() === "marketer";
  const claimed = marketer
    ? visible.flatMap(({ item }) => {
        if (item.type !== "dynamic_tool" || !item.toolName?.includes("amicited_cloud_call"))
          return [];
        const input = item.input as { tool?: unknown; arguments?: unknown } | undefined;
        return input?.tool
          ? [
              {
                tool: input.tool,
                arguments: input.arguments,
                id: item.id,
                active: item.status !== "completed" && item.status !== "failed",
              },
            ]
          : [];
      })
    : [];
  return <CloudPendingApprovals threadRef={threadRef} unclaimed={claimed} />;
}

function matchesCloudApproval(request: PendingCloudApproval, tool: unknown, args: unknown) {
  const normalize = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(normalize);
    if (value && typeof value === "object")
      return Object.fromEntries(
        Object.entries(value)
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([key, item]) => [key, normalize(item)]),
      );
    return value;
  };
  return (
    request.tool === tool &&
    JSON.stringify(normalize(request.arguments)) === JSON.stringify(normalize(args))
  );
}

const confirmationLabels = {
  checks: { menu: "Always allow checks that use credits", allowed: "Checks that use credits" },
  changes: { menu: "Always allow changes", allowed: "Changes" },
  platformConnections: {
    menu: "Always allow platform connection changes",
    allowed: "Platform connection changes",
  },
};

function oneTimeAction(tool: string): NonNullable<ToolApprovalPresentation["oneTimeAction"]> {
  if (tool === "activate_domain") return "Activate domain";
  if (/(^|_)delete(_|$)|^remove_/.test(tool)) return "Delete";
  return "Confirm";
}

function CloudApproval({
  request,
  threadRef,
  anchor,
}: {
  request: PendingCloudApproval;
  threadRef: ScopedThreadRef;
  anchor?: string | undefined;
}) {
  const { environmentId } = threadRef;
  const answer = useAtomCommand(approval);
  const allowed = useAtomValue(approval.permissionAtom(environmentId));
  const preference = useToolApprovalPreference(environmentId);
  const record = useRecordToolApproval(threadRef);
  const requiresConfirmation = request.family === "deletes";
  const platformConnection = request.family === "platformConnections";
  const target = requiresConfirmation
    ? undefined
    : ({ kind: "amicited", key: request.family } as const);
  const presentation: ToolApprovalPresentation = {
    app: "AmICited",
    amicited: true,
    title: request.title,
    subtitle: request.consequence,
    arguments: request.arguments,
    summaryArguments: request.summaryArguments,
    ...(requiresConfirmation ? { oneTimeAction: oneTimeAction(request.tool) } : {}),
  };
  const resolution = { id: request.requestId, source: "cloud", anchor, presentation } as const;
  const submit = async (decision: "accept" | "acceptForSession" | "decline") => {
    const response = await answer({
      environmentId,
      input: { requestId: request.requestId, decision },
    });
    if (response._tag !== "Success") throw new Error("This approval is no longer pending.");
  };
  return (
    <ToolApprovalCard
      presentation={presentation}
      disabled={!allowed}
      keyboardAccept={!platformConnection}
      supportsSession={!requiresConfirmation && !platformConnection}
      always={
        target && {
          label: confirmationLabels[target.key].menu,
          subtitle: "AmICited, in all chats",
          locked: preference.locked(target),
          disabled: !preference.canUpdate(target),
        }
      }
      onChoice={async (choice) => {
        if (choice === "acceptAlways") {
          if (!target) return;
          const undo = await preference.allow(target, {
            current: request.requestId,
            pending: [],
            accept: () => submit("accept"),
          });
          record({
            ...resolution,
            always: {
              family: confirmationLabels[target.key].allowed,
              undo: async () => {
                await undo();
                record(resolution);
              },
            },
          });
          return;
        }
        await submit(choice);
        if (choice !== "decline") record(resolution);
      }}
    />
  );
}
