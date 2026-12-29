// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Pin the Node socket to the checked addresses and interpret HTTP-date retry headers.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import * as Effect from "effect/Effect";
import { getDomain, parse as parseDomain } from "tldts";

import { checkedAddresses, pinnedLookup } from "@amicited/tools/public-address";
import { defaultTreeAdapter, parse, type DefaultTreeAdapterTypes as Html } from "parse5";

import {
  PARTNER_SCAN_MAX_BYTES,
  PARTNER_SCAN_MAX_ROWS,
  type PartnerScanInput,
  type PartnerScanResult,
} from "./WorkerProtocol.ts";
import { paceWorkerTransfer, type TransferBudget } from "./WorkerTransport.ts";

const DOMAIN_INTERVAL_MS = 15_000;
const nextRequest = new Map<string, number>();

async function waitForDomain(url: URL, signal: AbortSignal) {
  const domain = siteDomain(url);
  for (;;) {
    signal.throwIfAborted();
    const now = performance.now();
    for (const [key, until] of nextRequest) {
      if (until > now) break;
      nextRequest.delete(key);
    }
    const until = nextRequest.get(domain);
    if (until === undefined) {
      nextRequest.set(domain, now + DOMAIN_INTERVAL_MS);
      return;
    }
    await Effect.runPromise(Effect.sleep(Math.ceil(until - now)), { signal });
  }
}

const MAX_ELEMENTS = 100_000;
const MAX_RETRY_SECONDS = 604_800;
const HTTP_DATE = /^[A-Z][a-z]{2}, \d{2} [A-Z][a-z]{2} \d{4} \d{2}:\d{2}:\d{2} GMT$/;
const ETAG = /^(?:W\/)?"[\x21\x23-\x7e]*"$/;
const DENIED_STATUS = new Set([401, 403, 407, 429, 451]);
const PLACEMENTS = new Set(["main", "nav", "header", "footer", "aside"] as const);
type Link = PartnerScanResult["links"][number];

const bareHost = (url: URL) => url.hostname.replace(/\.$/, "");
const siteDomain = (url: URL) => getDomain(url.hostname) ?? bareHost(url);
const dnsLabel = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const isAbsoluteWeb = /^https?:\/\//i;

const hasPathMarkup = (raw: string) => /[<>"`]/.test(raw.split(/[?#]/, 1)[0] ?? "");

function cleanRel(value: string) {
  const tokens = new Set<string>();
  let size = 0;
  for (const raw of value.split(/\s+/)) {
    if (!/^[a-zA-Z0-9._:-]+$/.test(raw)) continue;
    const token = raw.toLowerCase();
    if (tokens.has(token) || size + token.length > 128) continue;
    tokens.add(token);
    size += token.length + 1;
  }
  return [...tokens].sort().join(" ");
}

export function cleanPartnerScan(result: PartnerScanResult): PartnerScanResult {
  let changed = false;
  const links: Link[] = [];
  for (const link of result.links) {
    const url = webUrl(link.url)?.href.replace(/[?#].*$/s, "");
    if (!url || url.length > 2048) {
      changed = true;
      continue;
    }
    const rel = cleanRel(link.rel);
    if (url === link.url && rel === link.rel) links.push(link);
    else {
      changed = true;
      links.push({ ...link, url, rel });
    }
  }
  return changed ? { ...result, links } : result;
}

function webUrl(raw: string, base?: URL): URL | undefined {
  const clean = raw.trim();
  if (
    !clean ||
    hasPathMarkup(clean) ||
    (base === undefined && !isAbsoluteWeb.test(clean)) ||
    /[\u0000-\u001f\u007f\\]/.test(clean)
  )
    return undefined;
  const url = URL.parse(clean, base?.href);
  if (
    !url ||
    (url.protocol !== "http:" && url.protocol !== "https:") ||
    url.username ||
    url.password ||
    url.port
  )
    return undefined;
  // The queue rejects the entire scan if even one link lacks a registrable public domain.
  const host = bareHost(url);
  if (host.length > 253 || !host.split(".").every((label) => dnsLabel.test(label)))
    return undefined;
  const { domain, isIcann } = parseDomain(host);
  if (!domain || !isIcann || host === "home.arpa" || host.endsWith(".home.arpa")) return undefined;
  url.hash = "";
  return url;
}

const publicPageSections = new Set([
  "about",
  "blog",
  "contact",
  "docs",
  "home",
  "news",
  "partners",
  "press",
  "products",
  "resources",
  "services",
  "sitemap",
]);

export function partnerScanTarget(rawUrl: string) {
  const url = webUrl(rawUrl);
  if (!url) return undefined;
  const { domain, isIcann } = parseDomain(url.hostname);
  if (!isIcann || !domain) return undefined;
  const section = url.pathname.split("/")[1];
  // Arbitrary first segments can contain account names or tokens, even without a query string.
  const path =
    url.pathname === "/"
      ? "/"
      : section && publicPageSections.has(section)
        ? url.pathname === `/${section}` || url.pathname === `/${section}/`
          ? url.pathname
          : `/${section}/…`
        : "/…";
  return { domain, path };
}

export function partnerScanCounts(result: PartnerScanResult) {
  return {
    downloadedBytes: result.download_bytes,
    ...(result.scan_status === "complete"
      ? {
          linkCount: result.links.reduce((count, link) => count + link.count, 0),
          targetDomainCount: new Set(
            result.links.flatMap(({ url }) => {
              const target = webUrl(url);
              return target ? [siteDomain(target)] : [];
            }),
          ).size,
        }
      : {}),
  };
}

function readLinks(html: string, source: URL): PartnerScanResult["links"] {
  let elements = 0;
  const document = parse(html, {
    scriptingEnabled: false,
    treeAdapter: {
      ...defaultTreeAdapter,
      createElement(tag, namespace, attrs) {
        if (++elements > MAX_ELEMENTS) throw new Error("Too many HTML elements.");
        return defaultTreeAdapter.createElement(tag, namespace, attrs);
      },
    },
  });
  const children = (node: Html.Node): Html.ChildNode[] =>
    "childNodes" in node ? node.childNodes : [];
  const attr = (node: Html.Element, key: string) =>
    node.attrs.find(({ name }) => name === key)?.value;
  const htmlElement = document.childNodes.find(
    (node) => "tagName" in node && node.tagName === "html",
  );
  const head =
    htmlElement &&
    children(htmlElement).find((node) => "tagName" in node && node.tagName === "head");
  const baseTag =
    head &&
    children(head).find(
      (node): node is Html.Element =>
        "tagName" in node && node.tagName === "base" && attr(node, "href") !== undefined,
    );
  const base = (baseTag && webUrl(attr(baseTag, "href") ?? "", source)) || source;

  const sourceDomain = siteDomain(source);
  const found = new Map<string, Link>();
  const pending: { node: Html.Node; placement: Link["placement"] }[] = [
    { node: document, placement: "body" },
  ];
  while (pending.length > 0) {
    const entry = pending.pop();
    if (!entry) break;
    const { node } = entry;
    let { placement } = entry;
    if ("tagName" in node) {
      const tag = node.tagName as Exclude<Link["placement"], "body">;
      if (PLACEMENTS.has(tag)) placement = tag;
      if (node.tagName === "a" || node.tagName === "area") {
        const url = webUrl(attr(node, "href") ?? "", base);
        if (url && siteDomain(url) !== sourceDomain) {
          url.search = "";
          const rel = cleanRel(attr(node, "rel") ?? "");
          if (url.href.length > 2048) throw new Error("A link exceeds the scan limits.");
          const key = JSON.stringify([url.href, rel, placement]);
          const existing = found.get(key);
          if (!existing && found.size >= PARTNER_SCAN_MAX_ROWS)
            throw new Error("Too many external links.");
          found.set(key, { url: url.href, rel, placement, count: (existing?.count ?? 0) + 1 });
        }
      }
    }
    const descendants = children(node);
    for (let index = descendants.length - 1; index >= 0; index--) {
      pending.push({ node: descendants[index]!, placement });
    }
  }
  return [...found.values()];
}

const validator = (value: string | undefined | null, pattern: RegExp) =>
  value && value.length <= 256 && pattern.test(value) ? value : undefined;

function lastModifiedHeader(value: string | undefined | null): string | undefined {
  const valid = validator(value, HTTP_DATE);
  if (!valid) return undefined;
  const timestamp = Date.parse(valid);
  return Number.isFinite(timestamp) && new Date(timestamp).toUTCString() === valid
    ? valid
    : undefined;
}

function retryAfter(value: string | undefined): number | undefined {
  if (!value) return undefined;
  if (/^\d+$/.test(value)) return Math.min(Number(value), MAX_RETRY_SECONDS);
  if (!HTTP_DATE.test(value)) return undefined;
  const delay = Math.ceil((Date.parse(value) - Date.now()) / 1000);
  return Number.isFinite(delay) ? Math.min(Math.max(0, delay), MAX_RETRY_SECONDS) : undefined;
}

function openAssignedPage(
  target: URL,
  addresses: Awaited<ReturnType<typeof checkedAddresses>>,
  headers: NodeHttp.OutgoingHttpHeaders,
  signal: AbortSignal,
) {
  return new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
    const request = (target.protocol === "https:" ? NodeHttps : NodeHttp).request(
      target,
      {
        method: "GET",
        agent: false,
        lookup: pinnedLookup(addresses.slice(0, 1)),
        maxHeaderSize: 16_384,
        headers,
        signal,
      },
      resolve,
    );
    request.once("error", reject);
    request.once("upgrade", (_response, socket) => {
      socket.destroy();
      reject(new Error("Unsupported protocol upgrade."));
    });
    request.end();
  });
}

function decodeHtml(content: Uint8Array, contentType: string) {
  const charset = /(?:^|;)\s*charset\s*=\s*"?([\w-]+)/i.exec(contentType)?.[1];
  const encoding =
    charset ??
    /<meta\b[^>]{0,512}\bcharset\s*=\s*["']?([\w-]+)/i.exec(
      new TextDecoder().decode(content.subarray(0, 1024)),
    )?.[1] ??
    "utf-8";
  return new TextDecoder(encoding, { fatal: true }).decode(content);
}

export async function scanPartnerPage(
  rawUrl: string,
  previous: PartnerScanInput,
  signal: AbortSignal,
  budget: TransferBudget,
  onExtract: () => void,
): Promise<PartnerScanResult> {
  const operation = AbortSignal.any([signal, AbortSignal.timeout(90_000)]);
  let downloaded = 0;
  const result = (
    scan_status: PartnerScanResult["scan_status"],
    additional?: Partial<Omit<PartnerScanResult, "scan_status" | "download_bytes">>,
  ): PartnerScanResult => ({
    scan_status,
    links: [],
    download_bytes: Math.min(downloaded, PARTNER_SCAN_MAX_BYTES),
    ...additional,
  });
  signal.throwIfAborted();
  const url = webUrl(rawUrl);
  if (!url || url.href.length > 2048 || !partnerScanTarget(url.href)) return result("denied");
  const addresses = await checkedAddresses(url.hostname, operation).catch(() => undefined);
  signal.throwIfAborted();
  if (operation.aborted) return result("failed");
  if (!addresses) return result("denied");

  const etag = validator(previous.etag, ETAG);
  const lastModified = lastModifiedHeader(previous.last_modified);
  const headers = {
    accept: "text/html, application/xhtml+xml;q=0.9",
    "accept-encoding": "identity",
    "user-agent": "AmICitedPartnerScan",
    ...(etag === undefined ? {} : { "if-none-match": etag }),
    ...(lastModified === undefined ? {} : { "if-modified-since": lastModified }),
  };
  const upload = new TextEncoder().encode(
    url.href +
      Object.entries(headers)
        .map(([name, value]) => `${name}: ${value}\r\n`)
        .join(""),
  ).length;

  try {
    await paceWorkerTransfer(upload, "upload", budget, operation);
    await budget.charge(upload, "upload");
    operation.throwIfAborted();
    await waitForDomain(url, operation);
    operation.throwIfAborted();
    const response = await openAssignedPage(url, addresses, headers, operation);
    try {
      const status = response.statusCode ?? 0;
      const retry = retryAfter(response.headers["retry-after"]);
      const backoff = retry === undefined ? undefined : { retry_after_seconds: retry };
      const nextETag = validator(response.headers.etag, ETAG);
      const nextModified = lastModifiedHeader(response.headers["last-modified"]);
      const validators = {
        ...(nextETag === undefined ? {} : { etag: nextETag }),
        ...(nextModified === undefined ? {} : { last_modified: nextModified }),
      };
      if (status === 304) {
        return etag || lastModified ? result("unchanged", validators) : result("failed", backoff);
      }
      if (DENIED_STATUS.has(status) || (status >= 300 && status < 400))
        return result("denied", backoff);
      if (status !== 200)
        return result(status >= 200 && status < 300 ? "incomplete" : "failed", backoff);
      const contentType = response.headers["content-type"] ?? "";
      const encoding = response.headers["content-encoding"]?.toLowerCase();
      if (
        !/^(?:text\/html|application\/xhtml\+xml)(?:\s*;|$)/i.test(contentType) ||
        (encoding !== undefined && encoding !== "identity") ||
        response.headers["content-range"] ||
        Number(response.headers["content-length"]) > PARTNER_SCAN_MAX_BYTES
      )
        return result("incomplete", backoff);

      const chunks: Buffer[] = [];
      for await (const chunk of response) {
        const data = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        downloaded += data.length;
        await budget.charge(data.length, "download");
        if (downloaded > PARTNER_SCAN_MAX_BYTES) return result("incomplete");
        await paceWorkerTransfer(data.length, "download", budget, operation);
        chunks.push(data);
      }
      if (!response.complete) return result("incomplete");
      operation.throwIfAborted();
      onExtract();
      try {
        const html = decodeHtml(Buffer.concat(chunks), contentType);
        if (!/<(?:!doctype\s+html|[a-z][\w:-]*\b)[^>]*>/i.test(html)) return result("incomplete");
        const links = readLinks(html, url);
        return result("complete", { ...validators, links });
      } catch {
        return result("incomplete");
      }
    } finally {
      response.destroy();
    }
  } catch {
    signal.throwIfAborted();
    return result(downloaded > 0 ? "incomplete" : "failed");
  }
}
