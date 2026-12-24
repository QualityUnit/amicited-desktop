import {
  META_PAGE_ID,
  metaHistoryFilters,
  metaReachBreakdown,
} from "@amicited/cloud-client/adMetaPage";
import {
  publicAdCreativeImage,
  publicMetaVideo,
  publicMetaProductPath,
} from "@amicited/cloud-client/adImage";
import {
  MAX_AD_DISCOVERY_RESULTS,
  MetaCoverage,
  type AdDiscoveryResult,
} from "./WorkerProtocol.ts";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as DateTime from "effect/DateTime";
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";
import {
  ad,
  dateField,
  domainInfo,
  field,
  incomplete,
  landingHost,
  matchesHost,
  matchesName,
  origins,
  parseHttps,
  paths,
  record,
  target,
  words,
  type ProviderRequest,
} from "./AdProviderData.ts";
import { metaFilters } from "./AdProviderRequests.ts";

const decodeMetaCoverage = Schema.decodeUnknownOption(MetaCoverage);

const hiddenTags = new Set(["script", "style", "noscript", "template", "head", "iframe"]);
const excludedMeta = new Set([
  "about",
  "ads",
  "business",
  "checkpoint",
  "help",
  "l.php",
  "login",
  "policies",
  "privacy",
  "recover",
  "share",
  "watch",
]);
const metaHosts = new Set(["facebook.com", "www.facebook.com"]);
const metaId = /^\d{5,24}$/;
const googleId = /^\/advertiser\/(AR[0-9]{20})\/creative\/(CR[0-9]{20})$/;
const emptyMeta = /\b(?:no ads found|no ads match your search|no results found)\b/i;
const denied =
  /\b(?:log in to continue|verify (?:that )?you are human|rate limit exceeded|temporarily blocked|security check required|access denied)\b/i;

function attr(element: Html.Element, name: string) {
  return element.attrs.find((attribute) => attribute.name === name)?.value;
}

function isArticle(element: Html.Element) {
  return element.tagName === "article" || attr(element, "role") === "article";
}

function* visible(root: Html.Node): Generator<Html.Node> {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (
      "tagName" in node &&
      (hiddenTags.has(node.tagName) ||
        attr(node, "hidden") !== undefined ||
        attr(node, "aria-hidden") === "true" ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attr(node, "style") ?? ""))
    )
      continue;
    yield node;
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--)
        pending.push(node.childNodes[index]!);
    }
  }
}

function cardData(node: Html.Node) {
  const links: Html.Element[] = [];
  const text: string[] = [];
  let video = false;
  let image = false;
  let imageUrl: string | null = null;
  for (const child of visible(node)) {
    if (child.nodeName === "#text" && "value" in child) text.push(child.value);
    else if ("tagName" in child && child.tagName === "a") links.push(child);
    else if ("tagName" in child && child.tagName === "video") video = true;
    else if ("tagName" in child && child.tagName === "img") {
      const url = publicAdCreativeImage("meta", attr(child, "data-ad-preview-image"));
      imageUrl ??= url;
      image ||= Boolean(url) || child.attrs.length === 0;
    }
  }
  return { links, text: field(text.join(" "), 120_000), video, image, imageUrl };
}

function limited(value: unknown, maximum: number): unknown[] {
  return Array.isArray(value) ? value.slice(0, maximum) : [];
}

function graphBoxes(modules: unknown) {
  return limited(modules, 24).flatMap((module) =>
    limited(Array.isArray(module) ? module[3] : null, 16).flatMap((entry) => {
      const box = record(record(entry)?.__bbox);
      return box ? [box] : [];
    }),
  );
}

function publicMetaConnections(document: Html.Document) {
  const connections = [];
  const pending: Html.Node[] = [document];
  while (pending.length && connections.length < 8) {
    const node = pending.pop()!;
    if (
      "tagName" in node &&
      node.tagName === "script" &&
      attr(node, "type") === "application/json"
    ) {
      const child = node.childNodes[0];
      const text = child && "value" in child ? child.value : "";
      if (!text.includes('"search_results_connection"')) continue;
      try {
        const outer = record(JSON.parse(text));
        for (const root of graphBoxes(outer?.require)) {
          for (const fragment of graphBoxes(root.require)) {
            const data = record(record(fragment.result)?.data);
            const library = record(data?.ad_library_main);
            const connection = record(library?.search_results_connection);
            if (connection && Array.isArray(connection.edges)) connections.push(connection);
          }
        }
      } catch {
        continue;
      }
    } else if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--)
        pending.push(node.childNodes[index]!);
    }
  }
  return connections;
}

function metaHref(link: Html.Element) {
  return parseHttps(attr(link, "href"), origins.meta);
}

function metaCreative(link: Html.Element) {
  const url = metaHref(link);
  const ids = url?.searchParams.getAll("id");
  return url &&
    metaHosts.has(url.hostname) &&
    url.pathname.replace(/\/$/, "") === "/ads/library" &&
    ids?.length === 1 &&
    metaId.test(ids[0]!)
    ? ids[0]!
    : null;
}

function metaAdvertiser(links: Html.Element[]) {
  const owners = new Map<string, string>();
  for (const link of links) {
    const url = metaHref(link);
    const path = url?.pathname.replace(/^\/|\/$/g, "").toLowerCase() ?? "";
    if (
      !url ||
      !metaHosts.has(url.hostname) ||
      !/^[a-z0-9._-]+$/.test(path) ||
      excludedMeta.has(path)
    )
      continue;
    const name = field(cardData(link).text, 160);
    const id = path === "profile.php" ? url.searchParams.get("id") : null;
    if (path === "profile.php" && (!id || !metaId.test(id))) continue;
    const key = id ? `profile:${id}` : path;
    if (name.length >= 2 && !owners.has(key)) owners.set(key, name);
  }
  return owners.size === 1 ? (owners.values().next().value ?? null) : null;
}

function metaLanding(value: unknown) {
  const href = parseHttps(value);
  const forwarded =
    href?.hostname === "l.facebook.com" && href.pathname === "/l.php"
      ? href.searchParams.getAll("u")
      : [];
  const host = landingHost(forwarded.length === 1 ? forwarded[0] : value);
  return host &&
    !["facebook.com", "instagram.com", "fb.com", "fbcdn.net"].some((platform) =>
      matchesHost(host, platform),
    )
    ? host
    : null;
}

function metaMatch(
  links: unknown[],
  advertiser: string,
  term: string,
  domain: string | null,
  keywordMatch: boolean,
  visibleCard = false,
) {
  const hosts = [...new Set(links.map(metaLanding).filter((host) => host !== null))];
  if (domain) {
    const host = hosts.find((candidate) => matchesHost(candidate, domain));
    return host ? { host } : null;
  }
  const queryWords = words(term);
  const linkedBrand = visibleCard
    ? hosts.find((host) => {
        const registered = domainInfo(host);
        return (
          registered?.isIcann === true &&
          registered.domainWithoutSuffix !== null &&
          words(registered.domainWithoutSuffix) === queryWords
        );
      })
    : undefined;
  if (!keywordMatch && !linkedBrand && !matchesName(advertiser, term)) return null;
  return { host: linkedBrand ?? (hosts.length === 1 ? hosts[0]! : null) };
}

function publicMetaCopy(value: unknown, maximum: number) {
  const copy = field(record(value)?.text ?? value, maximum);
  return /\{\{|\}\}/.test(copy) ? "" : copy;
}

function matchesMetaCopy(copy: string | null, queryWords: string) {
  const copyWords = copy ? words(copy) : "";
  if (!queryWords || !copyWords || copyWords === queryWords) return false;
  const tokens = new Set(copyWords.split(" "));
  return queryWords.split(" ").every((term) => tokens.has(term));
}

function matchesMetaCreative(creative: Record<string, unknown>, queryWords: string) {
  return (
    matchesMetaCopy(publicMetaCopy(creative.body, 1024), queryWords) ||
    matchesMetaCopy(publicMetaCopy(creative.title, 256), queryWords)
  );
}

function metaEpoch(value: unknown) {
  const seconds = typeof value === "string" && /^\d{10}$/.test(value) ? Number(value) : value;
  if (
    typeof seconds !== "number" ||
    !Number.isSafeInteger(seconds) ||
    seconds < 1_000_000_000 ||
    seconds > 9_999_999_999
  )
    return null;
  return DateTime.formatIsoDateUtc(DateTime.makeUnsafe(seconds * 1000));
}

function preloadedMetaAds(
  connections: ReturnType<typeof publicMetaConnections>,
  term: string,
  domain: string | null,
  country?: string,
) {
  const ads = new Map<string, ReturnType<typeof ad>>();
  const queryWords = domain ? "" : words(term);
  for (const connection of connections) {
    for (const edge of limited(connection.edges, 100)) {
      const group = record(record(edge)?.node);
      for (const item of limited(group?.collated_results, MAX_AD_DISCOVERY_RESULTS)) {
        const row = record(item);
        const snapshot = record(row?.snapshot);
        const id = row?.ad_archive_id;
        const advertiser = field(row?.page_name, 160);
        const snapshotName = field(snapshot?.page_name, 160);
        if (
          !row ||
          !snapshot ||
          (country !== undefined &&
            ([row.country, row.country_code, snapshot.country, snapshot.country_code].some(
              (value) => typeof value === "string" && value !== country,
            ) ||
              [row.targeted_or_reached_countries, snapshot.targeted_or_reached_countries].some(
                (value) => Array.isArray(value) && !value.includes(country),
              ))) ||
          !advertiser ||
          typeof id !== "string" ||
          !metaId.test(id) ||
          ads.has(id) ||
          row.is_active !== true ||
          (snapshotName && snapshotName.toLowerCase() !== advertiser.toLowerCase())
        )
          continue;
        const cards = limited(snapshot.cards, 10).flatMap((entry) => {
          const card = record(entry);
          return card ? [card] : [];
        });
        const snapshotMatches = Boolean(queryWords) && matchesMetaCreative(snapshot, queryWords);
        const keywordCard =
          queryWords && !snapshotMatches
            ? cards.find((entry) => matchesMetaCreative(entry, queryWords))
            : undefined;
        const match = metaMatch(
          [snapshot.link_url, ...cards.map((entry) => entry.link_url)],
          advertiser,
          term,
          domain,
          snapshotMatches || Boolean(keywordCard),
        );
        if (!match) continue;
        const creative = domain
          ? cards.find((entry) => matchesHost(metaLanding(entry.link_url), domain))
          : (keywordCard ?? cards[0]);
        const primary =
          domain && !matchesHost(metaLanding(snapshot.link_url), domain)
            ? creative
            : (keywordCard ?? snapshot);
        const text = publicMetaCopy(primary?.body, 1024) || publicMetaCopy(creative?.body, 1024);
        const title = publicMetaCopy(primary?.title, 256) || publicMetaCopy(creative?.title, 256);
        const format = field(snapshot.display_format, 64).toUpperCase();
        ads.set(
          id,
          ad({
            platform: "meta",
            ad_id: id,
            advertiser,
            domain: match.host,
            title: title || `${advertiser} Facebook ad`,
            text: text || null,
            format:
              format === "DPA" || format === "DCO"
                ? "dynamic"
                : ["IMAGE", "VIDEO", "CAROUSEL"].includes(format)
                  ? format.toLowerCase()
                  : "ad",
            country: country ?? metaFilters.country,
            first_seen: metaEpoch(row.start_date),
            source_url: target(origins.meta, paths.meta, { id }),
          }),
        );
        if (ads.size === MAX_AD_DISCOVERY_RESULTS) return [...ads.values()];
      }
    }
  }
  return [...ads.values()];
}

const metaMonths = [
  "january",
  "february",
  "march",
  "april",
  "may",
  "june",
  "july",
  "august",
  "september",
  "october",
  "november",
  "december",
];

function cardDate(text: string, marker: "Started running on" | "Ended on") {
  const match = new RegExp(`\\b${marker} ([A-Za-z]+) ([0-9]{1,2}), ([0-9]{4})\\b`, "i").exec(text);
  if (!match) return null;
  const [, name, day, year] = match;
  const month =
    metaMonths.findIndex(
      (value) => name!.toLowerCase() === value || name!.toLowerCase() === value.slice(0, 3),
    ) + 1;
  return month
    ? dateField(`${year}-${String(month).padStart(2, "0")}-${day!.padStart(2, "0")}`)
    : null;
}

function metaDetails(data: ReturnType<typeof cardData>) {
  const ids = new Set([
    ...[...data.text.matchAll(/\bLibrary\s+ID\s*:\s*([0-9]{5,24})(?![0-9])/gi)].map(
      (match) => match[1]!,
    ),
    ...data.links.map(metaCreative).filter((id): id is string => id !== null),
  ]);
  return { ids, advertiser: ids.size === 1 ? metaAdvertiser(data.links) : null };
}

function visibleMetaCopy(card: Html.Element) {
  for (const node of visible(card)) {
    if (!("tagName" in node)) continue;
    if (
      attr(node, "data-ad-preview") !== "message" &&
      attr(node, "data-ad-comet-preview") !== "message" &&
      attr(node, "data-testid") !== "ad-library-ad-card-body" &&
      !/white-space\s*:\s*pre-wrap/i.test(attr(node, "style") ?? "")
    )
      continue;
    const text = publicMetaCopy(cardData(node).text, 1024);
    if (text) return text;
  }
  return null;
}

function shortenedMetaTitle(value: string, maximum: number) {
  if (value.length <= maximum) return value;
  const prefix = value.slice(0, maximum - 1);
  return `${(prefix.isWellFormed() ? prefix : prefix.slice(0, -1)).trimEnd()}…`;
}

export async function meta(
  request: ProviderRequest,
  term: string,
  domain: string | null,
  verifiedNative = false,
  country?: string,
  detailed = false,
  exact = false,
): Promise<AdDiscoveryResult> {
  const selectedMarket = country ?? metaFilters.country;
  const raw = await request(
    target(origins.meta, paths.meta, {
      ...metaFilters,
      search_type: exact ? "keyword_exact_phrase" : metaFilters.search_type,
      country: selectedMarket,
      q: term,
    }),
  );
  if (raw.length > 1_500_000) return incomplete();
  const document = parse(raw);
  const connections = publicMetaConnections(document);
  const preloaded = preloadedMetaAds(connections, term, domain, country);
  if (preloaded.length)
    return {
      ads: [...new Map(preloaded.map((item) => [item.ad_id, item])).values()].slice(
        0,
        MAX_AD_DISCOVERY_RESULTS,
      ),
      unavailable: false,
    };
  const scope = [...visible(document)].find(
    (node): node is Html.Element =>
      "tagName" in node &&
      node.tagName === "main" &&
      attr(node, "data-ad-scope-keyword") === "true",
  );
  if (scope && attr(scope, "data-ad-scope-country") !== selectedMarket) return incomplete();
  const coverage = scope && verifiedNative ? readCoverage(scope) : null;
  if (
    coverage?.coverage === "complete" &&
    coverage.reported_total === 0 &&
    !scope?.childNodes.length
  )
    return { ads: [], unavailable: false, ...(detailed ? coverage : {}) };
  const ads = visibleMetaAds(
    scope ?? document,
    term,
    domain,
    verifiedNative,
    selectedMarket,
    connections,
    undefined,
    detailed,
  );
  if (!detailed) return { ads, unavailable: false };
  if (
    !coverage ||
    coverage.coverage === "failed" ||
    coverage.coverage === "unverified" ||
    (coverage.coverage === "complete" &&
      (coverage.reported_total !== ads.length ||
        coverage.has_more ||
        coverage.stop_reason !== "exhausted"))
  )
    return {
      ads,
      unavailable: false,
      coverage: "partial",
      stop_reason: "unverified",
      has_more: coverage?.has_more ?? false,
    };
  return { ads, unavailable: false, ...coverage };
}

function observedReach(value: string | undefined) {
  return value && /^(?:0|[1-9]\d{0,8}|1000000000)$/u.test(value) ? Number(value) : undefined;
}

function visibleMetaAds(
  document: Html.Node,
  term: string,
  domain: string | null,
  verifiedNative: boolean,
  selectedMarket: string,
  connections: ReturnType<typeof publicMetaConnections>,
  monitoring?: { pageId: string; excluded: ReadonlySet<string>; historical?: boolean },
  detailed = false,
) {
  const page = cardData(document);
  if (denied.test(page.text)) return incomplete();
  const cards = new Set<Html.Element>();
  const seeds: Html.Node[] = [];
  for (const node of visible(document)) {
    if ("tagName" in node && isArticle(node)) cards.add(node);
    if (
      ("tagName" in node && node.tagName === "a" && metaCreative(node)) ||
      ("value" in node && /library\s+id/i.test(node.value))
    ) {
      if (seeds.length < MAX_AD_DISCOVERY_RESULTS * 2) seeds.push(node);
    }
  }
  const parsed = new Map<Html.Element, ReturnType<typeof cardData>>();
  function details(node: Html.Element) {
    const data = parsed.get(node) ?? cardData(node);
    parsed.set(node, data);
    return { data, ...metaDetails(data) };
  }
  for (const seed of seeds) {
    let candidate = "parentNode" in seed ? seed.parentNode : null;
    for (let depth = 0; depth < 10 && candidate && "tagName" in candidate; depth++) {
      if (
        ["html", "body", "main"].includes(candidate.tagName) ||
        ["list", "feed", "main"].includes(attr(candidate, "role") ?? "")
      )
        break;
      const { ids, advertiser } = details(candidate);
      if (ids.size > 1) break;
      if (advertiser) {
        cards.add(candidate);
        break;
      }
      if (isArticle(candidate)) break;
      candidate = candidate.parentNode;
    }
  }
  const ads = new Map<string, ReturnType<typeof ad>>();
  const queryWords = domain ? "" : words(term);
  for (const card of [...cards].slice(0, MAX_AD_DISCOVERY_RESULTS * 2)) {
    const { data, ids, advertiser } = details(card);
    const id = ids.values().next().value;
    const rawPageId = verifiedNative ? attr(card, "data-ad-page-id") : undefined;
    const pageId = rawPageId && META_PAGE_ID.test(rawPageId) ? rawPageId : undefined;
    if (
      !advertiser ||
      !id ||
      ads.has(id) ||
      (monitoring && (pageId !== monitoring.pageId || monitoring.excluded.has(id)))
    )
      continue;
    const firstSeen = monitoring?.historical
      ? dateField(attr(card, "data-ad-first"))
      : cardDate(data.text, "Started running on");
    const text = visibleMetaCopy(card);
    const copyWords = text ? words(text) : "";
    const nativeCopy =
      copyWords.split(" ").length >= 3 &&
      copyWords !== queryWords &&
      copyWords !== words(advertiser) &&
      copyWords !== "see ad details";
    const nativeKeywordMatch =
      verifiedNative &&
      !domain &&
      card.tagName === "article" &&
      firstSeen !== null &&
      (nativeCopy || data.imageUrl !== null);
    const match = monitoring
      ? { host: null }
      : metaMatch(
          data.links.map((link) => metaHref(link)?.href),
          advertiser,
          term,
          domain,
          nativeKeywordMatch || (!domain && matchesMetaCopy(text, queryWords)),
          true,
        );
    if (!match) continue;
    const format = data.video ? "video" : data.image ? "image" : "ad";
    const formatLabel = { video: "Video ad", image: "Image ad", ad: "Ad" }[format];
    const suffix = ` · ${formatLabel} ${id}`;
    const cta = monitoring || detailed ? field(attr(card, "data-ad-cta-text"), 160) : "";
    const landing = monitoring || detailed ? attr(card, "data-ad-cta-link") : undefined;
    const host = landing ? metaLanding(landing) : null;
    const parsed = parseHttps(landing);
    const link =
      parsed && host && parsed.hostname.replace(/^www[.]/u, "") === host
        ? parsed.origin + (detailed ? publicMetaProductPath(parsed.pathname) : "/")
        : undefined;
    const video = detailed && data.video ? publicMetaVideo(attr(card, "data-ad-video")) : null;
    const eu = detailed ? observedReach(attr(card, "data-ad-eu-reach")) : undefined;
    const market = detailed ? observedReach(attr(card, "data-ad-market-reach")) : undefined;
    const breakdown =
      detailed && monitoring && attr(card, "data-ad-market") === selectedMarket
        ? metaReachBreakdown(attr(card, "data-ad-ages"))
        : null;
    ads.set(
      id,
      ad({
        platform: "meta",
        ad_id: id,
        advertiser,
        domain: match.host ?? (detailed && link ? host : null),
        title: text
          ? shortenedMetaTitle(text, 96)
          : `${shortenedMetaTitle(advertiser, 96 - suffix.length)}${suffix}`,
        text,
        format,
        image_url: data.imageUrl,
        country: selectedMarket,
        ...(pageId ? { page_id: pageId } : {}),
        ...(monitoring && attr(card, "data-ad-active") === "true"
          ? { is_active: true }
          : monitoring?.historical && attr(card, "data-ad-active") === "false"
            ? { is_active: false }
            : {}),
        ...(link && (detailed || cta) ? { link_url: link, ...(cta ? { cta_text: cta } : {}) } : {}),
        ...(video ? { video_url: video } : {}),
        ...(eu !== undefined ? { eu_total_reach: eu } : {}),
        ...(market !== undefined ? { country_reach: market } : {}),
        ...(breakdown && breakdown.total === market
          ? {
              age_country_gender_reach_breakdown: [
                { country: selectedMarket, age_gender_breakdowns: breakdown.ages },
              ],
            }
          : {}),
        first_seen: firstSeen,
        last_seen: monitoring?.historical
          ? dateField(attr(card, "data-ad-last"))
          : cardDate(data.text, "Ended on"),
        source_url: target(origins.meta, paths.meta, { id }),
      }),
    );
    if (ads.size === MAX_AD_DISCOVERY_RESULTS) break;
  }
  if (monitoring) return [...ads.values()];
  const confirmedEmpty =
    connections.length > 0 &&
    connections.every(
      (connection) =>
        limited(connection.edges, 1).length === 0 &&
        record(connection.page_info)?.has_next_page === false,
    );
  return ads.size ||
    confirmedEmpty ||
    (!cards.size && !connections.length && emptyMeta.test(page.text))
    ? [...ads.values()]
    : incomplete();
}

const unverifiedPage = {
  ads: [],
  unavailable: true,
  coverage: "unverified",
  stop_reason: "unverified",
  has_more: false,
} as const;

function readCoverage(scope: Html.Element) {
  const total = attr(scope, "data-ad-reported-total");
  const more = attr(scope, "data-ad-has-more");
  if (more !== "true" && more !== "false") return null;
  return Option.getOrNull(
    decodeMetaCoverage({
      coverage: attr(scope, "data-ad-coverage"),
      stop_reason: attr(scope, "data-ad-stop"),
      has_more: more === "true",
      ...(total && /^(?:0|[1-9][0-9]{0,9})$/u.test(total) ? { reported_total: Number(total) } : {}),
    }),
  );
}

export async function metaPage(
  request: ProviderRequest,
  country: string,
  pageId: string,
  excluded: ReadonlySet<string>,
  startDate?: string,
  endDate?: string,
  detailed = false,
  activeRange = false,
): Promise<AdDiscoveryResult> {
  const raw = await request(
    target(origins.meta, paths.meta, {
      ...metaFilters,
      country,
      ...metaHistoryFilters(startDate, endDate, activeRange),
      search_type: "page",
      view_all_page_id: pageId,
    }),
  );
  if (raw.length > 500_000) return unverifiedPage;
  const document = parse(raw);
  const scopes = [...visible(document)].filter(
    (node): node is Html.Element =>
      "tagName" in node &&
      node.tagName === "main" &&
      attr(node, "data-ad-scope-page") !== undefined,
  );
  if (scopes.length !== 1) return unverifiedPage;
  const scope = scopes[0]!;
  if (
    attr(scope, "data-ad-scope-page") !== pageId ||
    attr(scope, "data-ad-scope-country") !== country
  )
    return unverifiedPage;
  const decoded = readCoverage(scope);
  if (!decoded || decoded.coverage === "unverified" || decoded.coverage === "failed")
    return unverifiedPage;
  const projected = scope.childNodes.filter(
    (node) => "tagName" in node && node.tagName === "article",
  ).length;
  const ads = visibleMetaAds(
    scope,
    "",
    null,
    true,
    country,
    [],
    {
      pageId,
      excluded,
      historical: !!startDate,
    },
    detailed,
  ).filter(
    (ad) =>
      !startDate ||
      !endDate ||
      (ad.first_seen &&
        ad.first_seen <= endDate &&
        (!activeRange || (ad.is_active === true && ad.first_seen >= startDate)) &&
        (ad.is_active === true
          ? !ad.last_seen
          : ad.is_active === false &&
            ad.last_seen &&
            ad.last_seen >= startDate &&
            ad.last_seen >= ad.first_seen)),
  );
  if (
    ads.length !== projected ||
    (decoded.coverage === "complete" &&
      (decoded.stop_reason !== "exhausted" ||
        decoded.has_more ||
        decoded.reported_total !== excluded.size + ads.length))
  ) {
    if (!ads.length) return unverifiedPage;
    return {
      ads,
      unavailable: false,
      coverage: "partial",
      stop_reason: "unverified",
      has_more: decoded.has_more,
    };
  }
  return { ads, unavailable: false, ...decoded };
}

const googleField = (node: Html.Node, name: string) => {
  const fields = [...visible(node)].filter(
    (child): child is Html.Element =>
      "tagName" in child && (attr(child, "class") ?? "").split(/\s+/).includes(name),
  );
  return fields.length === 1 ? cardData(fields[0]!).text : undefined;
};

export async function google(
  request: ProviderRequest,
  _term: string,
  domain: string | null,
  country?: string,
) {
  if (!domain) return incomplete();
  const region = country ?? "US";
  const raw = await request(target(origins.google, paths.google, { domain, region }));
  if (raw.length > 500_000) return incomplete();
  const ads = new Map<string, ReturnType<typeof ad>>();
  for (const grid of visible(parse(raw))) {
    if (
      !("tagName" in grid) ||
      grid.tagName !== "creative-grid" ||
      googleField(grid, "domain-title")?.toLowerCase() !== domain
    )
      continue;
    for (const card of visible(grid)) {
      if (!("tagName" in card) || card.tagName !== "creative-preview" || card.parentNode !== grid)
        continue;
      const { links } = cardData(card);
      if (links.length !== 1) continue;
      const link = parseHttps(attr(links[0]!, "href"), origins.google);
      const match = link?.origin === origins.google ? googleId.exec(link.pathname) : null;
      const advertiser = field(googleField(card, "advertiser-name"), 160);
      const linkedRegions = link?.searchParams.getAll("region") ?? [];
      if (
        !match ||
        !advertiser ||
        ads.has(match[2]!) ||
        (country !== undefined &&
          linkedRegions.length > 0 &&
          (linkedRegions.length !== 1 || linkedRegions[0] !== country))
      )
        continue;
      ads.set(
        match[2]!,
        ad({
          platform: "google",
          ad_id: match[2]!,
          advertiser,
          domain,
          title: `${advertiser} Google ad`,
          format: "ad",
          ...(country ? { country } : {}),
          source_url: target(origins.google, match[0], { region }),
        }),
      );
      if (ads.size === MAX_AD_DISCOVERY_RESULTS) return [...ads.values()];
    }
  }
  return ads.size ? [...ads.values()] : incomplete();
}
