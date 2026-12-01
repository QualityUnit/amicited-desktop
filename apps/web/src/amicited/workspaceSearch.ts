import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";

const searchWorkspaces = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.searchWorkspaces",
  label: "account:searchWorkspaces",
});
type Found = { readonly id: string; readonly name: string };
type Pages = {
  term: string;
  rows: readonly Found[];
  nextCursor?: string | undefined;
  failed?: boolean;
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
  const [loadingMore, setLoadingMore] = useState(false);
  const generation = useRef(0);
  const term = query.trim();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounced server search for the typed term.
  useEffect(() => {
    if (!environmentId || !enabled) return;
    const request = ++generation.current;
    const timer = setTimeout(
      () => {
        void read({ environmentId, input: { query: term } })
          .catch(() => undefined)
          .then((found) => {
            if (request !== generation.current) return;
            setLoadingMore(false);
            setPages(
              found?._tag === "Success"
                ? { term, rows: found.value.workspaces, nextCursor: found.value.nextCursor }
                : { term, rows: [], failed: true },
            );
          });
      },
      term ? 250 : 0,
    );
    return () => clearTimeout(timer);
  }, [environmentId, enabled, term]);
  const done = pages?.term === term;
  const loadMore = () => {
    const cursor = done ? pages.nextCursor : undefined;
    if (!environmentId || !cursor || loadingMore) return;
    const request = generation.current;
    setLoadingMore(true);
    void search({ environmentId, input: { query: term, cursor } })
      .catch(() => undefined)
      .then((found) => {
        if (request !== generation.current) return;
        setLoadingMore(false);
        if (found?._tag !== "Success") return;
        setPages((previous) =>
          previous?.term === term
            ? {
                term,
                rows: [
                  ...previous.rows,
                  ...found.value.workspaces.filter(
                    (w) => !previous.rows.some((r) => r.id === w.id),
                  ),
                ],
                nextCursor: found.value.nextCursor,
              }
            : previous,
        );
      });
  };
  return {
    rows: done ? pages.rows : [],
    searching: enabled && !done,
    failed: done && !!pages.failed,
    hasMore: done && !!pages.nextCursor,
    loadingMore,
    loadMore,
  };
}
