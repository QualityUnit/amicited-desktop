import { publicAdCreativeImage } from "@amicited/cloud-client/adLibrary";
import { isAdCountry } from "@amicited/cloud-client/adCountry";
import { parse, parseFragment, type DefaultTreeAdapterTypes as Html } from "parse5";

import { isAdAccessDenied } from "./AdBrowser.ts";

import {
  ad,
  field,
  incomplete,
  parseHttps,
  target,
  validTerm,
  words,
  type ProviderRequest,
} from "./AdProviderData.ts";
import { linkedinDelivery } from "./LinkedInDelivery.ts";
import { MAX_AD_DISCOVERY_RESULTS, type AdRecord } from "./WorkerProtocol.ts";

const linkedinOrigin = "https://www.linkedin.com";
const linkedinSearchPath = "/ad-library/search";
const linkedinDetail = /^\/ad-library\/detail\/([1-9]\d{0,19})$/;
const linkedinCardLabel = /^(.+), ([^,]{1,64}), View details$/i;
const ignoredTags = new Set(["script", "style", "template", "noscript", "iframe"]);
const MAX_LINKEDIN_DETAILS = 24;
const MAX_LINKEDIN_COPY = 4096;
type LinkedinFilter = "accountOwner" | "keyword";

const linkedinSearch = (filter: LinkedinFilter, term: string, country?: string) =>
  target(linkedinOrigin, linkedinSearchPath, {
    [filter]: term,
    ...(country ? { countries: country } : {}),
  });

export function isMarketAdRequestAllowed(
  platform: string,
  url: string,
  body?: object,
  country?: string,
): boolean {
  if (
    platform !== "linkedin" ||
    body !== undefined ||
    (country !== undefined && !isAdCountry(country))
  )
    return false;
  const parsed = parseHttps(url);
  if (parsed?.origin === linkedinOrigin && linkedinDetail.test(parsed.pathname))
    return url === target(linkedinOrigin, parsed.pathname);
  return (["accountOwner", "keyword"] as const).some((filter) => {
    const term = parsed?.searchParams.get(filter);
    return validTerm(term) && url === linkedinSearch(filter, term, country);
  });
}

export const attribute = (element: Html.Element, name: string) =>
  element.attrs.find((attribute) => attribute.name === name)?.value;
export const hasClass = (element: Html.Element, name: string) =>
  (attribute(element, "class") ?? "").split(/\s+/).includes(name);

export function* visibleNodes(root: Html.Node, includeAriaHidden = false): Generator<Html.Node> {
  const pending = [root];
  while (pending.length) {
    const node = pending.pop()!;
    if (
      "tagName" in node &&
      (ignoredTags.has(node.tagName) ||
        attribute(node, "hidden") !== undefined ||
        (!includeAriaHidden && attribute(node, "aria-hidden") === "true") ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(attribute(node, "style") ?? ""))
    )
      continue;
    yield node;
    if ("childNodes" in node) {
      for (let index = node.childNodes.length - 1; index >= 0; index--)
        pending.push(node.childNodes[index]!);
    }
  }
}

function rawNodeText(root: Html.Node, limit: number) {
  const text: string[] = [];
  let length = 0;
  for (const node of visibleNodes(root)) {
    if (node.nodeName !== "#text" || !("value" in node)) continue;
    const remaining = limit * 2 - length;
    if (remaining <= 0) break;
    const part = node.value.slice(0, remaining);
    text.push(part);
    length += part.length;
  }
  return text.join(" ");
}

export function nodeText(root: Html.Node, limit: number) {
  return field(rawNodeText(root, limit), limit);
}

const disallowedControl = /[^\u200c\u200d]/u;
const control = /[\p{Cc}\p{Cf}\p{Cs}]/u;
const markup = /<\/?[a-z][a-z0-9:-]*(?=[\s/>]|$)|<!|<\?/i;
const scriptUrl = /^\s*(?:java|vb)script\s*:/i;

function decodeTextReferences(value: string) {
  if (!value.includes("&")) return value;
  const [node] = parseFragment(value.replaceAll("<", "&lt;")).childNodes;
  return node && "value" in node ? node.value : "";
}

function linkedinField(value: unknown, limit: number) {
  if (typeof value !== "string") return "";
  const cleaned = field(
    value
      .replace(/\p{White_Space}+/gu, " ")
      .replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, (char) => (disallowedControl.test(char) ? "" : char)),
    limit,
  );
  const decoded = decodeTextReferences(decodeTextReferences(cleaned)).normalize("NFKC");
  if (
    control.test(decoded.replace(/[\u200c\u200d]/gu, "")) ||
    markup.test(decoded) ||
    scriptUrl.test(decoded)
  )
    return null;
  return cleaned;
}

function linkedinImage(preview: Html.Element) {
  for (const node of visibleNodes(preview, true)) {
    if (
      "tagName" in node &&
      node.tagName === "img" &&
      hasClass(node, "ad-preview__dynamic-dimensions-image")
    ) {
      const delayed = publicAdCreativeImage("linkedin", attribute(node, "data-delayed-url"));
      const image = delayed ?? publicAdCreativeImage("linkedin", attribute(node, "src"));
      if (image) return image;
    }
  }
  return null;
}

function elements(root: Html.Node, includeAriaHidden = false) {
  return [...visibleNodes(root, includeAriaHidden)].filter(
    (node): node is Html.Element => "tagName" in node,
  );
}

function linkedinCopy(preview: Html.Element) {
  const nodes = elements(preview, true);
  const article = nodes.find(
    (node) =>
      attribute(node, "data-tracking-control-name") === "ad_library_ad_preview_article_content",
  );
  const titles = [
    ...nodes.filter((node) => node.tagName === "h2"),
    ...(article
      ? elements(article).filter(
          (node) => node.tagName === "span" && hasClass(node, "font-semibold"),
        )
      : []),
    ...nodes.filter(
      (node) =>
        attribute(node, "data-tracking-control-name") ===
        "ad_library_ad_preview_carousel_item_title",
    ),
  ];
  const title = titles
    .map((node) => linkedinField(rawNodeText(node, 256), 256))
    .find((value) => value !== "");
  if (title === null) return null;
  const commentary = nodes.find((node) => hasClass(node, "commentary__content"));
  const text = commentary
    ? linkedinField(rawNodeText(commentary, MAX_LINKEDIN_COPY), MAX_LINKEDIN_COPY)
    : "";
  if (text === null) return null;
  return { title: title ?? "", text, image_url: linkedinImage(preview) };
}

function linkedinCreative(card: Html.Element, country?: string) {
  const previews = elements(card).filter((node) => hasClass(node, "base-ad-preview-card"));
  if (previews.length !== 1) return null;
  const preview = previews[0]!;
  const detail = elements(preview).filter(
    (node) =>
      node.tagName === "a" &&
      attribute(node, "data-tracking-control-name") === "ad_library_view_ad_detail",
  );
  if (detail.length !== 1) return null;
  const label = linkedinCardLabel.exec(field(attribute(preview, "aria-label"), 512));
  const advertiser = linkedinField(label?.[1], 256);
  const format = linkedinField(label?.[2], 64);
  const link = parseHttps(attribute(detail[0]!, "href"), linkedinOrigin);
  const creative = link?.origin === linkedinOrigin ? linkedinDetail.exec(link.pathname) : null;
  if (!creative || !advertiser || !format) return null;
  const copy = linkedinCopy(preview);
  if (!copy) return null;
  return {
    ...copy,
    advertiser,
    format,
    ad_id: creative[1]!,
    country: country ?? null,
    source_url: target(linkedinOrigin, creative[0]),
  };
}

async function linkedinPage(
  request: ProviderRequest,
  term: string,
  filter: LinkedinFilter,
  country?: string,
) {
  const raw = await request(linkedinSearch(filter, term, country));
  if (raw.length > 1_500_000) return incomplete();
  const document = parse(raw);
  const results = new Map<string, NonNullable<ReturnType<typeof linkedinCreative>>>();
  let cards = false;
  let discarded = false;
  let search: Html.Element | undefined;
  let empty = false;
  for (const node of visibleNodes(document)) {
    if (!("tagName" in node)) continue;
    if (node.tagName === "form" && attribute(node, "action") === linkedinSearchPath) search = node;
    if (["h1", "h2", "h3"].includes(node.tagName) && /^No results found$/i.test(nodeText(node, 80)))
      empty = true;
    if (!hasClass(node, "ad-preview")) continue;
    cards = true;
    if (results.size >= MAX_AD_DISCOVERY_RESULTS) continue;
    const creative = linkedinCreative(node, country);
    if (creative) results.set(creative.ad_id, creative);
    else discarded = true;
  }
  if (!search || (!cards && !empty)) return incomplete();
  const controls = elements(search, true).filter((node) => node.tagName === "input");
  if (country) {
    const selected = new Set(
      controls
        .filter(
          (node) =>
            attribute(node, "name") === "countries" && attribute(node, "checked") !== undefined,
        )
        .map((node) => attribute(node, "value")),
    );
    if (selected.size !== 1 || !selected.has(country)) return incomplete();
  }
  const nativeKeyword =
    filter === "keyword" &&
    controls.some(
      (node) => attribute(node, "name") === "keyword" && attribute(node, "value") === term,
    ) &&
    canonicalLinkedinPage(document) === linkedinSearch(filter, term, country);
  return { candidates: [...results.values()], empty: empty && !cards, nativeKeyword, discarded };
}

function canonicalLinkedinPage(document: Html.Document) {
  const canonicals = elements(document).filter(
    (node) => node.tagName === "link" && attribute(node, "rel") === "canonical",
  );
  return canonicals.length === 1
    ? parseHttps(attribute(canonicals[0]!, "href"), linkedinOrigin)?.href
    : undefined;
}

function linkedinDetailCopy(raw: string, url: string) {
  if (raw.length > 1_500_000) return null;
  const document = parse(raw);
  if (canonicalLinkedinPage(document) !== url) return null;
  const main = elements(document).filter((node) => node.tagName === "main");
  if (main.length !== 1) return null;
  const previews = elements(main[0]!).filter((node) => hasClass(node, "base-ad-preview-card"));
  if (previews.length !== 1) return null;
  const preview = previews[0]!;
  const excluded = new Set(elements(preview));
  const evidence = elements(main[0]!).filter((node) => !excluded.has(node));
  const copy = linkedinCopy(preview);
  return (
    copy && {
      ...copy,
      delivery: linkedinDelivery(
        evidence,
        (node, limit) => linkedinField(rawNodeText(node, limit), limit) ?? "",
      ),
    }
  );
}

export async function linkedin(
  request: ProviderRequest,
  term: string,
  domain: string | null,
  country?: string,
  onDiscard?: () => void,
): Promise<AdRecord[]> {
  if (domain || (country !== undefined && !isAdCountry(country))) return incomplete();
  const terms = words(term).split(" ");
  let remaining = MAX_LINKEDIN_DETAILS;
  let denied = false;
  const detailDeadline = performance.now() + 25_000;
  const findAds = async (filter: LinkedinFilter) => {
    const { candidates, empty, nativeKeyword, discarded } = await linkedinPage(
      request,
      term,
      filter,
      country,
    );
    if (discarded) onDiscard?.();
    const ads: AdRecord[] = [];
    const matches = (value: string) => {
      const fieldWords = new Set(words(value).split(" "));
      return terms.every((part) => fieldWords.has(part));
    };
    let retryUrl: string | undefined;
    for (const candidate of candidates) {
      let { title, text, image_url } = candidate;
      const advertiserMatches = matches(candidate.advertiser);
      if (filter === "accountOwner" && !advertiserMatches) continue;
      let delivery = {};
      if (remaining > 0 && !denied && performance.now() < detailDeadline) {
        remaining--;
        try {
          const detail = linkedinDetailCopy(
            await request(candidate.source_url, undefined, detailDeadline),
            candidate.source_url,
          );
          delivery = detail?.delivery ?? {};
          title = detail?.title || title;
          text = detail?.text || text;
          image_url = detail?.image_url ?? image_url;
        } catch (error) {
          denied = isAdAccessDenied(error);
          if (error instanceof Error && error.name === "TimeoutError")
            retryUrl ??= candidate.source_url;
        }
      }
      if (!nativeKeyword && !advertiserMatches && !matches(title) && !matches(text)) continue;
      ads.push(
        ad({
          ...candidate,
          ...delivery,
          platform: "linkedin",
          title: title || candidate.advertiser,
          text: text || null,
          image_url,
        }),
      );
    }
    if (
      retryUrl &&
      !denied &&
      (remaining > 0 || filter === "keyword") &&
      performance.now() < detailDeadline
    ) {
      const index = ads.findIndex((item) => item.source_url === retryUrl);
      const original = ads[index];
      if (original) {
        const detail = await request(retryUrl, undefined, detailDeadline)
          .then((raw) => linkedinDetailCopy(raw, original.source_url))
          .catch(() => null);
        if (detail)
          ads[index] = {
            ...original,
            ...detail.delivery,
            title: detail.title || original.title,
            text: detail.text || original.text || null,
            image_url: detail.image_url ?? original.image_url ?? null,
          };
      }
    }
    return { ads, empty };
  };
  const keyword = await findAds("keyword");
  if (keyword.ads.length) return keyword.ads;
  if (denied) return incomplete();
  const advertiser = await findAds("accountOwner");
  if (advertiser.ads.length || keyword.empty) {
    return advertiser.ads;
  }
  return incomplete();
}
