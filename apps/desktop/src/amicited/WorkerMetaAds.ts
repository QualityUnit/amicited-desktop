import {
  metaReachBreakdown,
  restoreMetaActiveBounds,
  isMetaDay,
  isMetaActiveRange,
  isMetaMonthRange,
  metaHistoryFilters,
  shiftedMetaDay,
  MAX_META_EXCLUDED_IDS,
  META_ARCHIVE_ID,
  META_PAGE_ID,
} from "@amicited/cloud-client/adMetaPage";
import { isAdCountry } from "@amicited/cloud-client/adCountry";
import {
  MAX_AD_DISCOVERY_RESULTS,
  META_AD_DOM_READ_TIMEOUT_MS,
  META_PAGE_DOM_READ_TIMEOUT_MS,
} from "@amicited/cloud-client/adLimits";
import {
  publicAdCreativeImage,
  publicMetaVideo,
  publicMetaProductPath,
} from "@amicited/cloud-client/adImage";
import type { WebContents } from "electron";
import { parse as parseDomain } from "tldts";

const META_ORIGIN = "https://www.facebook.com";
const META_PATH = "/ads/library/";
const META_FILTERS = {
  active_status: "active",
  ad_type: "all",
  media_type: "all",
};
const QUERY = /^[\p{L}\p{N}][\p{L}\p{M}\p{N} .,'’&()\u002D]{1,199}$/u;
const AD_ID = /^\d{5,24}$/;
const STARTED = /^Started running on ([A-Za-z]+) (\d{1,2}), (\d{4})$/;
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const MONTH_LENGTHS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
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
const MAX_CARDS_PER_SNAPSHOT = 50;
const MAX_HTML_BYTES = 500_000;
const WORLD_ID = 1003;
const READ_RESERVE_MS = 2_000;
const SCROLL_WAIT_MS = 1_500;
const MAX_SNAPSHOTS = 8;
const MAX_PAGE_SNAPSHOTS = 32;
const EMPTY = { html: "" };

const UI_FILTERS: ReadonlyMap<string, readonly string[]> = new Map([
  ["is_targeted_country", ["false"]],
  ["sort_data[mode]", ["total_impressions", "relevancy_monthly_grouped"]],
  ["sort_data[direction]", ["asc", "desc"]],
]);

export function metaSearchQuery(rawUrl: unknown, fromBrowser = false, activeRequest?: string) {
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
  const pageId = url.searchParams.get("view_all_page_id");
  const country = url.searchParams.get("country");
  if (url.href !== rawUrl || url.hash || !isAdCountry(country)) return null;
  if (pageId ? !META_PAGE_ID.test(pageId) || query !== null : !query || !QUERY.test(query))
    return null;
  if (fromBrowser && activeRequest)
    restoreMetaActiveBounds(url.searchParams, new URL(activeRequest).searchParams);
  const startDate = url.searchParams.get("start_date[min]") ?? undefined;
  const max = url.searchParams.get("start_date[max]");
  const activeRange = startDate !== undefined && url.searchParams.get("active_status") === "active";
  const endDate = isMetaDay(max) ? shiftedMetaDay(max, -1) : undefined;
  if (
    (startDate !== undefined || max !== null) &&
    (!pageId || !(activeRange ? isMetaActiveRange : isMetaMonthRange)(startDate, endDate))
  )
    return null;
  const exact = url.searchParams.get("search_type") === "keyword_exact_phrase";
  const mode = pageId
    ? { search_type: "page", view_all_page_id: pageId }
    : { search_type: exact ? "keyword_exact_phrase" : "keyword_unordered", q: query! };
  const required = new Map(
    Object.entries({
      ...META_FILTERS,
      ...metaHistoryFilters(startDate, endDate, activeRange),
      ...mode,
      country,
    }),
  );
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
  return [...required.keys()].every((key) => keys.has(key))
    ? { query, country, pageId, startDate, endDate, exact, activeRange }
    : null;
}

export function matchesMetaSearch(actual: string, admittedUrl: string | undefined) {
  const expected = metaSearchQuery(admittedUrl);
  const observed = metaSearchQuery(actual, true, expected?.activeRange ? admittedUrl : undefined);
  return (
    expected !== null &&
    observed !== null &&
    expected.query === observed.query &&
    expected.exact === observed.exact &&
    expected.country === observed.country &&
    expected.pageId === observed.pageId &&
    expected.activeRange === observed.activeRange &&
    expected.startDate === observed.startDate &&
    expected.endDate === observed.endDate
  );
}

async function readPublicCards(
  expectedUrl: string,
  maxCards: number,
  previousIds: string[],
  previousLastId: string | undefined,
  waitMs: number,
  pageMode: boolean,
  summaryId?: string,
  detailIds?: string[],
) {
  if (location.href !== expectedUrl) return null;
  const marker = /^Library\s+ID\s*:\s*(\d{5,24})$/i;
  const historical = pageMode && new URL(expectedUrl).searchParams.get("active_status") === "all";
  const rangeLabel = /^([A-Za-z]+ \d{1,2}, \d{4})\s*[-–—]\s*([A-Za-z]+ \d{1,2}, \d{4})$/;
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
  const clean = (text: string) =>
    text
      .replace(/(?![\u200c\u200d])\p{Cf}/gu, "")
      .replace(/\s+/gu, " ")
      .trim();
  const copySelector =
    '[data-ad-preview=message],[data-ad-comet-preview=message],[data-testid=ad-library-ad-card-body],[style*="white-space: pre-wrap"]';
  const standard =
    /^(?:Shop now|Learn more|Order now|Buy now|Get offer|Book now|Sign up|Contact us|Send message|Nakúpiť|Nakúpiť teraz|Kúpiť|Kúpiť teraz|Viac informácií|Zistiť viac|Objednať|Objednať teraz|Zobraziť ponuku|Koupit|Koupit teď|Další informace|Zjistit víc|Objednat|Jetzt kaufen|Mehr dazu|Acheter|En savoir plus|Acquista ora|Scopri di più|Comprar|Más información)$/iu;
  const nonCopy = "a,button,[role=button],[data-ad-preview=cta],[data-ad-comet-preview=cta]";
  const carouselSelector = '[aria-roledescription=carousel],[aria-label*="carousel" i]';
  const shownText = (
    element: Element,
    maximum: number,
    allowButtonRole = false,
    creativeCopy = false,
  ) => {
    const texts = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let text = "";
    for (let index = 0; index < 300 && text.length < maximum; index++) {
      const node = texts.nextNode();
      if (!node) break;
      const parent = node.parentElement;
      if (!parent || !isShown(parent, allowButtonRole)) continue;
      const associatedControl = creativeCopy ? parent.closest(nonCopy) : null;
      if (associatedControl && element.contains(associatedControl)) continue;
      text += " " + (node.nodeValue ?? "").slice(0, maximum);
    }
    return clean(text).slice(0, maximum);
  };
  const readMarkerId = (element: Element, allowButtonRole = false) => {
    const text = element.textContent ?? "";
    const id = text.length <= 64 ? marker.exec(clean(text))?.[1] : undefined;
    return id && isShown(element, allowButtonRole) ? id : undefined;
  };
  const markerId = (element: Element) => readMarkerId(element);
  const pageSignals = () => {
    const headers = document.querySelectorAll(
      "main h1, main h2, main [role=heading], main [role=status], [role=main] h1, [role=main] h2, [role=main] [role=heading], [role=main] [role=status]",
    );
    const labels = Array.from(headers)
      .slice(0, 40)
      .filter((element) => !element.closest("article,[role=article]") && isShown(element))
      .map((element) => shownText(element, 100));
    const headings = Array.from(document.querySelectorAll('[role="heading"]'))
      .slice(0, 40)
      .filter(
        (element) => !element.closest("article,[role=article],[role=dialog]") && isShown(element),
      )
      .map((element) => shownText(element, 100));
    const blockedSearch = Array.from(document.querySelectorAll('[role="dialog"] [role="heading"]'))
      .slice(0, 40)
      .some(
        (heading) =>
          isShown(heading) && /^Turn off (?:your )?ad blocker$/i.test(shownText(heading, 80)),
      );
    const approximate = headings.filter((label) =>
      /^(?:~|About )[0-9][0-9,]{0,12} results?$/i.test(label),
    );
    const total = [...labels, ...approximate]
      .map((label) => /^(~|About )?([0-9][0-9,]{0,12}) results?$/i.exec(label))
      .find((value) => value !== null);
    const headerLinks = Array.from(
      document.querySelectorAll(
        "main header a[href], main h1 a[href], main h2 a[href], [role=main] [role=heading] a[href]",
      ),
    )
      .slice(0, 20)
      .filter((anchor) => !anchor.closest("article,[role=article]") && isShown(anchor, true))
      .map((anchor) => anchor.getAttribute("href")?.slice(0, 4096));
    const headingSponsors = Array.from(
      document.querySelectorAll('h1,[role=heading][aria-level="1"]'),
    )
      .slice(0, 40)
      .filter(
        (heading) => !heading.closest("article,[role=article],[role=dialog]") && isShown(heading),
      )
      .flatMap((heading) => {
        const links = Array.from(heading.querySelectorAll("a[href]"));
        const wrappingLink = heading.closest("a[href]");
        if (wrappingLink) links.push(wrappingLink);
        const label = shownText(heading, 160);
        const anchor = links[0];
        return links.length === 1 &&
          anchor &&
          label &&
          isShown(anchor, true) &&
          shownText(anchor, 160, true) === label
          ? [{ href: anchor.getAttribute("href")?.slice(0, 4096), label }]
          : [];
      });
    const suggestions = Array.from(document.querySelectorAll("h1,h2,h3,[role=heading]"))
      .slice(0, 40)
      .some(
        (heading) =>
          !heading.closest("article,[role=article],[role=dialog]") &&
          isShown(heading) &&
          /^(?:Suggested ads|Related ads|Ads from other advertisers)$/i.test(
            shownText(heading, 100),
          ),
      );
    return {
      explicitEmpty:
        !blockedSearch &&
        headings.includes("No ads match your search criteria") &&
        !headings.some((label) => /[0-9] results?$/i.test(label)) &&
        spans.length <= spanLimit &&
        !markerMatching(() => true),
      headingSponsors,
      suggestions,
      empty:
        !blockedSearch &&
        labels.some((label) =>
          /^(?:No ads found|No ads match your search|No results found)[.!]?$/i.test(label),
        ),
      ended: labels.some((label) =>
        /^(?:No more results|You’ve reached the end of the results|You've reached the end of the results)[.!]?$/i.test(
          label,
        ),
      ),
      reportedTotal: total?.[2] === undefined ? undefined : Number(total[2].replaceAll(",", "")),
      exactTotal: total?.[2] !== undefined && total[1] === undefined,
      headerLinks,
    };
  };
  const cardElement = (span: Element) => {
    let card: Element | null = span.closest("article,[role=article]");
    if (!card) {
      card = span;
      for (let depth = 0; depth < 7; depth++) card = card?.parentElement ?? null;
    }
    return card && !card.matches("html,body,main,[role=main],[role=feed],[role=list]")
      ? card
      : null;
  };
  const scrollable = (card: Element) => {
    const viewport = document.scrollingElement;
    if (viewport && viewport.scrollHeight > viewport.clientHeight + 1) return true;
    for (let parent = card.parentElement; parent; parent = parent.parentElement) {
      if (
        /^(auto|scroll)$/u.test(getComputedStyle(parent).overflowY) &&
        parent.scrollHeight > parent.clientHeight + 1
      )
        return true;
    }
    return false;
  };
  const spans = document.getElementsByTagName("span");
  const spanLimit = 25_000;
  const seen = new Set(previousIds);
  const markerMatching = (qualifies: (id: string) => boolean) => {
    for (let index = 0; index < Math.min(spans.length, spanLimit); index++) {
      const span = spans[index]!;
      const id = markerId(span);
      if (id && qualifies(id)) return span;
    }
    return null;
  };
  const hasNext = () => markerMatching((id) => !seen.has(id)) !== null;
  if (previousLastId && !hasNext()) {
    const last = markerMatching((id) => id === previousLastId);
    const target = last && cardElement(last);
    if (!target || !scrollable(target)) return { url: location.href, cards: [], ...pageSignals() };
    const grew = await new Promise<boolean>((resolve) => {
      const finish = (found: boolean) => {
        observer.disconnect();
        window.clearTimeout(timer);
        resolve(found);
      };
      const checkGrowth = () => {
        if (location.href !== expectedUrl) finish(false);
        else if (hasNext()) finish(true);
      };
      const observer = new MutationObserver(checkGrowth);
      const timer = window.setTimeout(
        () => finish(location.href === expectedUrl && hasNext()),
        waitMs,
      );
      observer.observe(document.body, {
        childList: true,
        subtree: true,
        characterData: true,
        attributes: true,
      });
      target.scrollIntoView({
        behavior: "instant",
        block: target.getBoundingClientRect().height > innerHeight ? "end" : "center",
        inline: "nearest",
      });
      checkGrowth();
    });
    if (!grew || location.href !== expectedUrl)
      return { url: location.href, cards: [], ...pageSignals() };
  }
  const control = (root: Element, label: string) =>
    Array.from(root.querySelectorAll<HTMLDivElement>('div[role="button"]')).find(
      (button) =>
        !button.closest(
          `a,form,button,[href],${copySelector},[data-ad-preview=cta],[data-ad-comet-preview=cta]`,
        ) &&
        !button.querySelector('a,button,input,[role="button"]') &&
        isShown(button, true) &&
        clean(button.innerText) === label,
    );
  const summaryGroup = (card: Element) => {
    if (!(card instanceof HTMLElement) || card.closest('[role="dialog"]')) return;
    const count = Number(
      /\b([2-9]|[1-9]\d{1,2}) ads use this creative and text\b/.exec(clean(card.innerText))?.[1],
    );
    if (!count) return;
    const button = control(card, "See summary details");
    if (button) return { count, button };
  };
  const waitForDialog = (ready: () => boolean, timeout = waitMs) =>
    new Promise<void>((resolve) => {
      const finish = () => {
        observer.disconnect();
        window.clearTimeout(timer);
        resolve();
      };
      const check = () => {
        if (location.href !== expectedUrl || ready()) finish();
      };
      const observer = new MutationObserver(check);
      const timer = window.setTimeout(finish, timeout);
      observer.observe(document.body, {
        subtree: true,
        childList: true,
        attributes: true,
        characterData: true,
      });
      check();
    });
  const closeControl = (item: HTMLElement) =>
    control(item, "Close") ??
    Array.from(
      item.querySelectorAll<HTMLDivElement>('div[role="button"][aria-label="Close"]'),
    ).find(
      (el) =>
        !el.closest(
          `a,form,button,[href],${copySelector},[data-ad-preview=cta],[data-ad-comet-preview=cta]`,
        ) &&
        !el.querySelector('a,button,input,[role="button"]') &&
        isShown(el, true),
    );
  const closeSummary = async (item: HTMLElement) => {
    closeControl(item)?.click();
    await waitForDialog(() => !item.isConnected || !isShown(item));
  };
  const market = new URL(expectedUrl).searchParams.get("country");
  const marketName = market && new Intl.DisplayNames(["en"], { type: "region" }).of(market);
  const readReach = (root: Element) => {
    const reach = new Map<string, number | null>();

    const metrics = root.querySelectorAll("dt,th,[role=rowheader]");
    for (const label of Array.from(metrics).slice(0, 40)) {
      const field = label.nextElementSibling;
      if (
        !field?.matches("dd,td,[role=cell]") ||
        label.closest(copySelector + "," + nonCopy) ||
        !isShown(label) ||
        !isShown(field)
      )
        continue;
      const name = shownText(label, 80);
      const key = /^(?:Total EU reach|EU total reach|EU reach)$/i.test(name)
        ? "eu"
        : name === market + " reach" || name === marketName + " reach"
          ? "country"
          : undefined;
      if (!key) continue;
      const amount = shownText(field, 40);
      if (!/^(?:0|[1-9]\d{0,9}|[1-9]\d{0,2}(?:,\d{3}){1,3})$/.test(amount)) continue;
      const count = Number(amount.replaceAll(",", ""));
      reach.set(key, reach.has(key) && reach.get(key) !== count ? null : count);
    }

    return reach;
  };
  if (detailIds) {
    const admitted = new Set(detailIds);
    const buttons = new Map<string, HTMLDivElement>();
    for (let index = 0; index < Math.min(spans.length, spanLimit); index++) {
      const marker = spans[index]!;
      const id = markerId(marker);
      if (!id || !admitted.has(id) || buttons.has(id)) continue;
      const parent = cardElement(marker);
      const button = parent && control(parent, "See ad details");
      if (button) buttons.set(id, button);
    }
    const detailId = detailIds.findLast((id) => buttons.has(id));
    const findDialog = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).filter((item) => {
        const rect = item.getBoundingClientRect();
        return (
          isShown(item) &&
          rect.left < innerWidth &&
          rect.right > 0 &&
          rect.top < innerHeight &&
          rect.bottom > 0
        );
      });
    if (!detailId || !pageMode || location.href !== expectedUrl || findDialog().length) return null;
    const button = buttons.get(detailId);
    if (!button) return null;
    button.click();
    let verifiedDialog: HTMLElement | undefined;
    let expanded = false;
    let result:
      | {
          url: string;
          id: string;
          euReach?: number | null | undefined;
          marketReach?: number | null | undefined;
          ages?: string | undefined;
        }
      | undefined;
    await waitForDialog(() => {
      const dialogs = findDialog();
      const item = dialogs[0];
      if (!item || dialogs.length !== 1) return false;
      const markers = item.querySelectorAll("span");
      if (markers.length > 5000) return false;
      const ids = new Set(
        Array.from(markers)
          .filter((span) => !span.closest(copySelector))
          .map((span) => readMarkerId(span, true))
          .filter(Boolean),
      );
      if (ids.size !== 1 || !ids.has(detailId)) return false;
      verifiedDialog = item;
      const reach = readReach(item);
      if (reach.size) {
        result = {
          url: location.href,
          id: detailId,
          euReach: reach.get("eu"),
          marketReach: reach.get("country"),
        };
        return true;
      }
      if (!expanded) {
        const triggers = Array.from(
          item.querySelectorAll<HTMLElement>(
            'span, div[role="link"][tabindex="0"]:not([href]) div[role="heading"]',
          ),
        ).filter(
          (span) =>
            !span.children.length &&
            clean(span.textContent ?? "") === "Transparency by location" &&
            !span.closest(
              `a,form,[href],${copySelector},[data-ad-preview=cta],[data-ad-comet-preview=cta]`,
            ) &&
            isShown(span, true),
        );
        const trigger = triggers[0];
        if (!trigger || triggers.length !== 1) return false;
        expanded = true;
        trigger.click();
        return false;
      }
      if (item.innerText.length > 150000) return false;
      const text = clean(item.innerText.replace(/\p{Cf}/gu, ""));
      const heading = "EU ad delivery";
      const table = "Reach by location, age and gender";
      const from = text.indexOf(heading);
      if (from < 0 || from !== text.lastIndexOf(heading)) return false;
      const region = text.slice(from);
      const eu =
        /^EU ad delivery\s+Reach\s+([0-9,]+)\s+The number of Meta Accounts in the EU/iu.exec(
          region,
        )?.[1];
      const number = (value: string) =>
        /^(?:0|[1-9]\d{0,9}|[1-9]\d{0,2}(?:,\d{3}){1,3})$/.test(value)
          ? Number(value.replaceAll(",", ""))
          : undefined;
      const euReach = eu ? number(eu) : undefined;
      if (euReach === undefined) return false;
      result = { url: location.href, id: detailId, euReach };
      const tableAt = region.indexOf(table);
      const end = region.indexOf("About the advertiser", tableAt);
      if (tableAt < 0 || end < 0 || !marketName) return false;
      const content = clean(region.slice(tableAt, end)).replace(/[–‑−]/gu, "-");
      const columns = "Location Age Range Gender Reach ";
      const header = content.indexOf(columns);
      if (header < 0) return false;
      const rows = content.slice(header + columns.length);
      const pattern =
        /([\p{L} .’'-]{2,60}?) (Unknown|13-17|18-24|25-34|35-44|45-54|55-64|65\+) (Unknown|Male|Female) ([0-9,]+)(?: |$)/uy;
      const ages = new Map<string, Map<string, number>>();
      let cursor = 0;
      while (cursor < rows.length) {
        const row = pattern.exec(rows);
        if (!row) return false;
        cursor = pattern.lastIndex;
        if (row[1] !== marketName) continue;
        const age = row[2]!.toLowerCase();
        const gender = row[3]!;
        const amount = number(row[4]!);
        const counts = ages.get(age) ?? new Map<string, number>();
        if (amount === undefined || counts.has(gender)) return false;
        counts.set(gender, amount);
        ages.set(age, counts);
      }
      if (!ages.size) return false;
      if ([...ages.values()].some((counts) => counts.size !== 3)) {
        let total = 0;
        for (const counts of ages.values()) {
          for (const amount of counts.values()) total += amount;
        }
        if (total <= 0 || total > 1_000_000_000) return false;
        result.marketReach = total;
        return true;
      }
      result.ages = [...ages]
        .map(([age, counts]) =>
          [age, counts.get("Male"), counts.get("Female"), counts.get("Unknown")].join(":"),
        )
        .join(";");
      return true;
    });
    const closeDetail = async (item: HTMLElement) => {
      if (!item.isConnected || location.href !== expectedUrl || !isShown(item)) return;
      const close = closeControl(item);
      if (!close) return;
      close.click();
      await waitForDialog(() => !item.isConnected || !isShown(item), 400);
    };
    if (verifiedDialog) await closeDetail(verifiedDialog);
    return location.href === expectedUrl ? result : null;
  }
  let dialog: HTMLElement | undefined;
  if (summaryId) {
    const marker = markerMatching((id) => id === summaryId);
    const parent = marker && cardElement(marker);
    const group = pageMode && parent && summaryGroup(parent);
    if (!group || location.href !== expectedUrl) return null;
    const findSummary = () =>
      Array.from(document.querySelectorAll<HTMLElement>('[role="dialog"]')).find(
        (item) => isShown(item) && clean(item.innerText).startsWith("Summary Data "),
      );
    if (findSummary()) return null;
    group.button.click();

    let ready = false;
    await waitForDialog(() => {
      const item = findSummary();
      if (!item) return false;
      const count = Number(/\b(\d+) ad versions\b/.exec(clean(item.innerText))?.[1]);
      const ids = new Set(Array.from(item.querySelectorAll("span"), markerId).filter(Boolean));
      if (group.count === count && ids.size === count && closeControl(item)) {
        ready = true;
        return true;
      }
      return false;
    });
    dialog = ready ? findSummary() : undefined;
    if (!dialog || location.href !== expectedUrl) {
      if (location.href === expectedUrl) {
        const open = findSummary();
        if (open) await closeSummary(open);
      }
      return null;
    }
  }
  const visibleSpans = dialog?.getElementsByTagName("span") ?? spans;
  const cards = [];
  let last: Element | undefined;
  for (
    let index = 0;
    index < Math.min(visibleSpans.length, spanLimit) && cards.length < maxCards;
    index++
  ) {
    const span = visibleSpans[index]!;
    const id = markerId(span);
    if (!id || seen.has(id)) continue;
    const card = cardElement(span);
    if (!card || (dialog && !dialog.contains(card))) continue;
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
    const links = new Map<
      Element,
      {
        href: string;
        label: string;
        evidence: boolean;
        cta: boolean;
        bodies: string[];
        headlines: string[];
      }
    >();
    for (const anchor of anchors) {
      const href = anchor.getAttribute("href") ?? "";
      if (href && href.length <= 4096 && isShown(anchor, true)) {
        const selector = "[role=button],[data-ad-preview=cta],[data-ad-comet-preview=cta]";
        const action = anchor.matches(selector) ? anchor : anchor.querySelector(selector);
        const label = action && isShown(action, true) ? shownText(action, 160, true) : "";
        const localized =
          label ||
          Array.from(anchor.querySelectorAll("span,div"))
            .slice(0, 40)
            .find(
              (node) =>
                !node.children.length &&
                standard.test(clean((node.textContent ?? "").slice(0, 60))) &&
                isShown(node, true),
            )
            ?.textContent?.trim();
        const anchorLabel = shownText(anchor, 160, true);
        links.set(anchor, {
          href,
          label: localized || anchorLabel,
          evidence: !anchor.closest(copySelector),
          cta: Boolean(localized) || standard.test(anchorLabel),
          bodies: [],
          headlines: [],
        });
      }
    }
    if (!links.size) continue;
    const jointSponsorPairs: [string, string][] = [];
    for (const sponsor of cardSpans) {
      const row = sponsor.parentElement;
      if (sponsor.children.length !== 2 || row?.tagName !== "DIV" || !isShown(sponsor)) continue;
      const first = links.get(sponsor.children[0]!);
      const second = links.get(sponsor.children[1]!);
      if (!first?.label || !second?.label) continue;
      const sharedLabel = `${first.label} with ${second.label}`;
      if (
        sharedLabel.length <= 160 &&
        shownText(sponsor, 180) === sharedLabel &&
        shownText(row, 180) === `${sharedLabel} Sponsored`
      ) {
        jointSponsorPairs.push([first.href, second.href]);
        if (jointSponsorPairs.length > 1) break;
      }
    }
    const bodies: string[] = [];
    const copy = card.querySelectorAll(copySelector);
    for (let field = 0; field < Math.min(copy.length, 20); field++) {
      const element = copy[field]!;
      if (!isShown(element, true) || element.querySelector(copySelector)) continue;
      const text = shownText(element, 1024, true, true);
      if (!text) continue;
      const anchor = element.closest("a[href]");
      if (anchor) links.get(anchor)?.bodies.push(text);
      else if (
        !element.closest(carouselSelector) &&
        !element.closest("[data-ad-preview=cta],[data-ad-comet-preview=cta]") &&
        (!element.closest(nonCopy) || element.matches('div[style*="white-space: pre-wrap"]'))
      )
        bodies.push(text);
    }
    const headings = card.querySelectorAll<HTMLDivElement>(
      'a[href] div[style*="-webkit-line-clamp"]',
    );
    for (let field = 0; field < Math.min(headings.length, 20); field++) {
      const element = headings[field]!;
      if (
        element.style.lineHeight !== "14px" ||
        element.style.maxHeight !== "28px" ||
        element.style.getPropertyValue("-webkit-line-clamp") !== "2" ||
        !isShown(element, true)
      )
        continue;
      const anchor = element.closest("a[href]");
      const text = shownText(element, 256, true, true);
      if (anchor && text) links.get(anchor)?.headlines.push(text);
    }
    let started: string | null = null;
    let ended: string | null = null;
    let active: boolean | undefined;
    for (const element of cardSpans) {
      const label = (element.textContent ?? "").slice(0, 80);
      if (historical && element.closest(copySelector)) continue;
      if (historical && !started && rangeLabel.test(clean(label))) {
        const range = rangeLabel.exec(shownText(element, 80));
        if (range) {
          started = "Started running on " + range[1];
          ended = "Started running on " + range[2];
        }
      }
      if (!started && startedLabel.test(clean(label)) && startedLabel.test(shownText(element, 80)))
        started = clean(label);
      if (
        pageMode &&
        !element.closest(copySelector) &&
        /^(?:Active|Inactive)$/.test(clean(label))
      ) {
        const status = shownText(element, 16);
        if (status === "Inactive") active = false;
        else if (status === "Active" && active !== false) active = true;
      }
      if (started && (!pageMode || active === false)) break;
    }
    const reach = readReach(card);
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
        return [
          { sources: [element.currentSrc, element.getAttribute("src")], area: width * height },
        ];
      })
      .sort((left, right) => right.area - left.area);
    const previews = [
      ...videos.map((element) => element.getAttribute("poster")),
      ...images.flatMap(({ sources }) => sources),
    ]
      .filter((source) => source?.startsWith("https://scontent") && source.length <= 2048)
      .slice(0, 3);
    seen.add(id);
    last = card;
    cards.push({
      id,
      detailAvailable: pageMode && !dialog && Boolean(control(card, "See ad details")),
      versions:
        pageMode && !dialog && (active === true || historical)
          ? summaryGroup(card)?.count
          : undefined,
      links: [...links.values()],
      jointSponsors: jointSponsorPairs.length === 1 ? jointSponsorPairs[0] : undefined,
      bodies,
      carousel: card.querySelector(carouselSelector) !== null,
      started,
      ended,
      active,
      video: videos.length > 0,
      videoSources: videos
        .flatMap((element) => [
          element.currentSrc,
          element.getAttribute("src"),
          element.querySelector("source[src]")?.getAttribute("src"),
        ])
        .filter((source) => source?.startsWith("https://") && source.length <= 2048)
        .slice(0, 4),
      euReach: reach.get("eu"),
      marketReach: reach.get("country"),
      image: images.length > 0,
      previews,
    });
  }
  if (dialog) {
    await closeSummary(dialog);
    if (!cards.some((item) => item.id === summaryId && (historical || item.active === true)))
      return null;
    return {
      url: location.href,
      cards: cards.filter((item) => (historical || item.active === true) && item.id !== summaryId),
    };
  }
  return {
    url: location.href,
    cards,
    advertiserSearch: !!document.querySelector('input[placeholder*="keyword" i]'),
    more: cards.length === maxCards || Boolean(last && scrollable(last)),
    ...pageSignals(),
  };
}

async function advertiserOption(expectedUrl: string, name: string) {
  const input = document.querySelector<HTMLInputElement>('input[placeholder*="keyword" i]');
  if (
    !input ||
    location.href !== expectedUrl ||
    !input.getClientRects().length ||
    input.closest("article,[role=article],[role=dialog]")
  )
    return null;
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (!set) return null;
  input.focus();
  set.call(input, name);
  input.dispatchEvent(new Event("input", { bubbles: true }));
  await new Promise((resolve) => window.setTimeout(resolve, 1400));
  if (location.href !== expectedUrl || input.value !== name || !input.isConnected) return null;
  const ids = new Set(
    Array.from(document.querySelectorAll<HTMLElement>('li[role=option][id^="pageID:"]'))
      .filter(
        (option) =>
          option.getClientRects().length &&
          !option.closest("article,[role=article],[aria-hidden=true]") &&
          option.innerText.split("\n")[0]?.trim() === name,
      )
      .map((option) => option.id.slice(7)),
  );
  return ids.size === 1 ? [...ids][0] : null;
}

const script = readPublicCards.toString();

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
  return `https://${target.hostname}${publicMetaProductPath(target.pathname)}`;
}

function linkedPageId(url: URL) {
  if (url.origin !== META_ORIGIN && url.origin !== "https://facebook.com") return null;
  const numeric = /^\/([1-9]\d{4,23})\/?$/u.exec(url.pathname);
  if (numeric) return numeric[1]!;
  const name =
    url.pathname === "/profile.php"
      ? "id"
      : url.pathname === META_PATH && !url.searchParams.has("id")
        ? "view_all_page_id"
        : null;
  const values = name ? url.searchParams.getAll(name) : [];
  return values.length === 1 && META_PAGE_ID.test(values[0]!) ? values[0]! : null;
}

function pageIdsFrom(values: unknown, profileId: string | null | undefined, pageId: string) {
  const identities = new Set<string>();
  if (Array.isArray(values)) {
    for (const raw of values.slice(0, 20)) {
      const url = safeHttps(raw, META_ORIGIN);
      const id = url && linkedPageId(url);
      if (id && (id !== profileId || id === pageId || url?.pathname === META_PATH))
        identities.add(id);
    }
  }
  return identities;
}

function headerSponsor(value: unknown) {
  if (!Array.isArray(value)) return undefined;
  const sponsors = new Map<string, string>();
  for (const candidate of value.slice(0, 40)) {
    const { href, label } = object(candidate);
    const url = safeHttps(href, META_ORIGIN);
    const key = url && advertiserUrl(url);
    if (key && typeof label === "string" && label.length <= 160) sponsors.set(key, label);
  }
  return sponsors.size === 1 ? sponsors.entries().next().value : undefined;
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

const creativeCopyLimit = 1024;

function publicCopy(value: unknown, maximum: number) {
  return typeof value === "string" && !/\{\{|\}\}/u.test(value)
    ? value.trim().slice(0, maximum).toWellFormed()
    : "";
}

function publicFields(value: unknown, maximum: number) {
  return Array.isArray(value)
    ? value
        .slice(0, 20)
        .map((field) => publicCopy(field, maximum))
        .filter(Boolean)
    : [];
}

function selectCopy(
  bodies: string[],
  previews: { bodies: string[]; headlines: string[] }[],
  canMixCardBody: boolean,
  query: string,
) {
  const terms = query.split(" ");
  const usable = (copy: string) => copy && (!query || words(copy) !== query);
  const matches = (copy: string) => {
    if (!query || !usable(copy)) return false;
    const actual = new Set(words(copy).split(" "));
    return terms.every((term) => actual.has(term));
  };
  const eligible = [
    ...bodies,
    ...previews.flatMap(({ bodies, headlines }) => [...bodies, ...headlines]),
  ];
  const direct = eligible.find(matches);
  if (direct) return { body: direct, matchesCopy: true };
  for (const preview of previews) {
    for (const body of canMixCardBody ? [...bodies, ...preview.bodies] : preview.bodies) {
      if (!usable(body)) continue;
      for (const headline of preview.headlines) {
        if (!usable(headline)) continue;
        const budget = creativeCopyLimit - headline.length - 1;
        const start = `${body.slice(0, budget).toWellFormed()} ${headline}`;
        if (matches(start)) return { body: start, matchesCopy: true };
        if (body.length > budget) {
          const end = `${body.slice(-budget).toWellFormed()} ${headline}`;
          if (matches(end)) return { body: end, matchesCopy: true };
        }
      }
    }
  }
  return { body: eligible.find(usable) ?? "", matchesCopy: false };
}

const cardChrome = new Set([
  "active",
  "ad",
  "ad details",
  "apply now",
  "book now",
  "contact us",
  "get offer",
  "join now",
  "learn more",
  "more info",
  "see details",
  "shop now",
  "sign up",
  "sponsored",
  "visit website",
  "watch now",
]);

function realStartLabel(value: unknown) {
  if (typeof value !== "string") return null;
  const match = STARTED.exec(value);
  if (!match) return null;
  const [, label, rawDay, rawYear] = match;
  const month = MONTHS.findIndex((name) => name === label || name.slice(0, 3) === label);
  const day = Number(rawDay);
  const year = Number(rawYear);
  const leapDay = month === 1 && year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0) ? 1 : 0;
  const maximum = MONTH_LENGTHS[month] ?? 0;
  return year > 0 && day > 0 && day <= maximum + leapDay ? value : null;
}

function deliveryDay(value: unknown) {
  const label = realStartLabel(value);
  if (!label) return null;
  const [, month, day, year] = STARTED.exec(label)!;
  const number = MONTHS.findIndex((name) => name === month || name.slice(0, 3) === month) + 1;
  return year + "-" + String(number).padStart(2, "0") + "-" + day!.padStart(2, "0");
}

function isSubstantiveCopy(copy: string, queryWords: string, advertiserWords: string) {
  const normalized = words(copy);
  return (
    normalized !== queryWords &&
    normalized !== advertiserWords &&
    normalized.split(" ").length >= 2 &&
    /\p{L}/u.test(normalized) &&
    !cardChrome.has(normalized)
  );
}

function cardAdvertiser(advertisers: Map<string, string>, jointSponsors: unknown) {
  if (advertisers.size === 1) return advertisers.entries().next().value;
  if (advertisers.size !== 2 || !Array.isArray(jointSponsors) || jointSponsors.length !== 2)
    return undefined;
  const firstUrl = safeHttps(jointSponsors[0], META_ORIGIN);
  const secondUrl = safeHttps(jointSponsors[1], META_ORIGIN);
  const first = firstUrl ? advertiserUrl(firstUrl) : null;
  const second = secondUrl ? advertiserUrl(secondUrl) : null;
  if (!first || !second || first === second) return undefined;
  const firstName = advertisers.get(first);
  const secondName = advertisers.get(second);
  if (!firstName || !secondName) return undefined;
  const name = `${firstName} with ${secondName}`;
  return name.length <= 160 ? ([first, name] as const) : undefined;
}

function reachAttributes(euReach: unknown, marketReach: unknown) {
  const validReach = (value: unknown): value is number =>
    typeof value === "number" &&
    Number.isSafeInteger(value) &&
    value >= 0 &&
    value <= 1_000_000_000;
  return (
    (validReach(euReach) ? ` data-ad-eu-reach="${euReach}"` : "") +
    (validReach(marketReach) ? ` data-ad-market-reach="${marketReach}"` : "")
  );
}

function appendCards(
  rows: readonly unknown[],
  query: string,
  output: {
    articles: Map<string, string>;
    advertisers: Map<string, string>;
    bytes: number;
    verified: Set<string>;
    beforeRange: number;
    missingEvidence: boolean;
    scopedSponsorUsed: boolean;
    scopeConflict: boolean;
    capped: boolean;
  },
  pageId: string | null,
  excluded: ReadonlySet<string>,
  listedSponsor: [string, string] | undefined,
  startDate?: string,
  endDate?: string,
  activeRange = false,
) {
  const queryWords = words(query);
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
  for (const value of rows.slice(0, MAX_CARDS_PER_SNAPSHOT)) {
    if (output.articles.size >= MAX_AD_DISCOVERY_RESULTS) {
      output.capped = true;
      return;
    }
    const {
      id,
      links,
      jointSponsors,
      text,
      bodies,
      carousel,
      started,
      ended,
      active,
      video,
      videoSources,
      euReach,
      marketReach,
      image,
      previews,
    } = object(value);
    if (
      typeof id !== "string" ||
      !AD_ID.test(id) ||
      output.articles.has(id) ||
      !Array.isArray(links)
    )
      continue;
    const advertisers = new Map<string, string>();
    const destinations = new Set<string>();
    const advertiserIds = new Set<string>();
    let action: { label: string; url: string } | undefined;
    const creativePreviews: { bodies: string[]; headlines: string[] }[] = [];
    for (const item of links.slice(0, 60)) {
      const { href, label, bodies, headlines, evidence, cta } = object(item);
      const url = safeHttps(href, META_ORIGIN);
      if (!url) continue;
      const owner = advertiserUrl(url);
      const observed = evidence === true ? linkedPageId(url) : null;
      if (observed) advertiserIds.add(observed);
      if (owner && typeof label === "string" && label.trim().length >= 2) {
        advertisers.set(owner, label.trim().slice(0, 160));
      }
      const destination = destinationUrl(url);
      if (destination) {
        destinations.add(destination);
        if (
          !action &&
          cta === true &&
          evidence === true &&
          typeof label === "string" &&
          label.trim()
        )
          action = { label: label.trim().slice(0, 160).toWellFormed(), url: destination };
        const preview = {
          bodies: publicFields(bodies, creativeCopyLimit),
          headlines: publicFields(headlines, 256),
        };
        if (preview.bodies.length || preview.headlines.length) creativePreviews.push(preview);
      }
    }
    const sponsor = cardAdvertiser(advertisers, jointSponsors);
    const numericPage = advertiserIds.size === 1 ? advertiserIds.values().next().value : undefined;
    const matchesListing = Boolean(
      listedSponsor &&
      sponsor &&
      advertisers.get(listedSponsor[0]) === listedSponsor[1] &&
      (advertiserIds.size === 0 ||
        numericPage === pageId ||
        (numericPage && linkedPageId(new URL(listedSponsor[0])) === numericPage)) &&
      (startDate !== undefined || active !== false),
    );
    if (pageId && listedSponsor && !matchesListing) {
      output.missingEvidence = true;
      continue;
    }
    const scopedSponsor = Boolean(pageId && numericPage !== pageId && matchesListing);
    const verifiedPage = pageId ? (scopedSponsor ? pageId : numericPage) : undefined;
    if (!sponsor || (pageId && (verifiedPage !== pageId || (!startDate && active === false)))) {
      if (pageId) output.missingEvidence = true;
      continue;
    }
    let dates = "";
    if (startDate && endDate) {
      const first = deliveryDay(started);
      const last = deliveryDay(ended);
      if (activeRange && active === true && !ended && first && first < startDate) {
        output.scopedSponsorUsed ||= scopedSponsor;
        output.beforeRange++;
        continue;
      }
      if (
        !first ||
        first > endDate ||
        (activeRange && active !== true) ||
        typeof active !== "boolean" ||
        (active ? !!ended : !last || last < startDate || last < first)
      ) {
        output.missingEvidence = true;
        continue;
      }
      dates = ' data-ad-first="' + first + '"' + (last ? ' data-ad-last="' + last + '"' : "");
    }
    if (pageId) {
      output.scopedSponsorUsed ||= scopedSponsor;
      output.verified.add(id);
      if (excluded.has(id)) continue;
    }
    const [href, advertiser] = sponsor;
    const date = realStartLabel(started);
    const preview = Array.isArray(previews)
      ? previews
          .slice(0, 3)
          .map((url) => publicAdCreativeImage("meta", url))
          .find(Boolean)
      : null;
    const messageFields = [
      ...publicFields(bodies, creativeCopyLimit),
      publicCopy(text, creativeCopyLimit),
    ].filter(Boolean);
    const advertiserWords = words(advertiser);
    const providerCopy = [
      ...messageFields,
      ...creativePreviews.flatMap(({ bodies, headlines }) => [...bodies, ...headlines]),
    ].find((copy) => isSubstantiveCopy(copy, queryWords, advertiserWords));
    const providerMatch = !domainQuery && Boolean(date && (providerCopy || preview));
    const { body, matchesCopy } = providerMatch
      ? { body: providerCopy ?? "", matchesCopy: false }
      : selectCopy(
          messageFields,
          creativePreviews,
          carousel !== true && creativePreviews.length === 1,
          domainQuery ? "" : queryWords,
        );
    const matchedDestination = [...destinations].some(matchesDestination);
    if (
      !pageId &&
      !matchedDestination &&
      (domainQuery ||
        (!providerMatch && !matchesCopy && !` ${advertiserWords} `.includes(expectedWords)))
    )
      continue;
    const copy = escape(body);
    const dateMarkup = date ? `<p>${date}</p>` : "";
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
    const pageAttributes = verifiedPage ? ` data-ad-page-id="${verifiedPage}"` : "";
    const status =
      pageId && (active === true || startDate) ? ` data-ad-active="${active}"${dates}` : "";
    const videoUrl =
      video === true && Array.isArray(videoSources)
        ? videoSources.slice(0, 4).map(publicMetaVideo).find(Boolean)
        : null;
    const details =
      (videoUrl ? ` data-ad-video="${escape(videoUrl)}"` : "") +
      reachAttributes(euReach, marketReach);
    const actionLink =
      action?.url ?? (destinations.size === 1 ? destinations.values().next().value : undefined);
    const cta =
      (action ? ` data-ad-cta-text="${escape(action.label)}"` : "") +
      (actionLink ? ` data-ad-cta-link="${escape(actionLink)}"` : "");
    const article = `<article${pageAttributes}${status}${cta}${details}><p>Library ID: ${id}</p>${dateMarkup}<a href="${escape(href)}">${escape(advertiser)}</a><p data-ad-preview="message">${copy}</p>${media}${landing}</article>`;
    const bytes = Buffer.byteLength(article);
    if (output.bytes + bytes > MAX_HTML_BYTES - 512) {
      output.capped = true;
      continue;
    }
    output.bytes += bytes;
    output.articles.set(id, article);
    if (!pageId && (!Array.isArray(jointSponsors) || jointSponsors.length === 0))
      output.advertisers.set(id, advertiser);
  }
}

export async function readWorkerMetaAds(
  contents: WebContents,
  params: Record<string, unknown>,
  admittedUrl: string | undefined,
  workerIsCurrent: () => boolean,
) {
  const search = metaSearchQuery(params.url);
  const excludedIds = params.exclude_ids;
  if (
    !search ||
    Object.keys(params).some(
      (key) => key !== "url" && key !== "exclude_ids" && key !== "include_details",
    ) ||
    (params.include_details !== undefined && (!search.pageId || params.include_details !== true)) ||
    (excludedIds !== undefined &&
      (!search.pageId ||
        !Array.isArray(excludedIds) ||
        excludedIds.length > MAX_META_EXCLUDED_IDS ||
        excludedIds.some((id) => typeof id !== "string" || !META_ARCHIVE_ID.test(id)))) ||
    params.url !== admittedUrl ||
    !workerIsCurrent() ||
    contents.isDestroyed() ||
    contents.hostWebContents
  )
    return EMPTY;
  const url = contents.getURL();
  if (!matchesMetaSearch(url, admittedUrl)) return EMPTY;
  const { query, country, pageId, startDate, endDate, activeRange } = search;
  const excluded = new Set<string>(Array.isArray(excludedIds) ? excludedIds : []);
  const isCurrent = () =>
    workerIsCurrent() &&
    !contents.isDestroyed() &&
    !contents.hostWebContents &&
    contents.getURL() === url;
  const abort = new AbortController();
  const output = {
    articles: new Map<string, string>(),
    advertisers: new Map<string, string>(),
    bytes: 0,
    verified: new Set<string>(),
    beforeRange: 0,
    missingEvidence: false,
    scopedSponsorUsed: false,
    scopeConflict: false,
    capped: false,
  };
  let invalidated = false;
  let headerVerified = false;
  let listedSponsor: [string, string] | undefined;
  let empty = false;
  let ended = false;
  let crossedBoundary = false;
  let reportedTotal: number | undefined;
  let exactTotal = false;
  let stop: "timeout" | "repeated" = "timeout";
  const finish = () => {
    if (invalidated || !isCurrent() || (output.scopedSponsorUsed && output.scopeConflict))
      return EMPTY;
    const cards = [...output.articles.values()].join("");
    if (!pageId && !cards && !empty) return EMPTY;
    const hasPage = pageId
      ? headerVerified || crossedBoundary || output.verified.size > 0
      : Boolean(cards || empty);
    const verified = pageId ? output.verified : output.articles;
    const capped = output.capped || output.articles.size >= MAX_AD_DISCOVERY_RESULTS;
    const knownIds = new Set([...excluded, ...output.articles.keys()]);
    const exhausted =
      !capped &&
      !output.beforeRange &&
      !output.missingEvidence &&
      exactTotal &&
      reportedTotal === knownIds.size &&
      reportedTotal === verified.size &&
      [...knownIds].every((id) => verified.has(id)) &&
      ((empty && (!pageId || headerVerified) && reportedTotal === 0) ||
        (ended && reportedTotal > 0));
    const coverage = capped
      ? "truncated"
      : exhausted
        ? "complete"
        : hasPage
          ? "partial"
          : "unverified";
    const reason = capped
      ? "limit"
      : exhausted || crossedBoundary
        ? "exhausted"
        : hasPage
          ? stop
          : "unverified";
    const hasMore =
      capped ||
      (!crossedBoundary &&
        !exhausted &&
        reportedTotal !== undefined &&
        reportedTotal > verified.size);
    const total =
      hasPage && reportedTotal !== undefined ? ` data-ad-reported-total="${reportedTotal}"` : "";
    return {
      html: `<main ${pageId ? `data-ad-scope-page="${pageId}"` : 'data-ad-scope-keyword="true"'} data-ad-scope-country="${country}" data-ad-coverage="${coverage}" data-ad-stop="${reason}" data-ad-has-more="${hasMore}"${total}>${cards}</main>`,
    };
  };
  const detached = () => {
    invalidated = true;
    abort.abort();
  };
  const navigated = (event: Electron.Event<Electron.WebContentsDidStartNavigationEventParams>) => {
    if (event.isMainFrame) detached();
  };
  const deadlineReached = () => {
    stop = "timeout";
    abort.abort();
  };
  const readBudget = pageId ? META_PAGE_DOM_READ_TIMEOUT_MS : META_AD_DOM_READ_TIMEOUT_MS;
  const maxSnapshots = pageId ? MAX_PAGE_SNAPSHOTS : MAX_SNAPSHOTS;
  const scrollBudget = AbortSignal.timeout(readBudget - READ_RESERVE_MS);
  const timeout = AbortSignal.timeout(readBudget);
  timeout.addEventListener("abort", deadlineReached, { once: true });
  contents.on("did-start-navigation", navigated);
  contents.once("destroyed", detached);
  contents.once("render-process-gone", detached);
  try {
    return await Promise.race([
      new Promise<{ html: string }>((resolve) =>
        abort.signal.addEventListener("abort", () => resolve(finish()), { once: true }),
      ),
      (async () => {
        const seen = new Set<string>();
        const groups: { id: string; versions: number }[] = [];
        const attemptedGroups = new Set<string>();
        const collectGroups = async (count: number) => {
          if (!pageId || output.scopeConflict || !groups.length || attemptedGroups.size >= 40)
            return;
          let priorVariants = Array.from(excluded).filter((id) => !seen.has(id)).length;
          let cursor = 0;
          while (cursor < groups.length && priorVariants >= groups[cursor]!.versions - 1) {
            priorVariants -= groups[cursor]!.versions - 1;
            cursor++;
          }
          const ordered = groups.slice(cursor);
          if (count === 40) ordered.push(...groups.slice(0, cursor));
          const pending = ordered.filter((group) => !attemptedGroups.has(group.id));
          for (const { id } of pending.slice(0, Math.min(count, 40 - attemptedGroups.size))) {
            if (
              abort.signal.aborted ||
              !isCurrent() ||
              output.capped ||
              output.articles.size >= MAX_AD_DISCOVERY_RESULTS
            )
              break;
            attemptedGroups.add(id);
            const args = JSON.stringify([
              url,
              MAX_CARDS_PER_SNAPSHOT,
              [...excluded].filter((other) => other !== id),
              null,
              SCROLL_WAIT_MS,
              true,
              id,
            ]);
            const raw: unknown = await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
              { code: `(${script})(...${args})` },
            ]);
            if (abort.signal.aborted || !isCurrent()) return;
            const summary = object(raw);
            if (summary.url !== url || !Array.isArray(summary.cards)) {
              output.missingEvidence = true;
              continue;
            }
            appendCards(
              summary.cards,
              "",
              output,
              pageId,
              excluded,
              listedSponsor,
              startDate,
              endDate,
              activeRange,
            );
          }
        };
        let lastId: string | undefined;
        let attemptedDetails = false;
        let advertiserSearch = false;
        for (let index = 0; index < maxSnapshots; index++) {
          if (abort.signal.aborted || !isCurrent()) return finish();
          if (index && scrollBudget.aborted) break;
          const args = JSON.stringify([
            url,
            MAX_CARDS_PER_SNAPSHOT,
            [...seen],
            lastId,
            pageId ? 3_000 : SCROLL_WAIT_MS,
            Boolean(pageId),
          ]);
          const result: unknown = await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
            { code: `(${script})(...${args})` },
          ]);
          if (abort.signal.aborted || !isCurrent()) return finish();
          const snapshot = object(result);
          if (snapshot.url !== url) return EMPTY;
          advertiserSearch ||= snapshot.advertiserSearch === true;
          if (pageId) {
            const sponsor = headerSponsor(snapshot.headingSponsors);
            const profileId = sponsor && linkedPageId(new URL(sponsor[0]));
            const headerIds = pageIdsFrom(snapshot.headerLinks, profileId, pageId);
            if (headerIds.size > 1 || (headerIds.size === 1 && !headerIds.has(pageId)))
              return EMPTY;
            headerVerified ||= headerIds.has(pageId);
            if (
              snapshot.suggestions === true ||
              (listedSponsor &&
                sponsor &&
                (listedSponsor[0] !== sponsor[0] || listedSponsor[1] !== sponsor[1]))
            )
              output.scopeConflict = true;
            listedSponsor ??= sponsor;
            if (
              snapshot.explicitEmpty === true &&
              listedSponsor &&
              !output.scopeConflict &&
              !seen.size &&
              !excluded.size &&
              reportedTotal === undefined &&
              snapshot.reportedTotal === undefined
            ) {
              headerVerified = true;
              reportedTotal = 0;
              exactTotal = true;
              empty = true;
            }
          } else if (
            (snapshot.empty === true || snapshot.explicitEmpty === true) &&
            !seen.size &&
            !snapshot.reportedTotal
          ) {
            empty = true;
            reportedTotal = 0;
            exactTotal = true;
          }
          empty ||= snapshot.empty === true;
          ended ||= snapshot.ended === true;
          const total = snapshot.reportedTotal;
          if (
            typeof total === "number" &&
            Number.isSafeInteger(total) &&
            total >= 0 &&
            total <= 1_000_000_000
          ) {
            exactTotal =
              snapshot.exactTotal === true &&
              (reportedTotal === undefined || reportedTotal === total);
            reportedTotal = total;
          }

          if (!Array.isArray(snapshot.cards)) break;
          const cards = snapshot.cards.slice(0, MAX_CARDS_PER_SNAPSHOT).filter((card) => {
            const { id } = object(card);
            if (typeof id !== "string" || !AD_ID.test(id) || seen.has(id)) return false;
            seen.add(id);
            lastId = id;
            return true;
          });
          if (!cards.length) {
            stop = "repeated";
            break;
          }
          const before = output.beforeRange;
          appendCards(
            cards,
            query ?? "",
            output,
            pageId,
            excluded,
            listedSponsor,
            startDate,
            endDate,
            activeRange,
          );
          if (
            activeRange &&
            output.beforeRange - before === cards.length &&
            !output.scopeConflict
          ) {
            crossedBoundary = true;
            break;
          }
          if (pageId) {
            for (const card of cards) {
              const { id, versions } = object(card);
              if (
                typeof versions === "number" &&
                Number.isSafeInteger(versions) &&
                versions > 1 &&
                typeof id === "string" &&
                output.verified.has(id)
              )
                groups.push({ id, versions });
            }
          }
          if (
            pageId &&
            params.include_details &&
            !attemptedDetails &&
            !output.scopeConflict &&
            !scrollBudget.aborted &&
            isCurrent()
          ) {
            const candidates = cards.flatMap((card) => {
              const { id, detailAvailable } = object(card);
              if (detailAvailable !== true || typeof id !== "string") return [];
              const html = output.articles.get(id);
              return html &&
                !html.includes("data-ad-eu-reach=") &&
                !html.includes("data-ad-market-reach=")
                ? [id]
                : [];
            });
            if (candidates.length) {
              attemptedDetails = true;
              const args = JSON.stringify([url, 1, [], null, 3000, true, null, candidates]);
              const raw: unknown = await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
                { code: `(${script})(...${args})` },
              ]);
              if (abort.signal.aborted || !isCurrent()) return finish();
              const detail = object(raw);
              const breakdown = metaReachBreakdown(detail.ages);
              const attributes =
                reachAttributes(detail.euReach, breakdown?.total ?? detail.marketReach) +
                (breakdown && typeof detail.ages === "string"
                  ? ` data-ad-market="${country}" data-ad-ages="${escape(detail.ages)}"`
                  : "");
              const id =
                typeof detail.id === "string" && candidates.includes(detail.id)
                  ? detail.id
                  : undefined;
              const article = id && output.articles.get(id);
              if (
                id &&
                article &&
                detail.url === url &&
                attributes &&
                output.bytes + Buffer.byteLength(attributes) <= MAX_HTML_BYTES - 512
              ) {
                output.articles.set(id, article.replace("<article", "<article" + attributes));
                output.bytes += Buffer.byteLength(attributes);
              }
            }
          }
          await collectGroups(2);
          if (abort.signal.aborted || !isCurrent()) return finish();
          if (snapshot.more !== true) stop = "repeated";
          if (
            snapshot.more !== true ||
            output.capped ||
            output.articles.size >= MAX_AD_DISCOVERY_RESULTS
          )
            break;
        }
        await collectGroups(40);
        if (!pageId && advertiserSearch && !scrollBudget.aborted && isCurrent()) {
          const names = new Set(output.advertisers.values());
          const name =
            [...names].find((value) => value.toLowerCase() === query?.toLowerCase()) ??
            names.values().next().value;
          if (name && QUERY.test(name)) {
            const args = JSON.stringify([url, name]);
            const id: unknown = await contents.executeJavaScriptInIsolatedWorld(WORLD_ID, [
              { code: `(${advertiserOption.toString()})(...${args})` },
            ]);
            if (
              typeof id === "string" &&
              META_PAGE_ID.test(id) &&
              isCurrent() &&
              !abort.signal.aborted
            ) {
              const attribute = ' data-ad-page-id="' + id + '"';
              for (const [key, label] of output.advertisers) {
                if (label !== name || output.bytes + attribute.length > MAX_HTML_BYTES - 512)
                  continue;
                output.articles.set(
                  key,
                  output.articles.get(key)!.replace("<article", "<article" + attribute),
                );
                output.bytes += attribute.length;
              }
            }
          }
        }
        return finish();
      })(),
    ]);
  } catch {
    return finish();
  } finally {
    timeout.removeEventListener("abort", deadlineReached);
    contents.off("did-start-navigation", navigated);
    contents.off("destroyed", detached);
    contents.off("render-process-gone", detached);
  }
}
