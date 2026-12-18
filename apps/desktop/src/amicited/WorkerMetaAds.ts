import { publicAdCreativeImage } from "@amicited/cloud-client/adImage";
import type { WebContents } from "electron";
import { parse as parseDomain } from "tldts";

const META_ORIGIN = "https://www.facebook.com";
const META_PATH = "/ads/library/";
const META_FILTERS = {
  active_status: "active",
  ad_type: "all",
  country: "US",
  search_type: "keyword_unordered",
  media_type: "all",
};
const QUERY = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&()\u002D]{1,199}$/u;
const AD_ID = /^\d{5,24}$/;
const STARTED = /^Started running on [A-Za-z]+ \d{1,2}, \d{4}$/;
const DNS_HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;
const PAGE_NAME = /^\/[a-z\d._-]+\/?$/i;
const EXCLUDED_PAGES = new Set([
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
const MAX_CARDS = 50;
const MAX_HTML_BYTES = 500_000;
const WORLD_ID = 1003;
const READ_TIMEOUT_MS = 5_000;
const EMPTY = { html: "" };

const UI_FILTERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["is_targeted_country", ["false"]],
  ["sort_data[mode]", ["total_impressions", "relevancy_monthly_grouped"]],
  ["sort_data[direction]", ["asc", "desc"]],
]);

export function metaSearchQuery(rawUrl: unknown, fromBrowser = false) {
  if (
    typeof rawUrl !== "string" ||
    rawUrl.length > 4096 ||
    !rawUrl.startsWith(`${META_ORIGIN}${META_PATH}?`) ||
    !URL.canParse(rawUrl)
  ) {
    return null;
  }
  const url = new URL(rawUrl);
  const query = url.searchParams.get("q");
  if (url.href !== rawUrl || url.hash || !query || !QUERY.test(query)) return null;
  const required = new Map(Object.entries({ ...META_FILTERS, q: query }));
  const keys = new Set<string>();
  for (const [key, value] of url.searchParams) {
    if (
      keys.has(key) ||
      (required.has(key)
        ? required.get(key) !== value
        : !(fromBrowser && UI_FILTERS.get(key)?.includes(value)))
    )
      return null;
    keys.add(key);
  }
  return [...required.keys()].every((key) => keys.has(key)) ? query : null;
}

function readPublicCards(maxCards: number) {
  if (location.origin !== "https://www.facebook.com" || location.pathname !== "/ads/library/")
    return null;
  const marker = /^Library\s+ID\s*:\s*(\d{5,24})$/i;
  const startedLabel = /^Started running on [A-Za-z]+ \d{1,2}, \d{4}$/;
  const blocked =
    "[hidden],[aria-hidden=true],script,style,noscript,template,button,input,textarea,select";
  const isShown = (element: Element, allowButtonRole = false) => {
    if (element.closest(blocked) || (!allowButtonRole && element.closest("[role=button]"))) {
      return false;
    }
    return (
      element.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true }) &&
      element.getClientRects().length > 0
    );
  };
  const clean = (text: string) => text.replace(/\s+/gu, " ").trim();
  const shownText = (element: Element, maximum: number, allowButtonRole = false) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = "";
    for (let index = 0; index < 300 && text.length < maximum; index++) {
      const node = texts.nextNode();
      if (!node) break;
      if (node.parentElement && isShown(node.parentElement, allowButtonRole)) {
        text += " " + (node.nodeValue ?? "").slice(0, maximum);
      }
    }
    return clean(text).slice(0, maximum);
  };
  const markerId = (element: Element) => {
    const text = element.textContent ?? "";
    return text.length <= 64 && isShown(element) ? marker.exec(clean(text))?.[1] : undefined;
  };
  const spans = document.getElementsByTagName("span");
  const cards = [];
  const seen = new Set<string>();
  for (let index = 0; index < Math.min(spans.length, 25_000) && cards.length < maxCards; index++) {
    const span = spans[index]!;
    const id = markerId(span);
    if (!id || seen.has(id)) continue;
    let card: Element | null = span.closest("article,[role=article]");
    if (!card) {
      card = span;
      for (let depth = 0; depth < 7; depth++) card = card?.parentElement ?? null;
    }
    if (!card || card.matches("html,body,main,[role=main],[role=feed],[role=list]")) continue;
    const cardSpans = card.getElementsByTagName("span");
    if (cardSpans.length > 600) continue;
    if (
      Array.from(cardSpans).some((other) => {
        const otherId = markerId(other);
        return otherId && otherId !== id;
      })
    )
      continue;
    const anchors = card.querySelectorAll("a[href]");
    if (anchors.length > 60) continue;
    const links: { href: string; label: string }[] = [];
    for (const anchor of anchors) {
      const href = anchor.getAttribute("href") ?? "";
      if (href && href.length <= 4096 && isShown(anchor, true)) {
        links.push({ href, label: shownText(anchor, 160, true) });
      }
    }
    const copy = card.querySelectorAll(
      '[data-ad-preview=message],[data-ad-comet-preview=message],[data-testid=ad-library-ad-card-body],[style*="white-space: pre-wrap"]',
    );
    let text = "";
    for (let field = 0; field < Math.min(copy.length, 20) && !text; field++) {
      const element = copy[field]!;
      if (isShown(element, true)) text = shownText(element, 1024, true);
    }
    if (!links.length) continue;
    let started: string | null = null;
    for (const element of cardSpans) {
      const label = (element.textContent ?? "").slice(0, 80);
      if (startedLabel.test(clean(label)) && startedLabel.test(shownText(element, 80))) {
        started = clean(label);
        break;
      }
    }
    const videos = Array.from(card.querySelectorAll("video"))
      .slice(0, 12)
      .filter((element) => isShown(element, true));
    const images = Array.from(card.querySelectorAll("img"))
      .slice(0, 24)
      .flatMap((element) => {
        if (!isShown(element, true)) return [];
        const { width, height } = element.getBoundingClientRect();
        const owner = element.closest("a[href]")?.getAttribute("href") ?? "";
        if (
          width <= 100 ||
          /profile picture|avatar/i.test(element.alt) ||
          /^(?:https:\/\/(?:www[.])?facebook[.]com)?\/[a-z0-9._-]+\/?(?:[?#].*)?$/i.test(owner)
        )
          return [];
        return [{ source: element.getAttribute("src"), area: width * height }];
      })
      .sort((left, right) => right.area - left.area);
    const previews = [
      ...videos.map((element) => element.getAttribute("poster")),
      ...images.map(({ source }) => source),
    ]
      .filter((source) => source?.startsWith("https://scontent") && source.length <= 2048)
      .slice(0, 3);
    seen.add(id);
    cards.push({
      id,
      links,
      text,
      started,
      video: videos.length > 0,
      image: images.length > 0,
      previews,
    });
  }
  return { url: location.href, cards };
}

const script = `(${readPublicCards.toString()})(${MAX_CARDS})`;

function safeHttps(raw: unknown, base?: string) {
  if (typeof raw !== "string" || raw.length > 4096 || !URL.canParse(raw, base)) return null;
  const url = new URL(raw, base);
  return url.protocol === "https:" && !url.username && !url.password && !url.port ? url : null;
}

function advertiserUrl(url: URL) {
  if (!["facebook.com", "www.facebook.com"].includes(url.hostname) || !PAGE_NAME.test(url.pathname))
    return null;
  const name = url.pathname.replaceAll("/", "").toLowerCase();
  if (EXCLUDED_PAGES.has(name)) return null;
  if (name === "profile.php") {
    const ids = url.searchParams.getAll("id");
    return ids.length === 1 && AD_ID.test(ids[0]!)
      ? `${META_ORIGIN}/profile.php?id=${ids[0]}`
      : null;
  }
  return `${META_ORIGIN}/${name}/`;
}

function destinationUrl(link: URL) {
  const isRedirect = link.hostname === "l.facebook.com" && link.pathname === "/l.php";
  const urls = isRedirect ? link.searchParams.getAll("u") : [];
  const target = isRedirect ? (urls.length === 1 ? safeHttps(urls[0]) : null) : link;
  if (
    !target ||
    !DNS_HOST.test(target.hostname) ||
    ["facebook.com", "instagram.com", "fb.com", "fbcdn.net"].some(
      (host) => target.hostname === host || target.hostname.endsWith(`.${host}`),
    )
  )
    return null;
  return `https://${target.hostname}/`;
}

function object(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {};
}

const words = (value: string) =>
  value
    .normalize("NFKC")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu)
    ?.join(" ") ?? "";
const escape = (value: string) =>
  value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");

function inertHtml(rows: unknown, query: string) {
  if (!Array.isArray(rows)) return "";
  const queryWords = words(query);
  const terms = queryWords.split(" ");
  const expectedWords = ` ${queryWords} `;
  const requestedHost = query.toLowerCase().replace(/^www\./, "");
  const domainQuery = DNS_HOST.test(requestedHost);
  const matchesDestination = (destination: string) => {
    const host = new URL(destination).hostname.replace(/^www\./, "");
    if (domainQuery) return host === requestedHost || host.endsWith(`.${requestedHost}`);
    const registered = parseDomain(host, { allowPrivateDomains: true });
    return (
      registered.isIcann === true &&
      registered.domainWithoutSuffix !== null &&
      words(registered.domainWithoutSuffix) === queryWords
    );
  };
  const articles: string[] = [];
  const ids = new Set<string>();
  for (const value of rows.slice(0, MAX_CARDS)) {
    const { id, links, text, started, video, image, previews } = object(value);
    if (typeof id !== "string" || !AD_ID.test(id) || ids.has(id) || !Array.isArray(links)) continue;
    const advertisers = new Map<string, string>();
    const destinations = new Set<string>();
    for (const item of links.slice(0, 60)) {
      const { href, label } = object(item);
      const url = safeHttps(href, META_ORIGIN);
      if (!url) continue;
      const owner = advertiserUrl(url);
      if (owner && typeof label === "string" && label.trim().length >= 2) {
        advertisers.set(owner, label.trim().slice(0, 160));
      }
      const destination = destinationUrl(url);
      if (destination) destinations.add(destination);
    }
    if (advertisers.size !== 1) continue;
    const [href, advertiser] = advertisers.entries().next().value!;
    const body = typeof text === "string" ? text.slice(0, 1024) : "";
    const bodyWords = words(body);
    const tokens = new Set(bodyWords.split(" "));
    const matchesCopy =
      !domainQuery &&
      queryWords.length > 0 &&
      bodyWords !== queryWords &&
      !/\{\{|\}\}/.test(body) &&
      terms.every((term) => tokens.has(term));
    if (
      !matchesCopy &&
      !` ${words(advertiser)} `.includes(expectedWords) &&
      ![...destinations].some(matchesDestination)
    )
      continue;
    ids.add(id);
    const copy = escape(body);
    const date = typeof started === "string" && STARTED.test(started) ? `<p>${started}</p>` : "";
    const preview = Array.isArray(previews)
      ? previews
          .slice(0, 3)
          .map((url) => publicAdCreativeImage("meta", url))
          .find(Boolean)
      : null;
    const imageMarkup = preview
      ? `<img data-ad-preview-image="${escape(preview)}">`
      : image === true
        ? "<img>"
        : "";
    const media = `${video === true ? "<video></video>" : ""}${imageMarkup}`;
    const landing = [...destinations]
      .slice(0, 10)
      .map((url) => `<a href="${escape(url)}">Visit website</a>`)
      .join("");
    articles.push(
      `<article><p>Library ID: ${id}</p>${date}<a href="${escape(href)}">${escape(advertiser)}</a><p data-ad-preview="message">${copy}</p>${media}${landing}</article>`,
    );
  }
  const html = articles.join("");
  return Buffer.byteLength(html) <= MAX_HTML_BYTES ? html : "";
}

export async function readWorkerMetaAds(
  contents: WebContents,
  params: Record<string, unknown>,
  admittedUrl: string | undefined,
  workerIsCurrent: () => boolean,
) {
  const query = Object.keys(params).length === 1 ? metaSearchQuery(params.url) : null;
  if (
    !query ||
    params.url !== admittedUrl ||
    !workerIsCurrent() ||
    contents.isDestroyed() ||
    contents.hostWebContents
  )
    return EMPTY;
  const url = contents.getURL();
  if (metaSearchQuery(url, true) !== query) return EMPTY;
  const isCurrent = () =>
    workerIsCurrent() &&
    !contents.isDestroyed() &&
    !contents.hostWebContents &&
    contents.getURL() === url;
  const expectedUrl = url;
  const abort = new AbortController();
  const navigated = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame) abort.abort();
  };
  const detached = () => abort.abort();
  const timeout = AbortSignal.timeout(READ_TIMEOUT_MS);
  timeout.addEventListener("abort", detached, { once: true });
  contents.on("did-start-navigation", navigated);
  contents.once("destroyed", detached);
  contents.once("render-process-gone", detached);
  try {
    return await Promise.race([
      new Promise<{ html: string }>((resolve) =>
        abort.signal.addEventListener("abort", () => resolve(EMPTY), { once: true }),
      ),
      (async () => {
        const result: unknown = await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
          { code: script },
        ]);
        const { url, cards } = object(result);
        return abort.signal.aborted || !isCurrent() || url !== expectedUrl
          ? EMPTY
          : { html: inertHtml(cards, query) };
      })(),
    ]);
  } catch {
    return EMPTY;
  } finally {
    timeout.removeEventListener("abort", detached);
    contents.off("did-start-navigation", navigated);
    contents.off("destroyed", detached);
    contents.off("render-process-gone", detached);
  }
}
