import { ChevronRightIcon, SquarePenIcon } from "lucide-react";
import type { ReactNode } from "react";
import { flushSync } from "react-dom";

import { ProjectFavicon } from "../components/ProjectFavicon";
import { CollapsibleSectionHeader } from "../components/ui/collapsible-section-header";
import { cn } from "../lib/utils";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";

/** One line under Search while other chats wait on the user, wherever their domain is listed. */
export function NeedsYouRow(props: { count: number; domain: string; onOpen: () => void }) {
  return (
    <div role="status" className="mt-1">
      <button
        type="button"
        onClick={props.onOpen}
        className="flex h-8 w-full cursor-pointer items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-sidebar-foreground outline-none hover:bg-sidebar-row-hover focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <span aria-hidden className="flex size-4 shrink-0 items-center justify-center">
          <span className="size-2 rounded-full bg-warning" />
        </span>
        <span className="flex min-w-0 flex-1 whitespace-pre">
          {props.count === 1 ? (
            <>
              <span className="truncate">{props.domain}</span>
              <span className="shrink-0"> needs you</span>
            </>
          ) : (
            `${props.count} chats need you`
          )}
        </span>
        <ChevronRightIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
      </button>
    </div>
  );
}

/** Holds the quiet domains past the recent few. It stays at the bottom edge until reached. */
export function MoreDomainsRow(props: { count: number; expanded: boolean; onToggle: () => void }) {
  return (
    <li className="sticky bottom-0 z-10 mx-0.5 mt-2 list-none rounded-md bg-sidebar">
      <CollapsibleSectionHeader
        data-sidebar-row="shelf:more-domains"
        expanded={props.expanded}
        onClick={(event) => {
          const row = event.currentTarget.closest("li");
          flushSync(props.onToggle);
          // Opened from the bottom edge, the domains would land out of sight below it.
          if (!props.expanded) row?.nextElementSibling?.scrollIntoView({ block: "center" });
        }}
        accessory={<span className="font-normal tabular-nums">{props.count}</span>}
      >
        More domains
      </CollapsibleSectionHeader>
    </li>
  );
}

/** Hangs each chat off a line that drops from its domain's icon. */
export function NestedChats({ children }: { children: ReactNode }) {
  return (
    <ul
      role="presentation"
      className={cn(
        "ms-[17px] flex flex-col [&_[data-sidebar-row]]:ps-2",
        // Rows clip their paint, so the line is drawn inside each row's own padding.
        "[&>li]:relative [&>li]:pb-px [&>li]:ps-5",
        "[&>li]:before:absolute [&>li]:before:start-0 [&>li]:before:top-0 [&>li]:before:h-4.5 [&>li]:before:w-4 [&>li]:before:rounded-es-md [&>li]:before:border-s [&>li]:before:border-b [&>li]:before:border-foreground/25",
        "[&>li:not(:last-child)]:before:rounded-none [&>li:not(:last-child)]:before:border-s-0 [&>li:not(:last-child)]:after:absolute [&>li:not(:last-child)]:after:inset-y-0 [&>li:not(:last-child)]:after:start-0 [&>li:not(:last-child)]:after:border-s [&>li:not(:last-child)]:after:border-foreground/25",
      )}
    >
      {children}
    </ul>
  );
}

export function DomainSearchResults(props: {
  domains: readonly SidebarProjectSnapshot[];
  activeIndex: number;
  resultId: (index: number) => string;
  icon: ((group: SidebarProjectSnapshot) => ReactNode) | undefined;
  hasChats: boolean;
  onHighlight: (index: number) => void;
  onSelect: (group: SidebarProjectSnapshot) => void;
  onContextMenu: (group: SidebarProjectSnapshot, position: { x: number; y: number }) => void;
}) {
  if (props.domains.length === 0) return null;
  const heading = "px-2 py-1.5 text-xs font-medium text-sidebar-muted-foreground";
  return (
    <>
      <li role="presentation" className={heading}>
        Domains
      </li>
      {props.domains.map((group, index) => (
        <li
          key={group.projectKey}
          id={props.resultId(index)}
          role="option"
          aria-selected={props.activeIndex === index}
          aria-label={`New chat in ${group.displayName}`}
          onMouseMove={() => props.onHighlight(index)}
          onClick={() => props.onSelect(group)}
          onContextMenu={(event) => {
            event.preventDefault();
            props.onContextMenu(group, { x: event.clientX, y: event.clientY });
          }}
          className={cn(
            "flex h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 text-sm font-medium text-sidebar-foreground",
            props.activeIndex === index && "bg-sidebar-row-active",
          )}
        >
          {props.icon?.(group) ?? <ProjectFavicon project={group} className="size-4 shrink-0" />}
          <span className="min-w-0 flex-1 truncate">{group.displayName}</span>
          <SquarePenIcon aria-hidden className="size-3.5 shrink-0 text-sidebar-muted-foreground" />
        </li>
      ))}
      {props.hasChats && (
        <li role="presentation" className={heading}>
          Chats
        </li>
      )}
    </>
  );
}
