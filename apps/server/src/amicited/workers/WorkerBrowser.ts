import { AdSearchPacing, type RetryAfter } from "./AdSearchPacing.ts";
import {
  isMetaActiveRange,
  isMetaMonthRange,
  META_PAGE_ID,
  MAX_META_EXCLUDED_IDS,
  META_ARCHIVE_ID,
} from "@amicited/cloud-client/adMetaPage";
import { supportsAdCountry } from "@amicited/cloud-client/adCountry";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { WorkerActivity } from "@amicited/cloud-client/workers";
import type { BrowserContext, Page } from "playwright-core";

import { adBrowserRequest, escapeAdPreview } from "./AdBrowser.ts";
import { discoverAds, isAdRequestAllowed } from "./AdProviders.ts";
import { paths } from "./AdProviderData.ts";
import { googleBrowserRequest } from "./GoogleBrowser.ts";
import { metaBrowser, type OpenMetaWorkerPage } from "./MetaBrowser.ts";
import { microsoftBrowserSearch } from "./MicrosoftBrowser.ts";
import { scanPartnerPage } from "./PartnerScan.ts";
import {
  AdDiscoveryResult,
  type AdDiscoveryInput,
  type MetaWorkerProfile,
  WORKER_INPUT_LIMIT,
  validPartnerScan,
  type WorkerAssignment,
  type WorkerResult,
} from "./WorkerProtocol.ts";
import type { TransferBudget } from "./WorkerTransport.ts";

const decodeAdDiscoveryResult = Schema.decodeUnknownSync(AdDiscoveryResult);

const head =
  /^<!doctype html><html><head><title>[^<]*<\/title><meta name="description" content="[^"<]*"><link rel="canonical" href="[^"<]*"><\/head><body>/;
const item = /(?:<p>[^<]*<\/p>|<a href="[^"<]*">[^<]*<\/a>)/y;
const tail = "</body></html>";
const origin = "https://worker-snapshot.invalid/";
const csp =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";

const orderedLinks = `(() => {
  const links = [...new Set([...document.querySelectorAll("a[href]")]
    .map((anchor) => anchor.getAttribute("href") ?? ""))].slice(0, 64);
  return { links };
})()`;
const extraction = {
  "website.extract_content": `(() => {
    const content = [...document.querySelectorAll("p")]
      .map((paragraph) => paragraph.textContent ?? "").join(" ");
    return { content: Array.from(content).slice(0, 16384).join("") };
  })()`,
  "website.extract_links": orderedLinks,
  "website.extract_sitemap": orderedLinks,
  "website.check_broken_links": `(() => {
    const links = [...new Set([...document.querySelectorAll("a[href]")]
      .filter((anchor) => ["404", "410"].includes(anchor.textContent?.trim()))
      .map((anchor) => anchor.getAttribute("href") ?? ""))].slice(0, 64);
    return { links };
  })()`,
  "website.extract_structured_data": `({
    structured_data: document.querySelector("p")?.textContent ?? "[]"
  })`,

  "website.extract_metadata": `({
    title: document.querySelector("title")?.textContent ?? "",
    description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "",
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? ""
  })`,
} as const;

export function validateWorkerHtml(html: string): void {
  if (new TextEncoder().encode(html).length > WORKER_INPUT_LIMIT)
    throw new Error("Snapshot is too large.");
  const match = head.exec(html);
  if (!match || !html.endsWith(tail)) throw new Error("Snapshot has an unsupported structure.");
  let offset = match[0].length;
  const end = html.length - tail.length;
  while (offset < end) {
    item.lastIndex = offset;
    if (!item.test(html)) throw new Error("Snapshot contains unsupported content.");
    offset = item.lastIndex;
  }
  if (offset !== end) throw new Error("Snapshot contains unsupported content.");
}

export interface WorkerView {
  readonly capture: () => Promise<string | null>;
}

export interface WorkerBrowser {
  readonly execute: (
    assignment: WorkerAssignment,
    signal: AbortSignal,
    report: (step: WorkerActivity["step"], view?: WorkerView) => void,
    budget: TransferBudget,
    metaProfile?: MetaWorkerProfile,
  ) => Promise<WorkerResult>;
}

export const workerBrowser = (
  openContext: (render?: "google") => Promise<BrowserContext>,
  openMetaPage?: OpenMetaWorkerPage,
  pacing = new AdSearchPacing(),
): WorkerBrowser => {
  return {
    execute(assignment, signal, report, budget, profile) {
      const run = (retry?: RetryAfter) =>
        browserAttempt(openContext, pacing, openMetaPage, retry).execute(
          assignment,
          signal,
          report,
          budget,
          profile,
        );
      const platform = assignment.input.discovery?.platform;
      return assignment.kind === "ads.discover" &&
        (platform === "meta" || platform === "microsoft" || platform === "google")
        ? pacing.run(platform, signal, run, {
            keepResult: (result) => platform === "meta" && "ads" in result && result.ads.length > 0,
          })
        : run();
    },
  };
};

const browserAttempt = (
  openContext: (render?: "google") => Promise<BrowserContext>,
  pacing: AdSearchPacing,
  openMetaPage?: OpenMetaWorkerPage,
  retry?: RetryAfter,
): WorkerBrowser => ({
  async execute(assignment, signal, report, budget, metaProfile) {
    const { kind } = assignment;
    const { url, html, discovery, scan, viewer_allowed: viewerAllowed } = assignment.input;
    if (kind === "website.discover_external_links") {
      if (!scan || !validPartnerScan(assignment))
        throw new Error("The partner link scan assignment is invalid.");
      report("loading");
      return scanPartnerPage(url, scan, signal, budget, () => report("extracting"));
    }
    if (kind === "ads.discover") {
      if (
        !discovery ||
        html !== "" ||
        (assignment.estimated_reward_credits ?? 0) > 0 ||
        ((assignment.version >= 3 && assignment.version <= 7) ||
          ((assignment.version === 9 || assignment.version === 10) &&
            discovery.platform === "linkedin")) !==
          (discovery.country !== undefined) ||
        ((assignment.version === 9 || assignment.version === 10) &&
          discovery.platform !== "linkedin") ||
        (assignment.version === 7
          ? !isMetaActiveRange(discovery.active_from, discovery.active_until)
          : discovery.active_from !== undefined || discovery.active_until !== undefined) ||
        (assignment.version === 5
          ? !isMetaMonthRange(discovery.start_date, discovery.end_date)
          : discovery.start_date !== undefined || discovery.end_date !== undefined) ||
        (assignment.version === 6
          ? discovery.search_mode === "advertiser"
          : assignment.version >= 4 && assignment.version <= 7) !==
          (discovery.page_id !== undefined) ||
        (assignment.version === 6) !== (discovery.search_mode !== undefined) ||
        (assignment.version === 6 &&
          (discovery.platform !== "meta" ||
            discovery.exclude_ids !== undefined ||
            assignment.estimated_reward_credits !== 0)) ||
        (discovery.page_id !== undefined &&
          (discovery.platform !== "meta" ||
            assignment.estimated_reward_credits !== 0 ||
            !META_PAGE_ID.test(discovery.page_id))) ||
        (discovery.exclude_ids !== undefined &&
          (!discovery.page_id ||
            discovery.exclude_ids.length > MAX_META_EXCLUDED_IDS ||
            discovery.exclude_ids.some((id) => !META_ARCHIVE_ID.test(id)))) ||
        (discovery.country !== undefined &&
          !supportsAdCountry(discovery.platform, discovery.country))
      ) {
        throw new Error("The ad discovery assignment is invalid.");
      }
    } else {
      validateWorkerHtml(html);
    }
    signal.throwIfAborted();
    if (kind === "ads.discover" && discovery?.platform === "meta") {
      return executeMetaWorker(
        discovery,
        assignment.slot,
        viewerAllowed === true,
        signal,
        report,
        budget,
        openContext,
        openMetaPage,
        retry,
        viewerAllowed === true && assignment.estimated_reward_credits === 0
          ? metaProfile
          : undefined,
      );
    }
    report("loading");
    const renderGoogle = kind === "ads.discover" && discovery?.platform === "google";
    const renderMicrosoft = kind === "ads.discover" && discovery?.platform === "microsoft";
    const context = await openContext(renderGoogle || renderMicrosoft ? "google" : undefined);
    const close = () => context.close().catch(() => undefined);
    const cancel = () => void close();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      if (kind !== "ads.discover") {
        await context.route("**/*", (route) =>
          route.request().isNavigationRequest() && route.request().url() === origin
            ? route.fulfill({
                contentType: "text/html; charset=utf-8",
                headers: { "content-security-policy": csp },
                body: html,
              })
            : route.abort("blockedbyclient"),
        );
      }
      const page = await context.newPage();
      let capture: Promise<string | null> | undefined;
      let renderedUrl = kind === "ads.discover" ? "" : origin;
      const view: WorkerView = {
        capture: () => {
          capture ??= screen(page, signal, renderedUrl).finally(() => {
            capture = undefined;
          });
          return capture;
        },
      };
      if (kind === "ads.discover" && discovery) {
        const discoverySignal =
          renderMicrosoft || renderGoogle
            ? AbortSignal.any([signal, AbortSignal.timeout(45_000)])
            : signal;
        report("rendering");
        let result: AdDiscoveryResult = { ads: [], unavailable: true };
        try {
          if (renderMicrosoft) {
            const result = await microsoftBrowserSearch(
              page,
              discovery.query,
              discoverySignal,
              budget,
              close,
              retry,
            );
            report("extracting");
            return decodeAdDiscoveryResult(result);
          }
          let rateLimited: RetryAfter | undefined;
          const retryRequest: RetryAfter = (header) => rateLimited?.(header);
          const request = renderGoogle
            ? await googleBrowserRequest(
                page,
                discoverySignal,
                budget,
                close,
                discovery.country,
                retry,
              )
            : await adBrowserRequest(
                page,
                discoverySignal,
                budget,
                (url, body) => {
                  const parsed = URL.parse(url);
                  return (
                    parsed !== null &&
                    parsed.protocol === "https:" &&
                    !parsed.username &&
                    !parsed.password &&
                    !parsed.port &&
                    !parsed.hash &&
                    isAdRequestAllowed(discovery.platform, url, body, discovery.country)
                  );
                },
                discovery.platform === "linkedin" || discovery.platform === "x"
                  ? "text/html"
                  : "application/json",
                retryRequest,
                discovery.platform === "linkedin" ? { requests: 26, bytes: 8_000_000 } : undefined,
              );
          const discovered = await discoverAds(discovery, async (url, body, deadline) => {
            const pathname = new URL(url).pathname;
            const followup =
              (discovery.platform === "pinterest" && pathname !== paths.pinterest) ||
              (discovery.platform === "linkedin" && pathname.startsWith("/ad-library/detail/"));
            const response = renderGoogle
              ? await request(url, body)
              : await pacing.run(
                  discovery.platform,
                  signal,
                  async (retry, requestSignal) => {
                    rateLimited = retry;
                    try {
                      return await request(url, body, requestSignal);
                    } finally {
                      rateLimited = undefined;
                    }
                  },
                  { followup, deadline: deadline ?? Infinity },
                );
            if (!renderGoogle) renderedUrl = page.url();
            report("extracting", viewerAllowed && !renderGoogle ? view : undefined);
            return response;
          });
          const decoded = decodeAdDiscoveryResult(discovered);
          if (
            decoded.unavailable ||
            decoded.ads.every(
              (ad) =>
                ad.platform === discovery.platform &&
                (discovery.country === undefined || ad.country === discovery.country),
            )
          ) {
            result = decoded;
          }
        } catch {
          signal.throwIfAborted();
        }
        if (viewerAllowed && renderedUrl) {
          const label = result.unavailable
            ? "Public library unavailable"
            : `${result.ads.length} matching ads`;
          const rows = result.ads
            .map(
              ({ advertiser, title }) =>
                `<li><strong>${escapeAdPreview(advertiser)}</strong> · ${escapeAdPreview(title)}</li>`,
            )
            .join("");
          await page
            .setContent(
              `<!doctype html><meta charset="utf-8"><h1>${escapeAdPreview(new URL(renderedUrl).hostname)}</h1><p>${label}</p><ul>${rows}</ul>`,
              { waitUntil: "domcontentloaded", timeout: 1_000 },
            )
            .catch(() => undefined);
          await Effect.runPromise(Effect.sleep("1250 millis"), { signal });
          await capture;
        }
        signal.throwIfAborted();
        return result;
      }
      if (kind === "ads.discover") throw new Error("Missing ad discovery input.");
      report("rendering", viewerAllowed ? view : undefined);
      await page.goto(origin, { waitUntil: "load", timeout: 15_000 });
      signal.throwIfAborted();
      report("extracting", viewerAllowed ? view : undefined);
      const result = await page.evaluate<WorkerResult>(extraction[kind]);
      if (viewerAllowed) {
        await Effect.runPromise(Effect.sleep("1250 millis"), { signal });
        await capture;
      }
      return result;
    } finally {
      signal.removeEventListener("abort", cancel);
      await close();
    }
  },
});

async function executeMetaWorker(
  discovery: AdDiscoveryInput,
  slot: number,
  viewerAllowed: boolean,
  signal: AbortSignal,
  report: Parameters<WorkerBrowser["execute"]>[2],
  budget: TransferBudget,
  openContext: () => Promise<BrowserContext>,
  openMetaPage?: OpenMetaWorkerPage,
  retry?: RetryAfter,
  metaProfile?: MetaWorkerProfile,
): Promise<AdDiscoveryResult> {
  const pageId = discovery.page_id;
  const operation = AbortSignal.any([signal, AbortSignal.timeout(45_000)]);
  let native: Awaited<ReturnType<OpenMetaWorkerPage>> | undefined;
  let meta: Awaited<ReturnType<typeof metaBrowser>> | undefined;
  let closing: Promise<void> | undefined;
  let status = "Opening Meta Ad Library";
  let statusFrame: { status: string; image: Promise<string | null> } | undefined;
  const captureStatus = async (label: string) => {
    const context = await openContext();
    try {
      if (signal.aborted) return null;
      const page = await context.newPage();
      await page.setContent(
        `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'"><h1>Meta Ad Library</h1><p>${escapeAdPreview(label)}</p>`,
        { waitUntil: "domcontentloaded", timeout: 1_000 },
      );
      return await screen(page, signal, "about:blank");
    } finally {
      await context.close().catch(() => undefined);
    }
  };
  const view: WorkerView = {
    capture: async () => {
      if (signal.aborted) return null;
      if (native && meta?.isPublicPage() && !operation.aborted) {
        const image = await screen(native.page, signal, native.page.url());
        if (image && meta.isPublicPage() && !operation.aborted) return image;
      }
      const label = status;
      if (statusFrame?.status !== label) {
        statusFrame = { status: label, image: captureStatus(label).catch(() => null) };
      }
      const image = await statusFrame.image;
      return signal.aborted || label !== status ? null : image;
    },
  };
  const update = (step: WorkerActivity["step"]) => report(step, viewerAllowed ? view : undefined);
  const close = () => {
    if (!native) return Promise.resolve();
    return (closing ??= native.close().catch(() => undefined));
  };
  const cancel = () => void close();
  operation.addEventListener("abort", cancel, { once: true });
  const failure = (stop: "blocked" | "timeout" | "unverified"): AdDiscoveryResult => {
    const reason = stop === "blocked" ? { reason: "access_denied" as const } : {};
    return {
      ads: [],
      unavailable: true,
      ...reason,
      ...(pageId || discovery.include_details || discovery.search_mode
        ? {
            coverage: stop === "unverified" ? ("unverified" as const) : ("failed" as const),
            stop_reason: stop,
            has_more: false,
          }
        : {}),
    };
  };
  update("loading");
  try {
    let result = failure("unverified");
    try {
      native = await openMetaPage?.(
        slot,
        operation,
        metaProfile,
        discovery.country,
        pageId,
        discovery.active_from ?? discovery.start_date,
        discovery.active_until ?? discovery.end_date,
        Boolean(discovery.active_from),
      );
      operation.throwIfAborted();
      if (native) {
        status = "Loading the public search";
        update("rendering");
        const activeMeta = await metaBrowser(
          native.page,
          operation,
          budget,
          close,
          () => {
            status = "Rendering the public search";
            update("rendering");
          },
          undefined,
          discovery.country,
          pageId,
          discovery.exclude_ids,
          discovery.active_from ?? discovery.start_date,
          discovery.active_until ?? discovery.end_date,
          discovery.search_mode === "exact",
          Boolean(pageId && discovery.include_details && !discovery.search_mode),
          Boolean(discovery.active_from),
          retry,
        );
        meta = activeMeta;
        const discovered = await discoverAds(
          discovery,
          async (url, body) => {
            const response = await activeMeta.request(url, body);
            update("extracting");
            return response;
          },
          { verifiedNativeMeta: true },
        );
        const decoded = decodeAdDiscoveryResult(discovered);
        if (activeMeta.rateLimited() && !decoded.ads.length) {
          result = { ...failure("blocked"), unavailable: true, reason: "rate_limited" };
        } else if (
          !decoded.unavailable &&
          (!pageId || decoded.coverage !== undefined) &&
          decoded.ads.every(
            (ad) =>
              ad.platform === "meta" &&
              (pageId === undefined || ad.page_id === pageId) &&
              (discovery.country === undefined || ad.country === discovery.country),
          )
        ) {
          result = activeMeta.rateLimited()
            ? {
                ...decoded,
                coverage: "partial",
                stop_reason: "blocked",
                has_more: decoded.has_more ?? false,
              }
            : decoded;
        } else if (activeMeta.accessDenied()) {
          result = failure("blocked");
        } else if (operation.aborted || activeMeta.timedOut()) {
          result = failure("timeout");
        } else if (decoded.unavailable && (!pageId || decoded.coverage !== undefined)) {
          result = decoded;
        }
      }
    } catch {
      signal.throwIfAborted();
      if (operation.aborted) result = failure("timeout");
    }
    if (result.unavailable) {
      status =
        result.reason === "rate_limited"
          ? "Facebook temporarily limited searches. Try again later."
          : result.reason === "access_denied"
            ? "Facebook denied access (HTTP 403)."
            : "The public ad library is unavailable.";
      await close();
      update("extracting");
    }
    if (viewerAllowed) await Effect.runPromise(Effect.sleep("1250 millis"), { signal });
    signal.throwIfAborted();
    return result;
  } finally {
    operation.removeEventListener("abort", cancel);
    await close();
  }
}

async function screen(page: Page, signal: AbortSignal, url: string): Promise<string | null> {
  if (!url || signal.aborted || page.isClosed() || page.url() !== url) return null;
  try {
    const image = await page.screenshot({ type: "jpeg", quality: 68, timeout: 800, scale: "css" });
    return signal.aborted || page.url() !== url
      ? null
      : `data:image/jpeg;base64,${image.toString("base64")}`;
  } catch {
    return null;
  }
}
