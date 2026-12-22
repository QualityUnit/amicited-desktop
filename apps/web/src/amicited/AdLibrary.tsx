import { AD_COUNTRY_CODES, isAdCountry, supportsAdCountry } from "@amicited/cloud-client/adCountry";
import {
  type AdLibraryCreative,
  type AdLibraryResponse,
  type AdLibrarySearch,
  publicAdCreativeImage,
} from "@amicited/cloud-client/adLibrary";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ExternalLink, LibraryBig, Search } from "lucide-react";
import { useEffect, useEffectEvent, useState, type FormEvent, type ReactNode } from "react";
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
import { useWebsiteLists } from "./SetupWebsitePicker";
import { useAmicitedAccount } from "./amicitedAccount";
import {
  AdLibraryFilters,
  emptyAdFilters,
  filterAds,
  invalidAdDates,
  type AdFilters,
} from "./AdLibraryFilters";

const startCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.adLibrary.start",
  label: "adLibrary:start",
});
const pollCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.adLibrary.poll",
  label: "adLibrary:poll",
});

const regions = new Intl.DisplayNames("en", { type: "region" });
const providerDefaults = { value: "", label: "Provider defaults" };
const searchCountries = AD_COUNTRY_CODES.map((value) => ({
  value,
  label: regions.of(value) ?? value,
})).sort((left, right) => left.label.localeCompare(right.label, "en"));
const supportsSearchCountry = (platform: string, country: string) =>
  !country || (platform === "all" ? isAdCountry(country) : supportsAdCountry(platform, country));

const AD_PAGE_SIZE = 20;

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
  external: { label: "Manual search", variant: "secondary" },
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

export function AdLibraryPage() {
  const { search, domainId } = useSearch({ from: "/_chat/ad-library", shouldThrow: false }) ?? {};
  const navigate = useNavigate();
  const workspace = useAdLibraryWorkspace();
  if (!workspace) return null;
  const { current, environmentId } = workspace;
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-6 sm:px-7">
      <h1 className="text-xl font-semibold">Ad Library</h1>
      <WebsiteLibrary
        key={`${environmentId}:${current.id}:${current.email}:${domainId ?? ""}`}
        {...workspace}
        linkedSearchId={search}
        selectedDomainId={domainId}
        selectDomain={(value) =>
          void navigate({
            to: "/ad-library",
            search: value ? { domainId: value } : {},
            replace: true,
          })
        }
      />
    </main>
  );
}

function WebsiteLibrary({
  current,
  environmentId,
  linkedSearchId,
  selectedDomainId,
  selectDomain,
}: Pick<SearchLink, "linkedSearchId"> &
  NonNullable<ReturnType<typeof useAdLibraryWorkspace>> & {
    selectedDomainId: string | undefined;
    selectDomain: (domainId?: string) => void;
  }) {
  const [picked, setPicked] = useState<string>();
  const { lists, retry, loadMore } = useWebsiteLists(environmentId, [current.id], {
    preferredDomainId: selectedDomainId,
  });
  const start = useAtomCommand(startCommand, { reportFailure: false });
  const poll = useAtomCommand(pollCommand, { reportFailure: false });
  const catalog = lists.get(current.id);
  const missingDomain =
    selectedDomainId &&
    catalog?.state === "loaded" &&
    !catalog.websites.some(
      (site) => site.workspaceId === current.id && site.domainId === selectedDomainId,
    );
  if (!catalog || catalog.state === "loading") return <p role="status">Loading websites…</p>;
  if (catalog.state === "failed")
    return (
      <div role="alert">
        Could not load websites.{" "}
        <Button variant="outline" size="sm" onClick={() => void retry(current.id)}>
          Retry
        </Button>
      </div>
    );
  if (missingDomain) {
    return (
      <div role="alert">
        This website is unavailable in this workspace.{" "}
        <Button variant="outline" size="sm" onClick={() => selectDomain()}>
          Choose another website
        </Button>
      </div>
    );
  }
  const websites = catalog.websites.flatMap((site) =>
    site.workspaceId === current.id && site.domainId
      ? [{ value: site.domainId, label: site.hostname }]
      : [],
  );
  const domainId =
    websites.find((site) => site.value === picked)?.value ??
    selectedDomainId ??
    websites.find((site) => site.label === current.websites[0])?.value ??
    websites[0]?.value;
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        {domainId ? (
          <>
            <label htmlFor="ad-library-website" className="text-sm font-medium">
              Website
            </label>
            <Select
              items={websites}
              value={domainId}
              onValueChange={(value) => {
                if (value && value !== domainId) {
                  if (selectedDomainId || linkedSearchId) selectDomain(value);
                  else setPicked(value);
                }
              }}
            >
              <SelectTrigger id="ad-library-website" className="min-w-36">
                <SelectValue />
              </SelectTrigger>
              <SelectPopup>
                {websites.map((site) => (
                  <SelectItem key={site.value} value={site.value}>
                    {site.label}
                  </SelectItem>
                ))}
              </SelectPopup>
            </Select>
          </>
        ) : (
          <p role="status">Add a website to this workspace to search ads.</p>
        )}
        {catalog.nextOffset !== undefined && (
          <Button
            variant="outline"
            size="sm"
            disabled={catalog.loadingMore}
            onClick={() => void loadMore(current.id)}
          >
            {catalog.loadMoreFailed
              ? "Retry loading websites"
              : catalog.loadingMore
                ? "Loading…"
                : "Show more websites"}
          </Button>
        )}
      </div>
      {domainId && (
        <AdLibrarySearchPanel
          key={domainId}
          domainId={domainId}
          workspaceId={current.id}
          linkedSearchId={linkedSearchId}
          clearLink={() => selectDomain(domainId)}
          startSearch={async (input) => {
            const result = await start({ environmentId, input });
            if (result._tag === "Success") return result.value;
            throw new Error(commandError(result.cause, "Could not start the search."));
          }}
          pollSearch={async (searchId) => {
            const result = await poll({
              environmentId,
              input: { workspaceId: current.id, domainId, searchId },
            });
            if (result._tag === "Success") return result.value;
            throw new Error(commandError(result.cause, "Could not refresh the search."));
          }}
        />
      )}
    </>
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
  domainId,
  startSearch,
  pollSearch,
  linkedSearchId,
  clearLink,
}: SearchLink & {
  workspaceId: string;
  domainId: string;
  startSearch: (input: AdLibrarySearch) => Promise<AdLibraryResponse>;
  pollSearch: (searchId: string) => Promise<AdLibraryResponse>;
}) {
  const [query, setQuery] = useState("");
  const [platform, setPlatform] = useState<string>("all");
  const [countryInput, setCountry] = useState<string>();
  const [search, setSearch] = useState<SearchState>();
  const [lastLinkedSearchId, setLastLinkedSearchId] = useState(linkedSearchId);
  if (lastLinkedSearchId !== linkedSearchId) {
    setLastLinkedSearchId(linkedSearchId);
    if (linkedSearchId) {
      setSearch(undefined);
      setCountry(undefined);
    }
  }
  const currentSearch = search?.linkedId === linkedSearchId ? search : undefined;
  const result = currentSearch?.result;
  const country = countryInput ?? result?.country ?? "";
  const requestedCountry = currentSearch?.input?.country;
  const validCountry = supportsSearchCountry(platform, country);
  const countryOptions = [
    providerDefaults,
    ...searchCountries.filter(({ value }) => supportsSearchCountry(platform, value)),
  ];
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
        if (
          response.search_id !== searchId ||
          (requestedCountry !== undefined && response.country !== requestedCountry)
        ) {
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
  }, [searchId, linkedSearchId, openingLink, result, phase, error, requestedCountry]);

  async function submit(input: AdLibrarySearch) {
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
    if (submitting || term.length < 2 || !validCountry) return;
    const filter = platform === "all" ? undefined : platform;
    if (
      currentSearch?.input?.query === term &&
      currentSearch.input.platform === filter &&
      currentSearch.input.country === (country || undefined) &&
      phase !== "complete"
    ) {
      if (currentSearch.error) retrySearch(currentSearch);
      return;
    }
    setCountry(country);
    void submit({
      workspaceId,
      domainId,
      query: term,
      ...(filter ? { platform: filter } : {}),
      ...(country ? { country } : {}),
      requestId: randomUUID(),
    });
  }

  const waiting = phase === "queued" || phase === "running";
  const sources = result?.sources ?? [];
  const submittedPlatform = currentSearch?.input?.platform;
  const attempted = sources.filter((source) => source.pending || source.status !== "external");
  const selectedSource = submittedPlatform
    ? sources.find((source) => source.platform === submittedPlatform)
    : linkedSearchId && attempted.length === 1
      ? attempted[0]
      : undefined;
  const searchedSources = selectedSource
    ? [selectedSource]
    : [
        ...attempted,
        ...sources.filter((source) => !source.pending && source.status === "external"),
      ];
  const searchedSuccessfully = searchedSources.some(
    (source) => source.status === "live" && !source.pending,
  );

  return (
    <>
      <form className="flex flex-col gap-3 md:flex-row md:items-end" onSubmit={searchAds}>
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
                <SelectItem
                  key={value}
                  value={value}
                  disabled={!supportsSearchCountry(value, country)}
                >
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <div className="flex flex-col gap-1.5 text-sm font-medium md:w-44">
          <label htmlFor="ad-library-country">Search country</label>
          <Select
            items={countryOptions}
            value={country}
            disabled={countryOptions.length === 1}
            onValueChange={(value) => setCountry(value ?? "")}
          >
            <SelectTrigger id="ad-library-country" className="min-w-0">
              <SelectValue />
            </SelectTrigger>
            <SelectPopup>
              {countryOptions.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        </div>
        <Button type="submit" disabled={submitting || query.trim().length < 2 || !validCountry}>
          <Search /> Search ads
        </Button>
      </form>

      <AdLibraryResults
        key={result?.search_id ?? searchId ?? "pending"}
        result={result}
        waiting={waiting}
        searchedSuccessfully={searchedSuccessfully}
        emptyNote={selectedSource?.note}
        sources={searchedSources}
      >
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
      </AdLibraryResults>
    </>
  );
}

function message(error: unknown) {
  return error instanceof Error ? error.message : "Could not load Ad Library results.";
}

function AdLibraryResults({
  result,
  waiting,
  searchedSuccessfully,
  emptyNote,
  sources,
  children,
}: {
  result: AdLibraryResponse | undefined;
  waiting: boolean;
  searchedSuccessfully: boolean;
  emptyNote: string | undefined;
  sources: AdLibraryResponse["sources"];
  children: ReactNode;
}) {
  const ads = result?.ads ?? [];
  const historyStart = Math.max(0, ads.length - (result?.historical_count ?? 0));
  const [filters, setFilters] = useState(emptyAdFilters);
  const [selectedId, setSelectedId] = useState("");
  const [visibleAds, setVisibleAds] = useState(AD_PAGE_SIZE);
  const matching = filterAds(ads, filters);
  const historicalCount =
    historyStart < ads.length ? filterAds(ads.slice(historyStart), filters).length : 0;
  const selected = matching.find((ad) => adKey(ad) === selectedId) ?? matching[0];
  const changeFilters = (next: AdFilters) => {
    setFilters(next);
    setSelectedId("");
    setVisibleAds(AD_PAGE_SIZE);
  };
  return (
    <>
      {ads.length > 0 && <AdLibraryFilters ads={ads} filters={filters} onChange={changeFilters} />}
      {children}
      {result && (
        <section className="space-y-4" aria-labelledby="ad-library-results">
          <div className="flex items-baseline justify-between gap-2">
            <h2 id="ad-library-results" className="text-base font-semibold">
              Results for {result.query}
            </h2>
            {ads.length > 0 ? (
              <p className="text-sm text-muted-foreground" aria-live="polite">
                {matching.length < ads.length
                  ? `${matching.length} of ${ads.length} ads`
                  : `${ads.length} ${ads.length === 1 ? "ad" : "ads"}`}
              </p>
            ) : !waiting && searchedSuccessfully ? (
              <span className="text-sm text-muted-foreground">0 ads</span>
            ) : null}
          </div>
          {result.country && (
            <p className="text-sm text-muted-foreground">
              Search country: {regions.of(result.country)}
            </p>
          )}
          {historicalCount > 0 && (
            <p className="text-sm text-muted-foreground">
              Includes {historicalCount} {historicalCount === 1 ? "ad" : "ads"} from earlier
              searches for this website.
            </p>
          )}
          {ads.length > 0 ? (
            <>
              {selected ? (
                <div className="grid items-start gap-4 md:grid-cols-[minmax(16rem,1fr)_2fr]">
                  <ul
                    aria-label="Public ads"
                    className="flex max-h-128 flex-col gap-1 overflow-y-auto rounded-lg border p-2"
                  >
                    {matching.slice(0, visibleAds).map((ad) => (
                      <li key={adKey(ad)}>
                        <button
                          type="button"
                          aria-pressed={adKey(ad) === adKey(selected)}
                          onClick={() => setSelectedId(adKey(ad))}
                          className="flex w-full items-center gap-3 rounded-md p-2 text-left text-sm hover:bg-muted aria-pressed:bg-muted"
                        >
                          <CreativePreview ad={ad} thumbnail />
                          <span className="flex min-w-0 flex-col gap-1">
                            <strong className="line-clamp-2 font-medium">{ad.title}</strong>
                            <span className="text-xs text-muted-foreground">
                              {ad.advertiser} · {platformLabel(ad.platform)}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                    {matching.length > visibleAds && (
                      <li className="p-1">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="w-full"
                          onClick={() => setVisibleAds((count) => count + AD_PAGE_SIZE)}
                        >
                          Load more
                        </Button>
                      </li>
                    )}
                  </ul>
                  <CreativeDetails ad={selected} />
                </div>
              ) : !invalidAdDates(filters) ? (
                <p className="rounded-lg border p-4 text-sm text-muted-foreground">
                  No ads match these filters.
                </p>
              ) : null}
            </>
          ) : !waiting ? (
            <p className="rounded-lg border p-4 text-sm text-muted-foreground">
              {searchedSuccessfully
                ? "Sources that completed the search found no matching ads. Try another advertiser or domain."
                : emptyNote ||
                  (sources.length > 0
                    ? "The desktop could not verify results. Open a public library to search there directly."
                    : "The desktop could not verify results.")}
            </p>
          ) : null}
          {sources.length > 0 && (
            <details
              className="rounded-lg border p-4"
              open={result.ads.length === 0 && !waiting ? true : undefined}
            >
              <summary className="cursor-pointer text-sm font-medium">Public sources</summary>
              <ul className="mt-3 divide-y">
                {sources.map((source) => (
                  <li key={source.platform} className="space-y-1 py-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <PublicLink url={source.url} country={result.country}>
                        {source.name}
                      </PublicLink>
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

const adKey = (ad: AdLibraryCreative) => `${ad.platform}:${ad.ad_id}`;
const platformLabel = (slug: string) => platforms.find(([value]) => value === slug)?.[1] ?? slug;

function safeHttps(raw: string | null) {
  const url = raw ? URL.parse(raw) : null;
  return url && url.protocol === "https:" && !url.username && !url.password && !url.port
    ? url
    : null;
}

function PublicLink({
  url,
  children,
  country,
}: {
  url: string;
  children: string;
  country?: string | null | undefined;
}) {
  const link = safeHttps(url);
  const marketParameter =
    link?.hostname === "adstransparency.google.com"
      ? "region"
      : (link?.hostname === "facebook.com" || link?.hostname === "www.facebook.com") &&
          link.pathname === "/ads/library/"
        ? "country"
        : null;
  if (marketParameter && link) {
    const markets = link.searchParams.getAll(marketParameter);
    if (
      markets.length > 1 ||
      (markets.length > 0 && (!isAdCountry(markets[0]) || (country && markets[0] !== country))) ||
      (country && !markets.length && (marketParameter === "region" || !link.searchParams.has("id")))
    )
      return <span>{children}</span>;
  }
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

function CreativePreview({
  ad,
  thumbnail = false,
}: {
  ad: AdLibraryCreative;
  thumbnail?: boolean;
}) {
  const image = publicAdCreativeImage(ad.platform, ad.image_url);
  return image ? <CreativeImage key={image} src={image} thumbnail={thumbnail} /> : null;
}

function CreativeImage({ src, thumbnail }: { src: string; thumbnail: boolean }) {
  const [unavailable, setUnavailable] = useState(false);
  if (unavailable && thumbnail) return null;
  return unavailable ? (
    <p className="text-xs text-muted-foreground">Image preview unavailable.</p>
  ) : (
    <img
      className={
        thumbnail
          ? "size-12 shrink-0 rounded-md object-cover"
          : "max-h-72 w-full rounded-md object-contain"
      }
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setUnavailable(true)}
    />
  );
}

function CreativeDetails({ ad }: { ad: AdLibraryCreative }) {
  const delivery = ad.platform === "linkedin" ? ad.linkedin_delivery : null;
  const min = delivery?.impressions_min;
  const max = delivery?.impressions_max;
  return (
    <article aria-label="Creative details" className="space-y-4 rounded-lg border p-4 text-sm">
      <div>
        <p className="text-xs text-muted-foreground">{platformLabel(ad.platform)}</p>
        <h3 className="font-semibold">{ad.title}</h3>
        <p className="text-muted-foreground">{ad.advertiser}</p>
      </div>
      <CreativePreview ad={ad} />
      {ad.text && <p className="whitespace-pre-wrap">{ad.text}</p>}
      <dl className="grid gap-2 text-xs sm:grid-cols-2">
        {[
          ["Creative ID", ad.ad_id],
          ["Format", ad.format],
          ["Website", ad.domain],
          ["Country", ad.country],
          [ad.platform === "linkedin" ? "First impression" : "First seen", ad.first_seen],
          [
            "Estimated lifetime impressions",
            min == null
              ? null
              : max == null
                ? min.toLocaleString() + "+"
                : max === min
                  ? min.toLocaleString()
                  : min.toLocaleString() + "–" + max.toLocaleString(),
          ],
          [ad.platform === "linkedin" ? "Last impression" : "Last seen", ad.last_seen],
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
      <PublicLink url={ad.source_url} country={ad.country}>
        Open original creative
      </PublicLink>
    </article>
  );
}
