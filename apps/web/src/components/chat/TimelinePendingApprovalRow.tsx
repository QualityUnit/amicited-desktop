import { McpToolApprovalCard } from "../../amicited/McpToolApprovalCard";
import { domainForChatProject, useLocalProject } from "../../marketingDomainStore";
import { formatWorkspaceRelativePath } from "../../filePathDisplay";
import { useDomains } from "../../marketingDomains";
import { useThreadShell } from "../../state/entities";
import { SignalMark, useWorkspaceMode } from "@amicited/ui-marketing";
import { MarketingApprovalCard, useMarketingApproval } from "../../marketingChat";
import {
  FULL_ACCESS_OVERRIDE_QUESTION,
  fullAccessOverrideExplanation,
} from "@t3tools/client-runtime/state/thread-requests";
import { ShieldIcon } from "lucide-react";
import { memo, use } from "react";
import { type PendingApproval } from "../../session-logic";
import { Button, InlineButton } from "../ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "../ui/popover";
import { ComposerPendingApprovalActions } from "./ComposerPendingApprovalActions";
import { ToolActivityIconView, type WorkEntryIconName } from "./TimelineToolActivityIcon";
import { TimelineRowCtx } from "./timelineRowContext";
import { WorkLogRow } from "./WorkLog";

const APPROVAL_PRESENTATION = {
  command: { icon: "terminal", label: "Command approval", detailLabel: "Command" },
  "file-change": { icon: "square-pen", label: "File change approval", detailLabel: "File change" },
  "file-read": { icon: "eye", label: "File read approval", detailLabel: "File to read" },
  permission: {
    icon: "wrench",
    label: "App permission approval",
    detailLabel: "Permission request",
  },
  "mcp-elicitation": {
    icon: "hammer",
    label: "App access approval",
    detailLabel: "App access request",
  },
} satisfies Record<
  PendingApproval["requestKind"],
  { icon: WorkEntryIconName; label: string; detailLabel: string }
>;

export const TimelinePendingApprovalRow = memo(function TimelinePendingApprovalRow({
  approval,
}: {
  approval: PendingApproval;
}) {
  const {
    respondingRequestIds,
    canOperateThread,
    onRespondToApproval,
    threadRef,
    workspaceRoot,
    pendingApprovals,
  } = use(TimelineRowCtx);
  const marketer = useWorkspaceMode() === "marketer";
  const siteEdit = marketer && approval.requestKind === "file-change";
  const thread = useThreadShell(threadRef);
  const { rows: domains } = useDomains(threadRef?.environmentId);
  const localProject = useLocalProject(threadRef?.environmentId, thread?.projectId);
  const siteFolder =
    domainForChatProject(domains, thread?.projectId)?.siteFiles ?? localProject?.folder;
  const files = approval.files?.map((path) =>
    formatWorkspaceRelativePath(path, workspaceRoot, marketer),
  );
  const siteAction = marketer
    ? approval.requestKind === "file-change"
      ? files?.length
        ? `Edit ${files.length} ${files.length === 1 ? "file" : "files"} in ${siteFolder ? "your site" : "this folder"}: ${files.slice(0, 2).join(", ")}${files.length > 2 ? ` and ${files.length - 2} more` : ""}`
        : `Edit files in ${siteFolder ? "your site" : "this folder"}`
      : approval.requestKind === "command"
        ? `Run a command in ${siteFolder ? "your site folder" : "this folder"}`
        : null
    : null;
  const marketingInput = useMarketingApproval(threadRef, approval.requestId);
  const presentation = APPROVAL_PRESENTATION[approval.requestKind];
  const canRespond = approval.responseCapability === "live";
  if (approval.mcpTool) {
    return (
      <McpToolApprovalCard
        approval={{ ...approval, mcpTool: approval.mcpTool }}
        pending={[...pendingApprovals.values()]}
        disabled={
          !canOperateThread || !canRespond || respondingRequestIds.includes(approval.requestId)
        }
        threadRef={threadRef}
        respond={onRespondToApproval}
      />
    );
  }
  if (marketingInput)
    return (
      <MarketingApprovalCard
        input={marketingInput}
        approval={approval}
        disabled={
          !canOperateThread || !canRespond || respondingRequestIds.includes(approval.requestId)
        }
        onRespond={onRespondToApproval}
      />
    );
  return (
    <WorkLogRow
      role="group"
      aria-label={presentation.label}
      data-v2-item-type="approval_request"
      wrapLabel
      icon={
        <ToolActivityIconView
          icon={undefined}
          fallbackName={presentation.icon}
          className="block size-4 shrink-0 stroke-2 text-icon-muted"
          muted
        />
      }
      label={
        <>
          {siteAction && <span className="text-sm">{siteAction}</span>}
          {siteEdit && (
            <details>
              <summary className="cursor-pointer text-xs text-muted-foreground">More</summary>
              <pre className="whitespace-pre-wrap text-xs">
                {approval.detail || presentation.label}
              </pre>
            </details>
          )}
          {!siteEdit && (
            <code
              aria-label={presentation.detailLabel}
              className="block max-h-40 min-w-0 overflow-auto whitespace-pre-wrap font-mono text-xs leading-5 text-foreground select-text! wrap-anywhere [scrollbar-width:thin] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring/70"
              data-approval-detail="complete"
              tabIndex={0}
            >
              {approval.detail || presentation.label}
            </code>
          )}
        </>
      }
    >
      <div className="ms-7.5 flex min-w-0 flex-col gap-1 pb-1 text-xs">
        {approval.appName ? (
          <span className="text-muted-foreground wrap-anywhere">{approval.appName}</span>
        ) : null}
        {approval.reason ? (
          <span className="text-muted-foreground select-text wrap-anywhere">{approval.reason}</span>
        ) : null}
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {canRespond ? (
            <>
              <span className="inline-flex items-center gap-1 text-warning">
                {marketer ? (
                  <SignalMark size={14} state="attention" className="shrink-0 text-foreground" />
                ) : (
                  <ShieldIcon aria-hidden className="size-3 shrink-0" />
                )}
                {marketer ? "Needs your OK" : "Waiting for approval"}
              </span>
              {onRespondToApproval ? (
                <>
                  <span aria-hidden className="text-muted-foreground">
                    ·
                  </span>
                  {siteEdit ? (
                    <>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={
                          !canOperateThread || respondingRequestIds.includes(approval.requestId)
                        }
                        onClick={() => {
                          void onRespondToApproval(approval.requestId, "decline");
                        }}
                      >
                        Decline
                      </Button>
                      <Button
                        size="xs"
                        variant="outline"
                        disabled={
                          !canOperateThread || respondingRequestIds.includes(approval.requestId)
                        }
                        onClick={() => {
                          void onRespondToApproval(approval.requestId, "accept");
                        }}
                      >
                        Allow once
                      </Button>
                    </>
                  ) : (
                    <ComposerPendingApprovalActions
                      presentation="inline"
                      requestId={approval.requestId}
                      disabled={!canOperateThread}
                      isResponding={respondingRequestIds.includes(approval.requestId)}
                      canRespond={canRespond}
                      options={approval.options}
                      onRespondToApproval={onRespondToApproval}
                    />
                  )}
                </>
              ) : null}
            </>
          ) : (
            <span className="text-warning">
              Provider process is gone. Interrupt or restart the run to respond.
            </span>
          )}
          {approval.fullAccessOverride ? (
            <Popover>
              <PopoverTrigger openOnHover render={<InlineButton tone="muted" />}>
                {FULL_ACCESS_OVERRIDE_QUESTION}
              </PopoverTrigger>
              <PopoverPopup
                aria-label={FULL_ACCESS_OVERRIDE_QUESTION}
                tooltipStyle
                side="top"
                className="max-w-[min(22rem,calc(100vw-2rem))] whitespace-normal"
              >
                {fullAccessOverrideExplanation(approval.fullAccessOverride)}
              </PopoverPopup>
            </Popover>
          ) : null}
        </div>
      </div>
    </WorkLogRow>
  );
});
