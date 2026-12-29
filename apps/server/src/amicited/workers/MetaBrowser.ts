import type { RetryAfter } from "./AdSearchPacing.ts";
import { restoreMetaActiveBounds } from "@amicited/cloud-client/adMetaPage";
import {
  META_AD_DOM_READ_TIMEOUT_MS,
  META_PAGE_DOM_READ_TIMEOUT_MS,
} from "@amicited/cloud-client/adLimits";
import type { CDPSession, Page, Response } from "playwright-core";

import type { AdRequest } from "./AdBrowser.ts";
import { isAdRequestAllowed } from "./AdProviders.ts";
import type { MetaWorkerProfile } from "./WorkerProtocol.ts";
import type { Direction, TransferBudget } from "./WorkerTransport.ts";

export interface MetaWorkerPage {
  readonly page: Page;
  readonly close: () => Promise<void>;
}

export type OpenMetaWorkerPage = (
  slot: number,
  signal: AbortSignal,
  profile?: MetaWorkerProfile,
  country?: string,
  pageId?: string,
  startDate?: string,
  endDate?: string,
  activeRange?: boolean,
) => Promise<MetaWorkerPage>;

const MAX_NETWORK_BYTES = 12_000_000;
const MAX_DECODED_BYTES = 24_000_000;
const MAX_REQUESTS = 192;
const MAX_REQUEST_ATTEMPTS = 1_024;
const MAX_CONTINUATION_ATTEMPTS = 2_048;
const MAX_CARD_BYTES = 500_000;
const NAVIGATION_TIMEOUT = 18_000;
const CARDS_TIMEOUT = 18_000;
const CDP_TIMEOUT = 5_000;

const encoder = new TextEncoder();
const bytes = (value: string) => encoder.encode(value).length;

type ReadWorkerMetaAds = (
  url: string,
  signal: AbortSignal,
  excludeIds?: readonly string[],
) => Promise<unknown>;
type SendWorkerMetaAds = (
  method: "Amicited.readWorkerMetaAds",
  params: { url: string; exclude_ids?: readonly string[]; include_details?: true },
  options: { signal: AbortSignal; timeout: number },
) => Promise<unknown>;

const workerAdsReader = (session: CDPSession, details: boolean): ReadWorkerMetaAds => {
  const send = session.send.bind(session) as unknown as SendWorkerMetaAds;
  return (url, signal, excludeIds) =>
    send(
      "Amicited.readWorkerMetaAds",
      {
        url,
        ...(excludeIds ? { exclude_ids: excludeIds } : {}),
        ...(details ? { include_details: true as const } : {}),
      },
      {
        signal,
        timeout:
          (new URL(url).searchParams.has("view_all_page_id")
            ? META_PAGE_DOM_READ_TIMEOUT_MS
            : META_AD_DOM_READ_TIMEOUT_MS) + 1_000,
      },
    );
};

const normalizedFields = new Map([
  ["is_targeted_country", "false"],
  ["sort_data[direction]", "desc"],
  ["sort_data[mode]", "total_impressions"],
]);

function isSameSearchPage(actual: string, requested: string, activeRange: boolean) {
  const page = URL.parse(actual);
  const target = new URL(requested);
  if (page && activeRange) restoreMetaActiveBounds(page.searchParams, target.searchParams);
  return (
    page !== null &&
    page.origin === target.origin &&
    page.pathname === target.pathname &&
    !page.username &&
    !page.password &&
    !page.hash &&
    [...target.searchParams].every(([name, value]) => page.searchParams.get(name) === value) &&
    [...page.searchParams].every(
      ([name, value]) =>
        page.searchParams.getAll(name).length === 1 &&
        (target.searchParams.has(name) || normalizedFields.get(name) === value),
    )
  );
}

function safeCardHtml(response: unknown) {
  const html =
    response && typeof response === "object" && "html" in response ? response.html : undefined;
  return typeof html === "string" &&
    html.length > 0 &&
    html.length <= MAX_CARD_BYTES &&
    bytes(html) <= MAX_CARD_BYTES
    ? html
    : undefined;
}

const DENIED_NAVIGATION_GRACE = 5_000;

const isHtmlResponse = (response: Response) =>
  /^text\/html(?:\s*;|$)/i.test(response.headers()["content-type"] ?? "");

function beforeAbort<A>(promise: Promise<A>, signal: AbortSignal): Promise<A | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const abort = () => resolve(undefined);
    signal.addEventListener("abort", abort, { once: true });
    void promise.then(resolve, reject).finally(() => signal.removeEventListener("abort", abort));
  });
}

function monitorTraffic(
  session: CDPSession,
  budget: TransferBudget,
  close: () => Promise<void>,
  maxAttempts: number,
) {
  let total = 0;
  let decoded = 0;
  let requests = 0;
  let attempts = 0;
  let stopped = false;
  let pending = Promise.resolve();
  const network = new Map<string, { readonly urlBytes: number; downloadBytes: number }>();
  const awaitingRequest = new Set<string>();
  const stop = () => {
    if (stopped) return;
    stopped = true;
    void close().catch(() => undefined);
  };
  const charge = (size: number, direction: Direction) => {
    if (stopped || size <= 0) return;
    total += size;
    pending = pending.then(() => budget.charge(size, direction)).catch(stop);
    if (total > MAX_NETWORK_BYTES) stop();
  };
  const headerSize = (headers: Record<string, string | number>) =>
    Object.entries(headers).reduce(
      (size, [name, value]) => size + bytes(name) + bytes(String(value)) + 4,
      4,
    );

  session.on("Network.requestWillBeSent", ({ requestId, request }) => {
    if (++attempts > maxAttempts) {
      stop();
      return;
    }
    const protocol = URL.parse(request.url)?.protocol;
    if (protocol !== "http:" && protocol !== "https:") return;
    const urlBytes = bytes(request.url);
    network.set(requestId, { urlBytes, downloadBytes: 0 });
    if (awaitingRequest.delete(requestId)) charge(urlBytes, "upload");
  });
  session.on("Network.requestWillBeSentExtraInfo", ({ requestId, headers }) => {
    if (++requests > MAX_REQUESTS) {
      stop();
      return;
    }
    const contentLength = Object.entries(headers).find(
      ([name]) => name.toLowerCase() === "content-length",
    )?.[1];
    const value = Number(contentLength);
    const uploadBytes = Number.isSafeInteger(value) && value > 0 ? value : 0;
    const request = network.get(requestId);
    if (!request) awaitingRequest.add(requestId);
    charge((request?.urlBytes ?? 0) + headerSize(headers) + uploadBytes, "upload");
  });
  session.on("Network.dataReceived", ({ requestId, dataLength, encodedDataLength }) => {
    if (stopped) return;
    decoded += dataLength;
    const request = network.get(requestId);
    if (request) {
      request.downloadBytes += encodedDataLength;
      charge(encodedDataLength, "download");
    }
    if (decoded > MAX_DECODED_BYTES) stop();
  });
  session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    const request = network.get(requestId);
    if (request) charge(encodedDataLength - request.downloadBytes, "download");
    network.delete(requestId);
    awaitingRequest.delete(requestId);
  });
  session.on("Network.loadingFailed", ({ requestId }) => {
    network.delete(requestId);
    awaitingRequest.delete(requestId);
  });

  return {
    async check() {
      await pending;
      if (stopped) throw new Error("The Meta Ad Library transfer limit was reached.");
    },
  };
}

export async function metaBrowser(
  page: Page,
  signal: AbortSignal,
  budget: TransferBudget,
  close: () => Promise<void>,
  onPublicPage: () => void,
  readWorkerAds?: ReadWorkerMetaAds,
  country?: string,
  pageId?: string,
  excludeIds?: readonly string[],
  startDate?: string,
  endDate?: string,
  exact = false,
  details = false,
  activeRange = false,
  retry?: RetryAfter,
) {
  const options = { signal, timeout: CDP_TIMEOUT };
  const session = await page.context().newCDPSession(page);
  const traffic = monitorTraffic(
    session,
    budget,
    close,
    pageId && excludeIds?.length ? MAX_CONTINUATION_ATTEMPTS : MAX_REQUEST_ATTEMPTS,
  );
  const readAds = readWorkerAds ?? workerAdsReader(session, details);
  await session.send("Network.enable", {}, options);
  await session.send("Network.setBypassServiceWorker", { bypass: true }, options);
  const download = budget.speed("download");
  const upload = budget.speed("upload");
  if (download !== null || upload !== null) {
    await session.send(
      "Network.emulateNetworkConditions",
      {
        offline: false,
        latency: 0,
        downloadThroughput: download === null ? -1 : (download * 1_000_000) / 8,
        uploadThroughput: upload === null ? -1 : (upload * 1_000_000) / 8,
      },
      options,
    );
  }

  const freeze = async () => {
    await session.send("Page.stopLoading", undefined, options);
    await session.send("Emulation.setScriptExecutionDisabled", { value: true }, options);
  };

  let attempted = false;
  let approvedUrl: string | undefined;
  let rateLimited = false;
  let accessDenied = false;
  let timedOut = false;
  const isPublicPage = () =>
    approvedUrl !== undefined &&
    !page.isClosed() &&
    isSameSearchPage(page.url(), approvedUrl, activeRange);
  const request: AdRequest = async (url, body) => {
    signal.throwIfAborted();
    if (
      attempted ||
      body !== undefined ||
      !isAdRequestAllowed(
        "meta",
        url,
        undefined,
        country,
        pageId,
        startDate,
        endDate,
        exact,
        activeRange,
      )
    )
      throw new Error("The ad library request is outside the permitted limits.");
    attempted = true;
    const responses: Response[] = [];
    const followed = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
    let unexpectedNavigation = false;
    const inspections: Promise<void>[] = [];
    const observe = (response: Response) => {
      const graphql = response.url() === new URL("/api/graphql/", url).href;
      if ((graphql || response.url() === url) && response.status() === 429) {
        retry?.(response.headers()["retry-after"]);
        rateLimited = true;
      }
      if (graphql && response.status() === 200 && inspections.length < 24) {
        inspections.push(
          response
            .body()
            .then((body) => {
              if (body.length > 64_000) return;
              const json: unknown = JSON.parse(body.toString("utf8").split("\n", 1)[0] ?? "");
              if (
                json &&
                typeof json === "object" &&
                "errors" in json &&
                Array.isArray(json.errors) &&
                json.errors.some(
                  (error: unknown) =>
                    error && typeof error === "object" && "code" in error && error.code === 1675004,
                )
              ) {
                if (!rateLimited && !signal.aborted) retry?.();
                rateLimited = true;
              }
            })
            .catch(() => undefined),
        );
      }
      const httpRequest = response.request();
      if (!httpRequest.isNavigationRequest() || httpRequest.frame() !== page.mainFrame()) return;
      approvedUrl = undefined;
      if (response.url() !== url || httpRequest.method() !== "GET") {
        unexpectedNavigation = true;
        return;
      }
      if (responses.length <= followed.length + 1) responses.push(response);
      followed[responses.length - 2]?.resolve(response);
    };

    page.on("response", observe);
    try {
      let response: Response | null | undefined;
      try {
        response = await page.goto(url, { waitUntil: "commit", timeout: NAVIGATION_TIMEOUT });
      } catch (error) {
        signal.throwIfAborted();
        if (responses[0]?.status() !== 403) throw error;
      }

      const initial = responses[0];
      if (initial?.status() === 403) {
        accessDenied = true;
        if (!isHtmlResponse(initial))
          throw new Error("The Meta Ad Library response is unavailable.");

        const grace = AbortSignal.any([signal, AbortSignal.timeout(DENIED_NAVIGATION_GRACE)]);
        let loaded = false;
        for (const [index, next] of followed.entries()) {
          response = await beforeAbort(next.promise, grace);
          if (!response || !isHtmlResponse(response) || grace.aborted || unexpectedNavigation)
            break;
          if (response.status() === 403) continue;
          if (response.status() !== 200 || responses.length !== index + 2) break;

          const done = await beforeAbort(response.finished(), grace);
          if (done !== null || grace.aborted) break;
          await beforeAbort(
            page.waitForLoadState("domcontentloaded", { timeout: DENIED_NAVIGATION_GRACE }),
            grace,
          );
          loaded = !grace.aborted && responses.length === index + 2;
          break;
        }
        signal.throwIfAborted();
        if (!loaded) throw new Error("The Meta Ad Library response is unavailable.");
      } else {
        if (response?.status() !== 200 || !isHtmlResponse(response) || initial !== response)
          throw new Error("The Meta Ad Library response is unavailable.");
        await page.waitForLoadState("domcontentloaded", { timeout: NAVIGATION_TIMEOUT });
      }

      await traffic.check();
      signal.throwIfAborted();
      if (
        unexpectedNavigation ||
        !isSameSearchPage(page.url(), url, activeRange) ||
        responses.at(-1) !== response
      )
        throw new Error("The Meta Ad Library response is unavailable.");

      accessDenied = false;
      approvedUrl = url;
      onPublicPage();
      await page
        .getByText(/^(?:Library ID:|No ads found|No ads match your search|No results found)/i)
        .first()
        .waitFor({ state: "visible", timeout: CARDS_TIMEOUT });
      signal.throwIfAborted();
      if (!isPublicPage()) throw new Error("The Meta Ad Library page moved.");
      await beforeAbort(
        Promise.all(inspections),
        AbortSignal.any([signal, AbortSignal.timeout(1500)]),
      );
      if (rateLimited) throw new Error("Facebook search temporarily limited.");
      const html = safeCardHtml(await readAds(url, signal, excludeIds));
      await freeze();
      await traffic.check();
      signal.throwIfAborted();
      if (!isPublicPage() || !html)
        throw new Error("The Meta Ad Library card results are unavailable.");
      return html;
    } catch (error) {
      timedOut = error instanceof Error && error.name === "TimeoutError";
      throw error;
    } finally {
      page.off("response", observe);
    }
  };

  return {
    request,
    isPublicPage,
    rateLimited: () => rateLimited,
    accessDenied: () => accessDenied,
    timedOut: () => timedOut,
  };
}
