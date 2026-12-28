import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ChevronDownIcon, PinIcon, SquarePenIcon } from "lucide-react";
import { memo, type ReactNode } from "react";

import { cn } from "~/lib/utils";
import type { SidebarProjectSnapshot } from "../../sidebarProjectGrouping";
import { useUiStateStore } from "../../uiStateStore";
import { resolveSidebarFolderDot, resolveThreadLastVisitedAt } from "../Sidebar.logic";
import { ProjectFavicon } from "../ProjectFavicon";
import { Button } from "../ui/button";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../ui/tooltip";

const FOLDER_DOT_CLASS_NAME = {
  attention: "bg-warning",
  failed: "bg-error",
  unread: "bg-success",
  working: "bg-info",
} as const;

const FOLDER_DOT_LABEL = {
  attention: ", needs you",
  failed: ", failed",
  unread: ", done",
  working: ", working",
} as const;

const HOVER_REVEAL_CLASS_NAME =
  "opacity-0 focus-within:opacity-100 group-hover/project-folder:opacity-100 group-focus-within/project-folder:opacity-100 pointer-coarse:opacity-100";

/** The folder's sidebar tree row; its thread rows name it as their parent. */
export function sidebarFolderRowId(projectKey: string) {
  return `folder:${projectKey}`;
}

/**
 * A project folder in the boring sidebar. It reads like a shelf header: a trailing
 * count and chevron, with the count only while closed and a status dot whenever hidden
 * threads need you.
 */
export const SidebarProjectFolderHeader = memo(function SidebarProjectFolderHeader(props: {
  group: SidebarProjectSnapshot;
  status?: ReactNode;
  /** Replaces the project favicon. */
  icon?: ReactNode;
  actions?: ReactNode;
  newThreadLabel?: string;
  /** Leaves the chevron uncovered on hover so collapsing stays one click away. */
  keepChevron?: boolean;
  /** Shows the new-thread button at rest instead of only on hover. */
  pinNewThread?: boolean;
  /** Threads waiting on a cloud approval, which their own state does not show. */
  approvalThreadIds?: ReadonlySet<string>;
  /** An empty folder's name starts a thread instead of opening an empty list. */
  startsThread?: boolean;
  /** Sets the name above its nested threads. */
  emphasizeName?: boolean;
  collapsed: boolean;
  hiddenThreads: readonly EnvironmentThreadShell[];
  onToggle: (group: SidebarProjectSnapshot) => void;
  onNewThread: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (group: SidebarProjectSnapshot, position: { x: number; y: number }) => void;
}) {
  const { group, collapsed, hiddenThreads } = props;
  const rowId = sidebarFolderRowId(group.projectKey);
  const localLastVisitedAtById = useUiStateStore((state) => state.threadLastVisitedAtById);
  const dot =
    hiddenThreads.length > 0
      ? resolveSidebarFolderDot(
          hiddenThreads.map((thread) => ({
            ...thread,
            lastVisitedAt: resolveThreadLastVisitedAt(
              thread.lastVisitedAt,
              localLastVisitedAtById[
                scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id))
              ],
            ),
          })),
          props.approvalThreadIds,
        )
      : null;
  return (
    <li
      data-testid="sidebar-project-folder"
      className={cn(
        "group/project-folder relative mt-2 list-none first:mt-0",
        props.status && "flex items-center gap-1",
      )}
    >
      <button
        type="button"
        data-sidebar-row={rowId}
        aria-expanded={props.startsThread ? undefined : !collapsed}
        onClick={() => (props.startsThread ? props.onNewThread(group) : props.onToggle(group))}
        onContextMenu={(event) => {
          event.preventDefault();
          props.onContextMenu(group, { x: event.clientX, y: event.clientY });
        }}
        className={cn(
          props.status && "min-w-0 flex-1",
          "flex h-8 w-full cursor-pointer items-center gap-2.5 rounded-(--control-radius) px-(--sidebar-row-content-inset) text-left outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring",
        )}
      >
        {props.icon ?? <ProjectFavicon project={group} className="size-4 shrink-0" />}
        <span
          className={cn(
            "min-w-0 flex-1 truncate text-sm text-sidebar-foreground/90",
            props.emphasizeName ? "font-semibold" : "font-medium",
          )}
        >
          {group.displayName}
        </span>
        {props.status && (
          <span className="shrink-0 group-hover/project-folder:invisible group-focus-within/project-folder:invisible pointer-coarse:invisible">
            {props.status}
          </span>
        )}
        {group.pinned ? (
          <PinIcon
            aria-label="Pinned"
            role="img"
            className="size-3 shrink-0 text-sidebar-muted-foreground/70"
          />
        ) : null}
        {dot ? (
          <span className={cn("size-1.5 shrink-0 rounded-full", FOLDER_DOT_CLASS_NAME[dot])}>
            <span className="sr-only">{FOLDER_DOT_LABEL[dot]}</span>
          </span>
        ) : null}
        {collapsed && hiddenThreads.length > 0 ? (
          <span className="shrink-0 text-xs tabular-nums text-sidebar-muted-foreground group-hover/project-folder:invisible pointer-coarse:invisible">
            {hiddenThreads.length}
          </span>
        ) : null}
        {/* Holds the pinned new-thread button's place so the name and status stop short of it. */}
        {props.pinNewThread && <span aria-hidden className="w-6 shrink-0 sm:w-5" />}
        <ChevronDownIcon
          aria-hidden
          className={cn(
            "size-3 shrink-0 text-sidebar-muted-foreground transition-transform",
            collapsed && "-rotate-90",
            props.startsThread && "invisible",
          )}
        />
      </button>
      <span
        className={cn(
          "absolute inset-y-0 flex items-center gap-1 rounded-(--control-radius)",
          props.pinNewThread
            ? "group-hover/project-folder:bg-sidebar-row-hover group-focus-within/project-folder:bg-sidebar-row-hover pointer-coarse:bg-sidebar-row-hover"
            : cn("bg-sidebar-row-hover", HOVER_REVEAL_CLASS_NAME),
          props.keepChevron ? "right-7" : "right-1",
        )}
      >
        {props.pinNewThread ? (
          <span className={cn("flex items-center", HOVER_REVEAL_CLASS_NAME)}>{props.actions}</span>
        ) : (
          props.actions
        )}
        <Tooltip>
          <TooltipTrigger
            render={
              <Button
                data-sidebar-action-for={rowId}
                size="icon-xs"
                variant="ghost-muted"
                aria-label={`${props.newThreadLabel ?? "New thread"} in ${group.displayName}`}
                onClick={() => props.onNewThread(group)}
              />
            }
          >
            <SquarePenIcon aria-hidden />
          </TooltipTrigger>
          <TooltipPopup>
            {props.newThreadLabel ?? "New thread"} in {group.displayName}
          </TooltipPopup>
        </Tooltip>
      </span>
    </li>
  );
});
