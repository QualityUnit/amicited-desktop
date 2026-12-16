/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles own these classes. */
import {
  createContext,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ChevronRight, Eye, Info, Plus, TriangleAlert } from "lucide-react";
import { normalizeDomain } from "@amicited/cloud-client/domainModel";
import { DOMAIN_PAGE_SIZE } from "@amicited/cloud-client/setup";
import type { AccountWorkspace, CloudWebsite } from "@amicited/cloud-client/rpc";
import type { EnvironmentId } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../components/ui/combobox";
import { SelectButton } from "../components/ui/select";
import { connectionAtomRuntime } from "../connection/runtime";
import { LIVE_REFRESH_MIN_INTERVAL_MS, useLiveRefresh } from "../hooks/useLiveRefresh";
import { useAtomCommand } from "../state/use-atom-command";
import { useWorkspaceSearch } from "./workspaceSearch";
import { DomainLogo, DomainName } from "./DomainLogo";

const listCloud = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.listCloud",
  label: "setup:cloud-websites",
});

type Workspace = typeof AccountWorkspace.Type;
type WebsiteResult =
  | { state: "loading" }
  | { state: "failed" }
  | {
      state: "loaded";
      /** One page per "Show more"; the server reads at most ten at a time. */
      websites: readonly CloudWebsite[];
      /** Every domain in the workspace, matched by the search or not. */
      total: number;
      nextOffset?: number | undefined;
      loadingMore?: boolean;
      /** The search these rows answer; paging continues only that search. */
      term: string;
    };

type LoadedWebsites = Extract<WebsiteResult, { state: "loaded" }>;

export function useWebsiteLists(
  environmentId: EnvironmentId | null,
  workspaceIds: readonly string[],
  { refreshPlanOnShow = false, query = "" }: { refreshPlanOnShow?: boolean; query?: string } = {},
) {
  const read = useAtomCommand(listCloud);
  const [lists, setLists] = useState<ReadonlyMap<string, WebsiteResult>>(() => new Map());
  const latestRequests = useRef(new Map<string, number>());
  const shownCounts = useRef(new Map<string, number>());
  const lastRefreshAt = useRef(0);
  const term = query.trim();
  const load = async (
    workspaceId: string,
    { refreshPlan = false, background = false }: { refreshPlan?: boolean; background?: boolean },
  ) => {
    if (!environmentId) return;
    const request = (latestRequests.current.get(workspaceId) ?? 0) + 1;
    latestRequests.current.set(workspaceId, request);
    const update = (result: WebsiteResult) => {
      if (latestRequests.current.get(workspaceId) !== request) return;
      setLists((previous) => {
        if (
          background &&
          result.state !== "loaded" &&
          previous.get(workspaceId)?.state === "loaded"
        ) {
          return previous;
        }
        return new Map(previous).set(workspaceId, result);
      });
    };
    update({ state: "loading" });
    const requestTerm = term;
    // A background refresh rereads the rows already shown, so "Show more" pages stay.
    const limit = background
      ? Math.max(DOMAIN_PAGE_SIZE, shownCounts.current.get(workspaceId) ?? 0)
      : DOMAIN_PAGE_SIZE;
    if (!background) shownCounts.current.delete(workspaceId);
    try {
      const result = await read({
        environmentId,
        input: {
          workspaceId,
          limit,
          ...(requestTerm ? { query: requestTerm } : {}),
          ...(refreshPlan ? { refreshPlan } : {}),
        },
      });
      if (result._tag === "Success")
        shownCounts.current.set(workspaceId, result.value.websites.length);
      update(
        result._tag === "Success"
          ? { state: "loaded", ...result.value, term: requestTerm }
          : { state: "failed" },
      );
    } catch {
      update({ state: "failed" });
    }
  };
  const searched = useRef(term);
  const loadMore = async (workspaceId: string) => {
    const current = lists.get(workspaceId);
    if (!environmentId || current?.state !== "loaded" || current.nextOffset === undefined) return;
    // Until the new search's first page lands, the shown rows belong to the previous term.
    if (current.loadingMore || current.term !== term) return;
    const request = latestRequests.current.get(workspaceId) ?? 0;
    const settle = (next: (loaded: LoadedWebsites) => LoadedWebsites) =>
      setLists((previous) => {
        const latest = previous.get(workspaceId);
        if (latestRequests.current.get(workspaceId) !== request || latest?.state !== "loaded")
          return previous;
        return new Map(previous).set(workspaceId, next(latest));
      });
    settle((loaded) => ({ ...loaded, loadingMore: true }));
    const result = await read({
      environmentId,
      input: { workspaceId, offset: current.nextOffset, ...(term ? { query: term } : {}) },
    }).catch(() => undefined);
    settle((loaded) => {
      if (result?._tag !== "Success") return { ...loaded, loadingMore: false };
      const websites = [...loaded.websites, ...result.value.websites];
      shownCounts.current.set(workspaceId, websites.length);
      const { total, nextOffset } = result.value;
      return { ...loaded, websites, total, nextOffset, loadingMore: false };
    });
  };
  const refreshVisible = (onShow = false) => {
    const now = Date.now();
    // Count the immediate read on show toward the live refresh floor.
    if (!onShow && now - lastRefreshAt.current < LIVE_REFRESH_MIN_INTERVAL_MS) return;
    lastRefreshAt.current = now;
    const refreshPlan = onShow && refreshPlanOnShow;
    for (const id of workspaceIds) void load(id, { refreshPlan, background: true });
  };
  const loadVisible = useEffectEvent(() => refreshVisible(true));
  const searchVisible = useEffectEvent(() => {
    for (const id of workspaceIds) void load(id, { background: true });
  });
  const visibleIds = JSON.stringify(workspaceIds);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load the visible workspace catalogs independently from the environment.
  useEffect(() => {
    if (environmentId && visibleIds !== "[]") loadVisible();
  }, [environmentId, visibleIds]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Debounced server search for the typed term.
  useEffect(() => {
    if (searched.current === term) return;
    const timer = setTimeout(() => {
      searched.current = term;
      shownCounts.current.clear();
      searchVisible();
    }, 250);
    return () => clearTimeout(timer);
  }, [term]);
  useLiveRefresh(refreshVisible, { enabled: environmentId !== null && workspaceIds.length > 0 });

  const retry = (workspaceId: string, refreshPlan = false) => load(workspaceId, { refreshPlan });
  return { lists, retry, loadMore };
}

function ShowMoreButton({
  onClick,
  loading,
  children,
}: {
  onClick(): void;
  loading: boolean | undefined;
  children: ReactNode;
}) {
  return (
    <Button type="button" variant="ghost" size="xs" disabled={loading} onClick={onClick}>
      {loading ? "Loading…" : children}
    </Button>
  );
}

export function WorkspacePicker({
  workspaces,
  onSelect,
  disabled,
}: {
  workspaces: readonly Workspace[];
  onSelect(workspaceId: string): void;
  disabled: boolean;
}) {
  const [search, setSearch] = useState("");
  const remote = useWorkspaceSearch(search);
  const current = workspaces[0];
  const shown = [
    // The current workspace may sort past the first page, so it leads the unsearched list.
    ...(current && !search.trim() ? [current] : []),
    ...remote.rows.filter((row) => search.trim() || row.id !== current?.id),
  ].map((row) => ({
    id: row.id,
    name: row.name,
    detail: workspaces.find((workspace) => workspace.id === row.id)?.plan ?? "Workspace",
  }));
  return (
    <section className="am-website-picker">
      <Input
        aria-label="Search workspaces"
        placeholder="Search workspaces"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {shown.length === 0 ? (
        <p className="am-muted">
          {remote.searching
            ? "Searching workspaces…"
            : remote.failed
              ? "Couldn't load your workspaces."
              : "No matching workspaces."}
        </p>
      ) : (
        <ul className="am-website-list">
          {shown.map((workspace) => (
            <li key={workspace.id}>
              <button
                type="button"
                className="am-website-row am-workspace-choice"
                disabled={disabled}
                onClick={() => onSelect(workspace.id)}
              >
                <span className="am-brand-avatar" aria-hidden="true">
                  {workspace.name[0]?.toUpperCase()}
                </span>
                <span className="am-website-label">
                  <strong>{workspace.name}</strong>
                  <small>{workspace.detail}</small>
                </span>
                <ChevronRight aria-hidden="true" size={16} />
              </button>
            </li>
          ))}
        </ul>
      )}
      {remote.hasMore && (
        <ShowMoreButton onClick={remote.loadMore} loading={remote.loadingMore}>
          Show more workspaces
        </ShowMoreButton>
      )}
    </section>
  );
}

/** A workspace dropdown that searches and pages the account's workspaces on the server. */
export function WorkspaceSelect({
  labelId,
  current,
  workspaces,
  disabled,
  onChange,
}: {
  labelId: string;
  current: { id: string; name: string };
  /** Saved workspaces, whose plans label their rows. */
  workspaces: readonly Workspace[];
  disabled: boolean;
  onChange(workspace: { id: string; name: string }): void;
}) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const remote = useWorkspaceSearch(query, { enabled: open });
  const rows = [
    // The selected workspace may sort past the first page, so it leads the unsearched list.
    ...(query.trim() ? [] : [current]),
    ...remote.rows.filter((row) => query.trim() || row.id !== current.id),
  ];
  const ids = rows.map((row) => row.id);
  return (
    <Combobox
      items={ids}
      filteredItems={ids}
      autoHighlight
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setQuery("");
      }}
      value={current.id}
      onValueChange={(id) => {
        const row = rows.find((candidate) => candidate.id === id);
        if (row && row.id !== current.id) onChange(row);
      }}
    >
      <ComboboxTrigger
        aria-labelledby={labelId}
        disabled={disabled}
        render={<SelectButton className="w-full" />}
      >
        {current.name}
      </ComboboxTrigger>
      <ComboboxPopup className="flex w-(--anchor-width) flex-col">
        <ComboboxSearchInput
          aria-label="Search workspaces"
          placeholder="Search workspaces"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <ComboboxEmpty>
          {remote.searching
            ? "Searching workspaces…"
            : remote.failed
              ? "Couldn't load your workspaces."
              : "No matching workspaces."}
        </ComboboxEmpty>
        <ComboboxList>
          {(id: string) => {
            const row = rows.find((candidate) => candidate.id === id);
            const plan = workspaces.find((workspace) => workspace.id === id)?.plan;
            return (
              <ComboboxItem key={id} value={id}>
                <span className="truncate">{row?.name}</span>
                {plan && <span className="text-xs text-muted-foreground">{plan}</span>}
              </ComboboxItem>
            );
          }}
        </ComboboxList>
        {remote.hasMore && (
          <div className="border-t px-1 py-1">
            <ShowMoreButton onClick={remote.loadMore} loading={remote.loadingMore}>
              Show more workspaces
            </ShowMoreButton>
          </div>
        )}
      </ComboboxPopup>
    </Combobox>
  );
}

export function WebsiteGroup({
  workspace,
  result,
  grouped,
  pickDisabled,
  onPick,
  onRetry,
  onLoadMore,
}: {
  workspace: Workspace;
  result: WebsiteResult | undefined;
  grouped: boolean;
  pickDisabled: boolean;
  onPick(website: CloudWebsite): void;
  onRetry(): void;
  onLoadMore(): void;
}) {
  const readOnly = workspace.canCreateDomains === false;
  const loading = !result || result.state === "loading";
  return (
    <section className="am-website-picker" aria-label={workspace.name}>
      {(grouped || readOnly || loading) && (
        <div className="am-website-group-header">
          {grouped && (
            <h2>
              <strong>{workspace.name}</strong> · {workspace.plan}
            </h2>
          )}
          {readOnly && (
            <span className="am-website-role">
              <Eye aria-hidden="true" size={12} />
              View only
            </span>
          )}
          {loading && <span role="status">Loading websites…</span>}
        </div>
      )}
      {loading && (
        <div className="am-website-list" aria-hidden="true">
          <div className="am-website-row am-website-placeholder">
            <span />
            <span />
            <span />
          </div>
          <div className="am-website-row am-website-placeholder">
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
      {result?.state === "failed" && (
        <div className="am-website-row am-website-error" role="alert">
          <TriangleAlert aria-hidden="true" size={18} />
          <span className="am-website-label">Couldn't load this workspace's websites</span>
          <Button type="button" variant="outline" onClick={onRetry}>
            Retry
          </Button>
        </div>
      )}
      {result?.state === "loaded" &&
        (result.websites.length ? (
          <ul className="am-website-list">
            {result.websites.map((website) => (
              <li className="am-website-row" key={`${workspace.id}:${website.hostname}`}>
                <DomainLogo
                  key={website.hostname}
                  hostname={website.hostname}
                  className="am-brand-logo"
                  fallback={
                    <span className="am-brand-avatar" aria-hidden="true">
                      {(website.brand ?? website.hostname)[0]?.toUpperCase()}
                    </span>
                  }
                />
                <span className="am-website-label">
                  {website.brand ? (
                    <>
                      <strong>{website.brand}</strong>
                      <small>{website.hostname}</small>
                    </>
                  ) : (
                    <strong>{website.hostname}</strong>
                  )}
                </span>
                <Button type="button" disabled={pickDisabled} onClick={() => onPick(website)}>
                  Pick
                </Button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="am-muted">
            {result.total ? "No matching websites." : "No websites in this workspace."}
          </p>
        ))}
      {result?.state === "loaded" && result.nextOffset !== undefined && (
        <ShowMoreButton onClick={onLoadMore} loading={result.loadingMore}>
          Show more websites
        </ShowMoreButton>
      )}
      {readOnly && result?.state === "loaded" && (
        <p className="am-muted">Ask a workspace owner or admin to add new websites.</p>
      )}
    </section>
  );
}

export function AddWebsiteButton({ onClick, disabled }: { onClick(): void; disabled: boolean }) {
  return (
    <button type="button" className="am-website-add" onClick={onClick} disabled={disabled}>
      <Plus aria-hidden="true" size={16} />
      Add a new website
    </button>
  );
}

export type WebsiteMatch = { website: CloudWebsite; workspaceName: string };
export const WebsiteMatchContext = createContext<{
  matches: readonly WebsiteMatch[];
  onPick(website: CloudWebsite): void;
  disabled: boolean;
} | null>(null);

export function AlreadyElsewhereNotice({
  website,
  workspaceId,
  children,
}: {
  website: string;
  /** The workspace the website is being added to; its own websites are not "elsewhere". */
  workspaceId: string | undefined;
  children: ReactNode;
}) {
  const context = useContext(WebsiteMatchContext);
  const [dismissed, setDismissed] = useState<string>();
  if (!context) return children;
  let hostname: string;
  try {
    hostname = normalizeDomain(website).hostname;
  } catch {
    return children;
  }
  const match = context.matches.find(
    (match) => match.website.hostname === hostname && match.website.workspaceId !== workspaceId,
  );
  if (!match || website === dismissed) return children;
  return (
    <div className="am-website-notice">
      <Info aria-hidden="true" size={18} />
      <div>
        <p role="status">
          <strong>
            <DomainName hostname={hostname} />
          </strong>{" "}
          is already in <strong>{match.workspaceName}</strong>.
        </p>
        <div className="am-website-notice-actions">
          <Button
            type="button"
            disabled={context.disabled}
            onClick={() => context.onPick(match.website)}
          >
            Use it
          </Button>
          <Button type="button" variant="link" onClick={() => setDismissed(website)}>
            or add it here too
          </Button>
        </div>
      </div>
    </div>
  );
}
