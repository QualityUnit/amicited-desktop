import { publicAdCreativeImage } from "@amicited/cloud-client/adLibrary";
import { parse, type DefaultTreeAdapterTypes as Html } from "parse5";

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
import { MAX_AD_DISCOVERY_RESULTS, type AdRecord } from "./WorkerProtocol.ts";

const linkedinOrigin = "https://www.linkedin.com";
const linkedinSearchPath = "/ad-library/search";
const linkedinDetail = /^\/ad-library\/detail\/([1-9]\d{0,19})$/;
const linkedinCardLabel = /^(.+), ([^,]{1,64}), View details$/i;
const ignoredTags = new Set(["script", "style", "template", "noscript", "iframe"]);

const linkedinSearch = (filter: "accountOwner" | "keyword", term: string) =>
  target(linkedinOrigin, linkedinSearchPath, { [filter]: term });

export function isMarketAdRequestAllowed(platform: string, url: string, body?: object): boolean {
  if (platform !== "linkedin" || body !== undefined) return false;
  const parsed = parseHttps(url);
  return (["accountOwner", "keyword"] as const).some((filter) => {
    const term = parsed?.searchParams.get(filter);
    return validTerm(term) && url === linkedinSearch(filter, term);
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

export function nodeText(root: Html.Node, limit: number) {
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
  return field(text.join(" "), limit);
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

function linkedinCreative(card: Html.Element, terms: readonly string[], keyword: boolean) {
  const nodes = [...visibleNodes(card)].filter((node): node is Html.Element => "tagName" in node);
  const preview = nodes.find((node) => hasClass(node, "base-ad-preview-card"));
  const detail = nodes.filter(
    (node) =>
      node.tagName === "a" &&
      attribute(node, "data-tracking-control-name") === "ad_library_view_ad_detail",
  );
  if (!preview || detail.length !== 1) return null;
  const label = linkedinCardLabel.exec(field(attribute(preview, "aria-label"), 512));
  const advertiser = field(label?.[1]);
  const format = field(label?.[2], 64);
  const link = parseHttps(attribute(detail[0]!, "href"), linkedinOrigin);
  const creative = link?.origin === linkedinOrigin ? linkedinDetail.exec(link.pathname) : null;
  if (!creative || !advertiser || !format) return null;
  const headline = nodes.find((node) => node.tagName === "h2");
  const copy = nodes.find((node) => hasClass(node, "commentary__content"));
  const title = headline ? nodeText(headline, 256) : "";
  const text = copy ? nodeText(copy, 1024) : "";
  const fields = keyword ? [advertiser, title, text] : [advertiser];
  const matches = fields.some((value) => {
    const fieldWords = new Set(words(value).split(" "));
    return terms.every((term) => fieldWords.has(term));
  });
  if (!matches) return null;
  return ad({
    platform: "linkedin",
    ad_id: creative[1]!,
    advertiser,
    title: title || `${advertiser} ${format}`.slice(0, 256),
    text: text || null,
    format,
    source_url: target(linkedinOrigin, creative[0]),
    image_url: linkedinImage(preview),
  });
}

async function linkedinPage(
  request: ProviderRequest,
  term: string,
  filter: "accountOwner" | "keyword",
) {
  const raw = await request(linkedinSearch(filter, term));
  if (raw.length > 1_500_000) return incomplete();
  const terms = words(term).split(" ");
  const results = new Map<string, AdRecord>();
  let cards = false;
  let search = false;
  let empty = false;
  for (const node of visibleNodes(parse(raw))) {
    if (!("tagName" in node)) continue;
    if (node.tagName === "form" && attribute(node, "action") === linkedinSearchPath) search = true;
    if (["h1", "h2", "h3"].includes(node.tagName) && /^No results found$/i.test(nodeText(node, 80)))
      empty = true;
    if (!hasClass(node, "ad-preview")) continue;
    cards = true;
    if (results.size >= MAX_AD_DISCOVERY_RESULTS) continue;
    const creative = linkedinCreative(node, terms, filter === "keyword");
    if (creative) results.set(creative.ad_id, creative);
  }
  if (!search || (!cards && !empty)) return incomplete();
  return { ads: [...results.values()], empty: empty && !cards };
}

export async function linkedin(
  request: ProviderRequest,
  term: string,
  domain: string | null,
): Promise<AdRecord[]> {
  if (domain) return incomplete();
  const { ads } = await linkedinPage(request, term, "accountOwner");
  const keywords = await linkedinPage(request, term, "keyword").catch((error: unknown) => {
    if (!ads.length) throw error;
    return undefined;
  });
  const combined = new Map(ads.map((creative) => [creative.ad_id, creative]));
  for (const creative of keywords?.ads ?? []) {
    if (!combined.has(creative.ad_id)) combined.set(creative.ad_id, creative);
  }
  return combined.size || keywords?.empty
    ? [...combined.values()].slice(0, MAX_AD_DISCOVERY_RESULTS)
    : incomplete();
}
