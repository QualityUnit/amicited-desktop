import type { Page, Request } from "playwright-core";

import {
  ad,
  domainInfo,
  field,
  landingHost,
  matchesHost,
  matchesName,
  validTerm,
} from "./AdProviderData.ts";
import type { RetryAfter } from "./AdSearchPacing.ts";
import { MAX_AD_DISCOVERY_RESULTS, type AdDiscoveryResult } from "./WorkerProtocol.ts";
import type { TransferBudget } from "./WorkerTransport.ts";

const origin = "https://adlibrary.ads.microsoft.com";
const api = "https://adlibrary.api.bingads.microsoft.com";
const browserPolicy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "connect-src " + api,
  "img-src data:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "sandbox allow-same-origin allow-scripts",
].join("; ");
const selector = 'a[href^="/ad/"]';
const listing = 'a[href^="/advertiser/"]';
const adId = /^\/ad\/([1-9][0-9]{0,15})$/;
const advertiserId = /^\/advertiser\/[1-9][0-9]{0,15}$/;
const apiPath = /^\/api\/v1\/(?:Ads|Advertisers)(?:\/[1-9][0-9]{0,15})?$/;
const maxBytes = 12_000_000;
const maxRequests = 100;
const timeout = 12_000;
const byteLength = (text: string) => new TextEncoder().encode(text).length;

export function isMicrosoftPageResource(value: string, method: string, type: string) {
  const url = URL.parse(value);
  if (!url || url.username || url.password || url.hash || method !== "GET" || value.length > 2_048)
    return false;
  if (url.origin === api) return ["fetch", "xhr"].includes(type) && apiPath.test(url.pathname);
  return (
    url.origin === origin &&
    !url.search &&
    ((type === "script" && /^\/static\/js\/[\w.~%-]+\.js$/.test(url.pathname)) ||
      (type === "stylesheet" && /^\/static\/css\/[\w.~%-]+\.css$/.test(url.pathname)))
  );
}

interface MicrosoftAdCard {
  path: string;
  advertiser: string;
  title: string;
  landing: string;
}

export function microsoftAdCards(cards: MicrosoftAdCard[], term: string, account?: string) {
  const host = domainInfo(term);
  return cards.flatMap((card) => {
    const id = adId.exec(card.path)?.[1];
    const domain = landingHost(card.landing);
    if (
      !id ||
      !card.advertiser ||
      !card.title ||
      (host
        ? !matchesHost(domain, host.host)
        : account
          ? card.advertiser !== account.trim()
          : !matchesName(card.advertiser, term) && !matchesName(card.title, term))
    )
      return [];
    return [
      ad({
        platform: "microsoft",
        ad_id: id,
        advertiser: card.advertiser,
        title: card.title,
        domain,
        format: "Microsoft ad",
        source_url: origin + card.path,
      }),
    ];
  });
}

export async function microsoftBrowserSearch(
  page: Page,
  query: string,
  signal: AbortSignal,
  budget: TransferBudget,
  close: () => Promise<void>,
  retry?: RetryAfter,
): Promise<AdDiscoveryResult> {
  const term = field(query.normalize("NFKC"), 201);
  if (!validTerm(term)) return { ads: [], unavailable: true };
  const host = domainInfo(term);
  if (host && !host.domain) return { ads: [], unavailable: true };
  const context = page.context();
  const session = await context.newCDPSession(page);
  const options = { signal, timeout };
  let navigation: string | null = null;
  let validDocument = false;
  let stopped = false;
  let denied = false;
  let limited = false;
  let requests = 0;
  let apiRequests = 0;
  let wireBytes = 0;
  let decodedBytes = 0;
  let pending = Promise.resolve();
  let closing: Promise<void> | undefined;
  const closeOnce = () => (closing ??= close());
  const fail = () => {
    if (stopped) return;
    stopped = true;
    void closeOnce();
  };
  const charge = (size: number, direction: "upload" | "download") => {
    if (size <= 0) return;
    wireBytes += size;
    pending = pending.then(() => budget.charge(size, direction)).catch(fail);
    if (wireBytes > maxBytes) fail();
  };
  const received = new Map<string, number>();
  session.on("Network.dataReceived", ({ requestId, dataLength, encodedDataLength }) => {
    decodedBytes += dataLength;
    received.set(requestId, (received.get(requestId) ?? 0) + encodedDataLength);
    charge(encodedDataLength, "download");
    if (decodedBytes > 2 * maxBytes) fail();
  });
  session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    charge(encodedDataLength - (received.get(requestId) ?? 0), "download");
    received.delete(requestId);
  });
  session.on("Network.loadingFailed", ({ requestId }) => received.delete(requestId));
  const topFrame = (request: Request) => {
    try {
      return request.frame() === page.mainFrame();
    } catch {
      return false;
    }
  };
  await context.addInitScript(`for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "WebTransport"]) {
    Object.defineProperty(globalThis, name, { value: undefined, configurable: false, writable: false });
  }`);
  await context.routeWebSocket("**/*", (socket) => socket.close());
  await context.route("**/*", async (route) => {
    const request = route.request();
    if (
      stopped ||
      signal.aborted ||
      !topFrame(request) ||
      request.redirectedFrom() ||
      (request.isNavigationRequest()
        ? validDocument || request.method() !== "GET" || request.url() !== navigation
        : !validDocument ||
          !isMicrosoftPageResource(request.url(), request.method(), request.resourceType()))
    ) {
      await route.abort("blockedbyclient");
      return;
    }
    if (++requests > maxRequests || (new URL(request.url()).origin === api && ++apiRequests > 5)) {
      await route.abort("blockedbyclient");
      fail();
      return;
    }
    const headers = Object.fromEntries(
      Object.entries(await request.allHeaders()).filter(
        ([name]) => !/^(?:authorization|cookie|proxy-authorization)$/i.test(name),
      ),
    );
    charge(
      byteLength(request.url()) +
        Object.entries(headers).reduce(
          (sum, [name, value]) => sum + byteLength(name + value) + 4,
          4,
        ),
      "upload",
    );
    await pending;
    if (!stopped && !signal.aborted) await route.continue({ headers });
  });
  session.on("Fetch.requestPaused", (event) => {
    const respond = async () => {
      const { requestId, responseStatusCode: status, responseHeaders, responseErrorReason } = event;
      const document = event.resourceType === "Document";
      const header = (name: string) =>
        responseHeaders?.find((entry) => entry.name.toLowerCase() === name)?.value;
      if (document || new URL(event.request.url).origin === api) {
        if (status === 429 && !limited) {
          limited = true;
          retry?.(header("retry-after"));
        }
        if (status === 401 || status === 403) denied = true;
      }
      if (
        stopped ||
        signal.aborted ||
        !status ||
        status < 200 ||
        status >= 300 ||
        responseErrorReason ||
        header("content-disposition") !== undefined ||
        (document &&
          (event.request.url !== navigation ||
            status !== 200 ||
            !/^text\/html(?:\s*;|$)/i.test(header("content-type") ?? "")))
      ) {
        await session.send(
          "Fetch.failRequest",
          { requestId, errorReason: "BlockedByClient" },
          options,
        );
        if (denied || limited) fail();
        return;
      }
      if (document) validDocument = true;
      await session.send(
        "Fetch.continueResponse",
        {
          requestId,
          responseCode: status,
          responseHeaders: [
            ...(responseHeaders ?? []).filter(({ name }) => name.toLowerCase() !== "set-cookie"),
            ...(document ? [{ name: "Content-Security-Policy", value: browserPolicy }] : []),
          ],
        },
        options,
      );
    };
    void respond().catch(fail);
  });
  session.on("Fetch.authRequired", ({ requestId }) => {
    void session
      .send(
        "Fetch.continueWithAuth",
        {
          requestId,
          authChallengeResponse: { response: "CancelAuth" },
        },
        options,
      )
      .catch(fail);
  });
  await session.send("Network.enable", {}, options);
  await session.send("Network.setBypassServiceWorker", { bypass: true }, options);
  const speed = (direction: "download" | "upload") => {
    const cap = budget.speed(direction);
    return cap === null ? -1 : (cap * 1_000_000) / 8;
  };
  await session.send(
    "Network.emulateNetworkConditions",
    {
      offline: false,
      latency: 0,
      downloadThroughput: speed("download"),
      uploadThroughput: speed("upload"),
    },
    options,
  );
  await session.send(
    "Fetch.enable",
    {
      patterns: [{ urlPattern: "*", requestStage: "Response" }],
      handleAuthRequests: true,
    },
    options,
  );
  const navigate = async (target: string) => {
    validDocument = false;
    navigation = target;
    const response = await page.goto(target, { waitUntil: "domcontentloaded", timeout });
    if (response?.status() !== 200 || !validDocument || page.url() !== target)
      throw new Error("Microsoft Ad Library page is unavailable.");
  };
  signal.addEventListener("abort", fail, { once: true });
  try {
    await navigate(`${origin}/?q=${encodeURIComponent(term)}`);
    await page.locator(`${listing}, ${selector}`).first().waitFor({ state: "visible", timeout });
    const accounts = await page.locator(listing).evaluateAll((links) =>
      links.slice(0, 12).map((link) => ({
        path: link.getAttribute("href") ?? "",
        name: (link.closest('[role="group"]')?.querySelector("h3")?.textContent ?? "").slice(
          0,
          256,
        ),
      })),
    );
    const account = host
      ? undefined
      : accounts.find(({ path, name }) => advertiserId.test(path) && matchesName(name, term));
    if (account) {
      await navigate(origin + account.path);
    } else if (!(await page.locator(selector).count())) {
      const ads = page.getByRole("tab", { name: "Ads", exact: true });
      if (!(await ads.isVisible()))
        throw new Error("Microsoft Ad Library results are unavailable.");
      await ads.click({ timeout });
    }
    await page.locator(selector).first().waitFor({ state: "visible", timeout });
    const cards = await page.locator(selector).evaluateAll(
      (links, limit) =>
        links.slice(0, limit).flatMap((link) => {
          if (!link.checkVisibility({ visibilityProperty: true, opacityProperty: true })) return [];
          const card = link.closest('[role="group"]');
          const landing = card?.querySelector('a[href^="https://"], a[href^="http://"]');
          const heading = card?.querySelector("h3");
          if (!card || !heading) return [];
          return [
            {
              path: link.getAttribute("href") ?? "",
              advertiser: (heading.textContent ?? "").slice(0, 160).trim(),
              title: (landing?.textContent || card.textContent || "").trim().slice(0, 256),
              landing: (landing?.getAttribute("href") ?? "").slice(0, 2_048),
            },
          ];
        }),
      MAX_AD_DISCOVERY_RESULTS,
    );
    const result = microsoftAdCards(cards, term, account?.name);
    await pending;
    signal.throwIfAborted();
    if (!stopped && !denied && !limited && result.length)
      return {
        ads: [...new Map(result.map((record) => [record.ad_id, record])).values()],
        unavailable: false,
      };
  } catch {
    signal.throwIfAborted();
  } finally {
    signal.removeEventListener("abort", fail);
    await closeOnce();
    await pending;
  }
  return limited
    ? { ads: [], unavailable: true, reason: "rate_limited" }
    : denied
      ? { ads: [], unavailable: true, reason: "access_denied" }
      : { ads: [], unavailable: true };
}
