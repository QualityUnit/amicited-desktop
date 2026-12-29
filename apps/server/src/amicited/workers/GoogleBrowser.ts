import type { RetryAfter } from "./AdSearchPacing.ts";
import { MAX_AD_DISCOVERY_RESULTS } from "./WorkerProtocol.ts";
import type { Page, Request } from "playwright-core";

import type { AdRequest } from "./AdBrowser.ts";
import { isAdRequestAllowed } from "./AdProviders.ts";
import type { TransferBudget } from "./WorkerTransport.ts";

const origin = "https://adstransparency.google.com";
const maxBytes = 12_000_000;
const maxDecoded = 24_000_000;
const maxRequests = 64;
const maxMarkup = 500_000;
const timeout = 15_000;
const contentPolicy = [
  "default-src 'none'",
  "script-src 'self' 'unsafe-inline' https://www.gstatic.com",
  "style-src 'self' 'unsafe-inline' https://www.gstatic.com",
  "connect-src 'self'",
  "img-src 'self' data: https://www.gstatic.com",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-src 'none'",
  "worker-src 'none'",
  "sandbox allow-same-origin allow-scripts",
].join("; ");
const searchPath = "/anji/_/rpc/SearchService/SearchCreatives";
const staticPath =
  /^\/(?:anji\/_\/(?:js|ss)\/|og\/_\/(?:js|ss)\/|acx\/transparency\/)[a-zA-Z0-9._/=,+-]+$/;
const sensitiveHeaders = new Set(["authorization", "cookie", "proxy-authorization"]);
const byteLength = (text: string) => new TextEncoder().encode(text).length;

export function isGooglePageResource(url: string, method: string, type: string) {
  const parsed = URL.parse(url);
  if (
    !parsed ||
    parsed.protocol !== "https:" ||
    parsed.port ||
    parsed.username ||
    parsed.password ||
    parsed.hash
  )
    return false;
  if (parsed.origin === origin && parsed.pathname === searchPath)
    return method === "POST" && (type === "xhr" || type === "fetch");
  return (
    method === "GET" &&
    (parsed.origin === origin || parsed.origin === "https://www.gstatic.com") &&
    (type === "script" || type === "stylesheet" || type === "image") &&
    staticPath.test(parsed.pathname)
  );
}

export async function googleBrowserRequest(
  page: Page,
  signal: AbortSignal,
  budget: TransferBudget,
  close: () => Promise<void>,
  country?: string,
  retry?: RetryAfter,
): Promise<AdRequest> {
  const context = page.context();
  const session = await context.newCDPSession(page);
  const options = { signal, timeout };
  const fail = () => {
    if (stopped) return;
    stopped = true;
    void close().catch(() => undefined);
  };
  let stopped = false;
  let url: string | undefined;
  let navigation = false;
  let validDocument = false;
  let requests = 0;
  let wireBytes = 0;
  let decodedBytes = 0;
  let pending = Promise.resolve();
  const received = new Map<string, number>();
  const charge = (size: number, direction: "upload" | "download") => {
    if (size <= 0) return;
    wireBytes += size;
    pending = pending.then(() => budget.charge(size, direction)).catch(fail);
    if (wireBytes > maxBytes) fail();
  };
  session.on("Network.dataReceived", ({ requestId, dataLength, encodedDataLength }) => {
    decodedBytes += dataLength;
    received.set(requestId, (received.get(requestId) ?? 0) + encodedDataLength);
    charge(encodedDataLength, "download");
    if (decodedBytes > maxDecoded) fail();
  });
  session.on("Network.loadingFinished", ({ requestId, encodedDataLength }) => {
    charge(encodedDataLength - (received.get(requestId) ?? 0), "download");
    received.delete(requestId);
  });
  session.on("Network.loadingFailed", ({ requestId }) => received.delete(requestId));
  const mainFrame = (request: Request) => {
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
      !url ||
      !mainFrame(request) ||
      request.redirectedFrom() ||
      (request.isNavigationRequest()
        ? navigation || request.url() !== url || request.method() !== "GET"
        : !validDocument ||
          !isGooglePageResource(request.url(), request.method(), request.resourceType()))
    ) {
      await route.abort("blockedbyclient");
      return;
    }
    if (++requests > maxRequests) {
      await route.abort("blockedbyclient");
      fail();
      return;
    }
    if (request.isNavigationRequest()) navigation = true;
    const headers = Object.fromEntries(
      Object.entries(await request.allHeaders()).filter(
        ([name]) => !sensitiveHeaders.has(name.toLowerCase()),
      ),
    );
    const uploadBytes = request.postDataBuffer()?.length ?? 0;
    if (uploadBytes > 64_000) {
      await route.abort("blockedbyclient");
      fail();
      return;
    }
    charge(
      uploadBytes +
        byteLength(request.url()) +
        Object.entries(headers).reduce(
          (sum, [name, value]) => sum + byteLength(name) + byteLength(value) + 4,
          4,
        ),
      "upload",
    );
    await pending;
    if (stopped || signal.aborted) return;
    await route.continue({ headers });
  });
  session.on("Fetch.requestPaused", (event) => {
    const respond = async () => {
      const { requestId, responseStatusCode: status, responseHeaders, responseErrorReason } = event;
      const document = event.resourceType === "Document";

      const header = (name: string) =>
        responseHeaders?.find((entry) => entry.name.toLowerCase() === name)?.value;
      if (status === 429 && (document || new URL(event.request.url).pathname === searchPath))
        retry?.(header("retry-after"));
      if (
        stopped ||
        signal.aborted ||
        !status ||
        status < 200 ||
        status >= 300 ||
        responseErrorReason ||
        ((document || new URL(event.request.url).pathname !== searchPath) &&
          header("content-disposition") !== undefined) ||
        (document &&
          (event.request.url !== url ||
            status !== 200 ||
            !/^text\/html(?:\s*;|$)/i.test(header("content-type") ?? "")))
      ) {
        await session.send(
          "Fetch.failRequest",
          { requestId, errorReason: "BlockedByClient" },
          options,
        );
        return;
      }
      if (document || header("set-cookie") !== undefined) {
        if (document) validDocument = true;
        await session.send(
          "Fetch.continueResponse",
          {
            requestId,
            responseCode: status,
            responseHeaders: [
              ...(responseHeaders ?? []).filter(({ name }) => name.toLowerCase() !== "set-cookie"),
              ...(document ? [{ name: "Content-Security-Policy", value: contentPolicy }] : []),
            ],
          },
          options,
        );
      } else {
        await session.send("Fetch.continueResponse", { requestId }, options);
      }
    };
    void respond().catch(fail);
  });
  session.on("Fetch.authRequired", ({ requestId }) => {
    void session
      .send(
        "Fetch.continueWithAuth",
        { requestId, authChallengeResponse: { response: "CancelAuth" } },
        options,
      )
      .catch(fail);
  });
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
  await session.send(
    "Fetch.enable",
    {
      patterns: [{ urlPattern: "*", requestStage: "Response" }],
      handleAuthRequests: true,
    },
    options,
  );
  return async (target, body) => {
    signal.throwIfAborted();
    if (url || body !== undefined || !isAdRequestAllowed("google", target, undefined, country))
      throw new Error("The Google Ads Transparency request is outside the permitted limits.");
    url = target;
    signal.addEventListener("abort", fail, { once: true });
    try {
      const response = await page.goto(url, { waitUntil: "domcontentloaded", timeout });
      if (response?.status() !== 200 || !validDocument || page.url() !== url)
        throw new Error("The Google Ads Transparency page is unavailable.");
      await page.locator('a[href*="/creative/"]').first().waitFor({ state: "visible", timeout });
      const markup = await page.evaluate<string>(`(() => {
        const projected = document.createElement("div");
        const visible = (element) => element.checkVisibility({ visibilityProperty: true, opacityProperty: true });
        for (const grid of document.querySelectorAll("creative-grid")) {
          const domain = grid.querySelector(".domain-title");
          if (!domain || !visible(domain)) continue;
          const group = document.createElement("creative-grid");
          const heading = document.createElement("p");
          heading.className = "domain-title";
          heading.textContent = domain.innerText.trim().slice(0, 256);
          group.append(heading);
          for (const card of [...grid.querySelectorAll("creative-preview")].slice(0, ${MAX_AD_DISCOVERY_RESULTS})) {
            if (card.closest("creative-grid") !== grid) continue;
            const advertiser = card.querySelectorAll(".advertiser-name");
            const links = card.querySelectorAll('a[href*="/creative/"]');
            if (links.length !== 1 || advertiser.length !== 1 || !visible(links[0]) || !visible(advertiser[0])) continue;
            const preview = document.createElement("creative-preview");
            const name = document.createElement("p");
            name.className = "advertiser-name";
            name.textContent = advertiser[0].innerText.trim().slice(0, 160);
            const link = document.createElement("a");
            link.setAttribute("href", links[0].getAttribute("href").slice(0, 2_048));
            preview.append(link, name);
            group.append(preview);
          }
          if (group.children.length > 1) projected.append(group);
          if (projected.children.length >= 4) break;
        }
        return projected.innerHTML;
      })()`);
      await pending;
      signal.throwIfAborted();
      if (stopped || page.url() !== url || !markup || byteLength(markup) > maxMarkup)
        throw new Error("The Google Ads Transparency cards are unavailable.");
      return markup;
    } finally {
      signal.removeEventListener("abort", fail);
      await close();
      await pending;
    }
  };
}
