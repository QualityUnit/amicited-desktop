import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";

const searchWorkspaces = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.searchWorkspaces",
  label: "account:searchWorkspaces",
});
type Found = { readonly id: string; readonly name: string; readonly ownerEmail?: string };
type SearchScope = { readonly term: string };
type Pages = {
  scope: SearchScope;
  rows: readonly Found[];
  nextCursor?: string | undefined;
  loadedCursors?: ReadonlySet<string>;
  failed?: boolean;
  loadingMore?: boolean;
  loadMoreFailed?: boolean;
};

/**
 * Pages through every workspace in the account, ten at a time, since sign-in only keeps
 * the first page. An empty query lists the first page.
 */
export function useWorkspaceSearch(query: string, { enabled = true } = {}) {
  const environmentId = usePrimaryEnvironmentId();
  const search = useAtomCommand(searchWorkspaces, { reportFailure: false });
  const read = useEffectEvent(search);
  const [pages, setPages] = useState<Pages | null>(null);
  const term = query.trim();
  const [scope, setScope] = useState({ term, environmentId, enabled });
  if (scope.term !== term || scope.environmentId !== environmentId || scope.enabled !== enabled) {
    setScope({ term, environmentId, enabled });
  }
  const flight = useRef<{ scope: SearchScope; cursor: string; failed?: boolean } | null>(null);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounced server search for the typed term.
  useEffect(() => {
    if (!scope.environmentId || !scope.enabled) return;
    const environmentId = scope.environmentId;
    let active = true;
    const timer = setTimeout(
      () => {
        void read({ environmentId, input: { query: scope.term } })
          .catch(() => undefined)
          .then((found) => {
            if (!active) return;
            setPages(
              found?._tag === "Success"
                ? { scope, rows: found.value.workspaces, nextCursor: found.value.nextCursor }
                : { scope, rows: [], failed: true },
            );
          });
      },
      scope.term ? 250 : 0,
    );
    return () => {
      active = false;
      clearTimeout(timer);
      if (flight.current?.scope === scope) flight.current = null;
    };
  }, [scope]);
  const current = enabled && pages?.scope === scope ? pages : null;
  const loadMore = (automatic: boolean) => {
    const cursor = current?.nextCursor;
    if (
      !environmentId ||
      !current ||
      !cursor ||
      current.loadingMore ||
      (automatic && current.loadMoreFailed)
    )
      return;
    const pending = flight.current;
    if (
      pending?.scope === scope &&
      (pending.failed === undefined ||
        (pending.cursor === cursor && (!pending.failed || automatic || !current.loadMoreFailed)))
    )
      return;
    const request: NonNullable<typeof flight.current> = { scope, cursor };
    flight.current = request;
    setPages((previous) =>
      previous?.scope === scope ? { ...previous, loadingMore: true } : previous,
    );
    void search({ environmentId, input: { query: term, cursor } })
      .catch(() => undefined)
      .then((found) => {
        if (flight.current !== request) return;
        request.failed = found?._tag !== "Success";
        setPages((previous) => {
          if (previous?.scope !== scope) return previous;
          if (found?._tag !== "Success")
            return { ...previous, loadingMore: false, loadMoreFailed: true };
          const ids = new Set(previous.rows.map(({ id }) => id));
          const additions = found.value.workspaces.filter(({ id }) => {
            if (ids.has(id)) return false;
            ids.add(id);
            return true;
          });
          const loadedCursors = new Set(previous.loadedCursors).add(cursor);
          const nextCursor = found.value.nextCursor;
          return {
            scope,
            rows: [...previous.rows, ...additions],
            loadedCursors,
            nextCursor:
              additions.length && nextCursor && !loadedCursors.has(nextCursor)
                ? nextCursor
                : undefined,
          };
        });
      });
  };
  return {
    rows: current?.rows ?? [],
    searching: enabled && !current,
    failed: !!current?.failed,
    hasMore: !!current?.nextCursor,
    loadingMore: !!current?.loadingMore,
    loadMoreFailed: !!current?.loadMoreFailed,
    canAutoLoadMore: !!current?.nextCursor && !current.loadingMore && !current.loadMoreFailed,
    loadMore: () => loadMore(false),
    autoLoadMore: () => loadMore(true),
  };
}
