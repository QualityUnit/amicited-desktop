import { parse } from "parse5";

import {
  ad,
  field,
  incomplete,
  matchesName,
  target,
  validTerm,
  type ProviderRequest,
} from "./AdProviderData.ts";
import { hasClass, nodeText, visibleNodes, attribute } from "./AdProvidersMarket.ts";
import { MAX_AD_DISCOVERY_RESULTS, type AdRecord } from "./WorkerProtocol.ts";

const origin = "https://ads.x.com";
const searchPath = "/ads-repository";
const detailPath = /^\/ads-repository\/ads\/([1-9][0-9]{0,23})$/;
const handle = /^@[A-Za-z0-9_]{1,15}$/;
const libraryId = /^[1-9][0-9]{0,23}$/;
const searchUrl = (term: string) => target(origin, searchPath, { q: term });

export const validXTerm = (term: string) => handle.test(term) || validTerm(term);

export function isXAdRequestAllowed(url: string, body?: object): boolean {
  const term = URL.parse(url)?.searchParams.get("q");
  return body === undefined && Boolean(term && validXTerm(term) && url === searchUrl(term));
}

export async function xAds(request: ProviderRequest, term: string, domain: string | null) {
  if (domain) return incomplete();
  const raw = await request(searchUrl(term));
  if (raw.length > 1_500_000) return incomplete();
  const creatives = new Map<string, AdRecord>();
  const document = [...visibleNodes(parse(raw))];
  const elements = document.filter((node) => "tagName" in node);
  const hasSearch = elements.some(
    (node) => node.tagName === "input" && attribute(node, "placeholder")?.includes("Library ID"),
  );
  if (!hasSearch) return incomplete();

  for (const card of elements) {
    if (card.tagName !== "article" || !hasClass(card, "cursor-pointer")) continue;
    const nodes = [...visibleNodes(card)].filter((node) => "tagName" in node);
    const detail = nodes.find(
      (node) => node.tagName === "a" && detailPath.test(attribute(node, "href") ?? ""),
    );
    if (!detail) continue;
    const path = attribute(detail, "href")!;
    const id = detailPath.exec(path)![1]!;
    if (
      !nodes.some(
        (node) =>
          node.tagName === "div" &&
          hasClass(node, "text-subtext2") &&
          nodeText(node, 50) === `Library ID: ${id}`,
      )
    )
      continue;
    const post = nodes.find((node) => hasClass(node, "x-post-surface"));
    if (!post) continue;
    const postNodes = [...visibleNodes(post)].filter((node) => "tagName" in node);
    const advertiserNode = postNodes.find(
      (node) =>
        hasClass(node, "font-chirp") &&
        hasClass(node, "font-bold") &&
        hasClass(node, "line-clamp-1"),
    );
    const advertiser = advertiserNode && nodeText(advertiserNode, 256);
    if (!advertiser) continue;
    const account = postNodes
      .filter((node) => hasClass(node, "font-chirp"))
      .map((node) => nodeText(node, 18))
      .find((value) => handle.test(value));
    const copy = postNodes.find(
      (node) => attribute(node, "dir") === "auto" && hasClass(node, "whitespace-pre-wrap"),
    );
    const text = copy ? nodeText(copy, 1024) : "";
    const matches = libraryId.test(term)
      ? term === id
      : handle.test(term)
        ? account?.toLowerCase() === term.toLowerCase()
        : matchesName(advertiser, term) || matchesName(text, term);
    if (!matches) continue;
    creatives.set(
      id,
      ad({
        platform: "x",
        ad_id: id,
        advertiser,
        title: field(text) || advertiser,
        text: text || null,
        format: "X ad",
        source_url: target(origin, path),
      }),
    );
    if (creatives.size >= MAX_AD_DISCOVERY_RESULTS) break;
  }
  return creatives.size ? [...creatives.values()] : incomplete();
}
