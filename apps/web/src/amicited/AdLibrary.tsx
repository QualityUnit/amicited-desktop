import type {
  AdLibraryCreative,
  AdLibraryResponse,
  AdLibrarySearch,
} from "@amicited/cloud-client/adLibrary";
import { Link } from "@tanstack/react-router";
import { ExternalLink, LibraryBig, Search } from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent } from "react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";

import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "~/connection/runtime";
import { Badge } from "~/components/ui/badge";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { SidebarMenuButton } from "~/components/ui/sidebar";
import { Spinner } from "~/components/ui/spinner";
import { randomUUID } from "~/lib/utils";
import { useAtomCommand } from "~/state/use-atom-command";
import { useAmicitedAccount } from "./amicitedAccount";

const startCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.adLibrary.start",
  label: "adLibrary:start",
});
const pollCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.adLibrary.poll",
  label: "adLibrary:poll",
});

const platforms = [
  ["all", "All platforms"],
  ["meta", "Meta"],
  ["google", "Google"],
  ["linkedin", "LinkedIn"],
  ["tiktok", "TikTok"],
  ["snapchat", "Snapchat"],
  ["apple", "Apple"],
  ["microsoft", "Microsoft"],
  ["pinterest", "Pinterest"],
  ["x", "X"],
  ["amazon", "Amazon"],
  ["booking", "Booking.com"],
  ["aliexpress", "AliExpress"],
  ["reddit", "Reddit"],
  ["temu", "Temu"],
  ["zalando", "Zalando"],
] as const;

const sourceStatus = {
  live: { label: "Live source", variant: "success" },
  external: { label: "Search on platform", variant: "secondary" },
  unavailable: { label: "Search failed", variant: "warning" },
} as const;

export function useAdLibraryWorkspace() {
  const { account, current, environmentId } = useAmicitedAccount();
  return account?.state === "signed_in" &&
    !account.signingIn &&
    current &&
    !current.sessionEnded &&
    environmentId
    ? { current, environmentId }
    : null;
}

export function AdLibrarySidebarRow({ active, onOpen }: { active: boolean; onOpen: () => void }) {
  const workspace = useAdLibraryWorkspace();
  if (!workspace) return null;
  return (
    <div className="px-2 pb-1">
      <SidebarMenuButton
        isActive={active}
        render={<a href="/ad-library" />}
        onClick={(event) => {
          event.preventDefault();
          onOpen();
        }}
      >
        <LibraryBig />
        <span className="flex-1">Ad Library</span>
      </SidebarMenuButton>
    </div>
  );
}

function commandError(cause: Cause.Cause<unknown>, fallback: string) {
  const error = Option.getOrNull(Cause.findErrorOption(cause));
  return error instanceof Error ? error.message : fallback;
}

interface SearchLink {
  linkedSearchId?: string | undefined;
  clearLink?: () => void;
}

export function AdLibraryPage({ linkedSearchId, clearLink }: SearchLink) {
  const workspace = useAdLibraryWorkspace();
  const start = useAtomCommand(startCommand, { reportFailure: false });
  const poll = useAtomCommand(pollCommand, { reportFailure: false });
  if (!workspace) return null;
  const { current, environmentId } = workspace;
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-7">
      <h1 className="text-xl font-semibold">Ad Library</h1>
      <AdLibrarySearchPanel
        key={`${environmentId}:${current.id}:${current.email}`}
        workspaceId={current.id}
        linkedSearchId={linkedSearchId}
        {...(clearLink ? { clearLink } : {})}
        startSearch={async (input) => {
          const result = await start({ environmentId, input });
          if (result._tag === "Success") return result.value;
          throw new Error(commandError(result.cause, "Could not start the search."));
        }}
        pollSearch={async (searchId) => {
          const result = await poll({
            environmentId,
            input: { workspaceId: current.id, searchId },
          });
          if (result._tag === "Success") return result.value;
          throw new Error(commandError(result.cause, "Could not refresh the search."));
        }}
      />
    </main>
  );
}

interface SearchState {
  readonly input?: AdLibrarySearch;
  readonly linkedId?: string;
  readonly result?: AdLibraryResponse;
  readonly error?: string;
}

export function AdLibrarySearchPanel({
  workspaceId,
  startSearch,
  pollSearch,
  linkedSearchId,
  clearLink,
}: SearchLink & {
  workspaceId: string;
  startSearch: (input: AdLibrarySearch) => Promise<AdLibraryResponse>;
  pollSearch: (searchId: string) => Promise<AdLibraryResponse>;
}) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<string>("all");
  const [search, setSearch] = useState<SearchState>();
  const [selectedId, setSelectedId] = useState("");
  const [lastLinkedSearchId, setLastLinkedSearchId] = useState(linkedSearchId);
  if (lastLinkedSearchId !== linkedSearchId) {
    setLastLinkedSearchId(linkedSearchId);
    if (linkedSearchId) setSearch(undefined);
    setSelectedId("");
  }
  const currentSearch = search?.linkedId === linkedSearchId ? search : undefined;
  const result = currentSearch?.result;
  const searchId = linkedSearchId ?? result?.search_id;
  const phase = result?.state;
  const error = currentSearch?.error;
  const openingLink = Boolean(linkedSearchId && !result && !error);
  const submitting = Boolean(currentSearch?.input && !result && !error);
  const readSearch = useEffectEvent(pollSearch);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the cloud polling timer alive only while this search is mounted.
  useEffect(() => {
    if (!searchId || phase === "complete" || error) return;
    let active = true;
    const update = (patch: Partial<SearchState>) => {
      if (!active) return;
      setSearch((current) => {
        if (linkedSearchId && !current?.input)
          return { ...current, linkedId: linkedSearchId, ...patch };
        return current?.result?.search_id === searchId ? { ...current, ...patch } : current;
      });
    };
    const read = async () => {
      try {
        const response = await readSearch(searchId);
        if (response.search_id !== searchId) {
          update({ error: "Could not load Ad Library results." });
          return;
        }
        update({ result: response });
      } catch (cause) {
        update({ error: message(cause) });
      }
    };
    const timeout = openingLink ? undefined : setTimeout(read, phase === "queued" ? 3500 : 2000);
    if (openingLink) void read();
    return () => {
      active = false;
      clearTimeout(timeout);
    };
  }, [searchId, linkedSearchId, openingLink, result, phase, error]);

  async function submit(input: AdLibrarySearch) {
    setSelectedId("");
    setSearch({ input });
    if (linkedSearchId) clearLink?.();
    try {
      const result = await startSearch(input);
      setSearch((current) =>
        current?.input?.requestId === input.requestId ? { input, result } : current,
      );
    } catch (cause) {
      setSearch((current) =>
        current?.input?.requestId === input.requestId ? { input, error: message(cause) } : current,
      );
    }
  }

  function retrySearch(previous: SearchState) {
    const { error: _error, ...request } = previous;
    if (previous.linkedId || previous.result) setSearch(request);
    else if (previous.input) void submit(previous.input);
  }

  function searchAds(event: FormEvent) {
    event.preventDefault();
    const term = query.trim();
    if (submitting || term.length < 2) return;
    const filter = platform === "all" ? undefined : platform;
    if (
      currentSearch?.input?.query === term &&
      currentSearch.input.platform === filter &&
      phase !== "complete"
    ) {
      if (currentSearch.error) retrySearch(currentSearch);
      return;
    }
    void submit({
      workspaceId,
      query: term,
      ...(filter ? { platform: filter } : {}),
      requestId: randomUUID(),
    });
  }

  const selected = result?.ads.find((ad) => adKey(ad) === selectedId) ?? result?.ads[0];
  const waiting = phase === "queued" || phase === "running";
  const sources = result?.sources ?? [];
  const submittedPlatform = currentSearch?.input?.platform;
  const selectedSource = sources.find((source) => source.platform === submittedPlatform);
  const orderedSources = selectedSource
    ? [selectedSource, ...sources.filter((source) => source !== selectedSource)]
    : sources;
  const searchedSources = submittedPlatform
    ? sources.filter((source) => source === selectedSource)
    : sources;
  const searchedSuccessfully = searchedSources.some(
    (source) => source.status === "live" && !source.pending,
  );

  return (
    <>
      <form className="flex flex-col gap-3 sm:flex-row sm:items-end" onSubmit={searchAds}>
        <label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm font-medium">
          Advertiser or website
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            maxLength={200}
            required
            placeholder="Company name or example.com"
          />
        </label>
        <div className="flex flex-col gap-1.5 text-sm font-medium">
          <label htmlFor="ad-library-platform">Platform</label>
          <Select
            items={platforms.map(([value, label]) => ({ value, label }))}
            value={platform}
            onValueChange={(value) => value && setPlatform(value)}
          >
            <SelectTrigger id="ad-library-platform" className="min-w-36">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {platforms.map(([value, label]) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <Button type="submit" disabled={submitting || query.trim().length < 2}>
          <Search /> Search ads
        </Button>
      </form>

      {(!result || waiting) && (
        <p className="text-sm text-muted-foreground">
          Turn on personal workers and Public ad discovery in{" "}
          <Link
            to="/settings/general"
            hash="background-workers"
            className="text-foreground underline underline-offset-3"
          >
            Background workers
          </Link>{" "}
          to run a search on this device.
        </p>
      )}

      {error && currentSearch ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-3 rounded-lg border p-3 text-sm"
        >
          <span>{error}</span>
          <Button
            size="compact"
            variant="outline"
            type="button"
            onClick={() => retrySearch(currentSearch)}
          >
            Try again
          </Button>
        </div>
      ) : (
        (openingLink || submitting || waiting) && (
          <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
            <Spinner size="xs" aria-hidden />
            {openingLink
              ? "Loading search results…"
              : submitting
                ? "Starting search…"
                : phase === "queued"
                  ? "Waiting for a personal worker…"
                  : "Searching public ad libraries…"}
          </p>
        )
      )}

      {result && (
        <section className="space-y-4" aria-labelledby="ad-library-results">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="ad-library-results" className="text-base font-semibold">
              Results for {result.query}
            </h2>
            {(result.ads.length > 0 || (!waiting && searchedSuccessfully)) && (
              <span className="text-sm text-muted-foreground">
                {result.ads.length} {result.ads.length === 1 ? "ad" : "ads"}
              </span>
            )}
          </div>
          {selected ? (
            <div className="grid items-start gap-4 md:grid-cols-[minmax(16rem,1fr)_2fr]">
              <ul
                aria-label="Public ads"
                className="flex max-h-128 flex-col gap-1 overflow-y-auto rounded-lg border p-2"
              >
                {result.ads.map((ad) => (
                  <li key={adKey(ad)}>
                    <button
                      type="button"
                      aria-pressed={adKey(ad) === adKey(selected)}
                      onClick={() => setSelectedId(adKey(ad))}
                      className="flex w-full flex-col gap-1 rounded-md p-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                    >
                      <span className="line-clamp-2 font-medium">{ad.title}</span>
                      <span className="text-xs text-muted-foreground">
                        {ad.advertiser} · {platformLabel(ad.platform)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
              <CreativeDetails ad={selected} />
            </div>
          ) : !waiting ? (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">
              {searchedSuccessfully
                ? "Sources that completed the search found no matching ads. Try another advertiser or domain."
                : selectedSource?.note ||
                  (sources.length > 0
                    ? "The desktop could not verify results. Open a public library to search there directly."
                    : "The desktop could not verify results.")}
            </p>
          ) : null}
          {orderedSources.length > 0 && (
            <details
              className="rounded-lg border p-4"
              open={result.ads.length === 0 && !waiting ? true : undefined}
            >
              <summary className="cursor-pointer text-sm font-medium">Public sources</summary>
              <ul className="mt-3 divide-y">
                {orderedSources.map((source) => (
                  <li key={source.platform} className="space-y-1 py-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <PublicLink url={source.url}>{source.name}</PublicLink>
                      <Badge
                        size="sm"
                        variant={source.pending ? "secondary" : sourceStatus[source.status].variant}
                      >
                        {source.pending ? "Searching…" : sourceStatus[source.status].label}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">{source.note}</p>
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}
    </>
  );
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not load Ad Library results.";
}

const adKey = (ad: AdLibraryCreative) => `${ad.platform}:${ad.ad_id}`;
const platformLabel = (slug: string) => platforms.find(([value]) => value === slug)?.[1] ?? slug;

function safeHttps(raw: string | null) {
  const url = raw ? URL.parse(raw) : null;
  return url && url.protocol === "https:" && !url.username && !url.password && !url.port
    ? url
    : null;
}

function PublicLink({ url, children }: { url: string; children: string }) {
  const link = safeHttps(url);
  return link ? (
    <a
      className="inline-flex items-center gap-1 underline underline-offset-3"
      href={link.href}
      target="_blank"
      rel="noopener noreferrer"
    >
      {children} <ExternalLink size={13} aria-hidden />
    </a>
  ) : (
    <span>{children}</span>
  );
}

function CreativeDetails({ ad }: { ad: AdLibraryCreative }) {
  const image = safeHttps(ad.image_url);
  const allowImage =
    image &&
    ((ad.platform === "apple" &&
      image.hostname.endsWith(".mzstatic.com") &&
      image.pathname.startsWith("/image/thumb/")) ||
      (ad.platform === "snapchat" &&
        image.hostname === "cf-st.sc-cdn.net" &&
        /^\/d\/[A-Za-z0-9._~-]+$/.test(image.pathname)));
  return (
    <article aria-label="Creative details" className="space-y-4 rounded-lg border p-4 text-sm">
      <div>
        <p className="text-xs text-muted-foreground">{platformLabel(ad.platform)}</p>
        <h3 className="font-semibold">{ad.title}</h3>
        <p className="text-muted-foreground">{ad.advertiser}</p>
      </div>
      {allowImage && (
        <img
          className="max-h-72 w-full rounded-md object-contain"
          src={image.href}
          alt=""
          referrerPolicy="no-referrer"
        />
      )}
      {ad.text && <p className="whitespace-pre-wrap">{ad.text}</p>}
      <dl className="grid gap-2 text-xs sm:grid-cols-2">
        {[
          ["Creative ID", ad.ad_id],
          ["Format", ad.format],
          ["Website", ad.domain],
          ["Country", ad.country],
          ["First seen", ad.first_seen],
          ["Last seen", ad.last_seen],
        ].map(
          ([label, value]) =>
            value && (
              <div key={label} className="break-all">
                <dt className="text-muted-foreground">{label}</dt>
                <dd>{value}</dd>
              </div>
            ),
        )}
      </dl>
      <PublicLink url={ad.source_url}>Open original creative</PublicLink>
    </article>
  );
}
