// @effect-diagnostics-next-line nodeBuiltinImport:off -- Serve a private fixture to the real browser.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import { chromium } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";

import { AdSearchPacing } from "./AdSearchPacing.ts";
import { metaBrowser } from "./MetaBrowser.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import type { WorkerAssignment } from "./WorkerProtocol.ts";
import type { TransferBudget } from "./WorkerTransport.ts";

vi.mock("./AdProviders.ts", () => ({
  isAdRequestAllowed: (platform: string, url: string) => {
    const target = new URL(url);
    return (
      platform === "meta" &&
      target.hostname === "127.0.0.1" &&
      [
        "/ads/library/",
        "/denied",
        "/retry",
        "/limited",
        "/slow",
        "/continue",
        "/continue-twice",
        "/unrelated",
        "/abort-grace",
      ].includes(target.pathname)
    );
  },
  discoverAds: async ({ query }: { query: string }, request: (url: string) => Promise<string>) => {
    try {
      await request(query);
      return { ads: [], unavailable: false };
    } catch {
      return { ads: [], unavailable: true };
    }
  },
}));

const assignment = (url: string, viewerAllowed: boolean): WorkerAssignment => ({
  assignment_id: "00000000-0000-4000-8000-000000000001",
  task_id: "00000000-0000-4000-8000-000000000002",
  slot: 1,
  kind: "ads.discover",
  version: 1,
  expires_at: "2030-01-01",
  input: {
    url,
    html: "",
    viewer_allowed: viewerAllowed,
    discovery: { query: url, platform: "meta" },
  },
});

it("navigates the dedicated worker, streams only the matching page, and handles denial and cancellation", async () => {
  const paths: string[] = [];
  const bodyLength = 8_192;
  const navigating = Promise.withResolvers<void>();
  const graceNavigating = Promise.withResolvers<void>();
  const site = NodeHttp.createServer((request, response) => {
    const target = new URL(request.url ?? "/", "http://localhost");
    const path = target.pathname;
    paths.push(path);
    if (path === "/navigation-upload" && request.method === "POST") {
      request.resume();
      request.once("end", () => response.writeHead(204).end());
    } else if (path === "/retry") {
      response
        .writeHead(429, { "content-type": "text/html", "retry-after": "25" })
        .end("Too many requests");
    } else if (path === "/limited") {
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          `<script>fetch('/api/graphql/',{method:"POST"}).then(r=>r.json()).then(()=>document.body.textContent="No ads match your search criteria")</script><body></body>`,
        );
    } else if (path === "/api/graphql/") {
      response
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ errors: [{ code: 1675004 }] }));
    } else if (path === "/denied") {
      response.writeHead(403, { "content-type": "text/html" }).end("<h1>Access denied</h1>");
    } else if (
      (path === "/continue" && paths.filter((seen) => seen === path).length === 1) ||
      (path === "/continue-twice" && paths.filter((seen) => seen === path).length <= 2)
    ) {
      response
        .writeHead(403, { "content-type": "text/html" })
        .end(
          "<p>Library ID: 999999999</p><script>window.addEventListener('load', () => location.reload());</script>",
        );
    } else if (path === "/unrelated") {
      response
        .writeHead(403, { "content-type": "text/html" })
        .end('<iframe src="/ads/library/?q=Airbnb"></iframe>');
    } else if (path === "/abort-grace") {
      response.writeHead(403, { "content-type": "text/html" }).end("<h1>Access denied</h1>");
      graceNavigating.resolve();
    } else if (path === "/slow") {
      navigating.resolve();
    } else {
      if (target.searchParams.has("view_all_page_id")) {
        target.searchParams.set("start_date[min]", "");
        target.searchParams.set("start_date[max]", "");
      }
      const next = target.searchParams.has("view_all_page_id")
        ? target.searchParams.toString()
        : new URLSearchParams({
            "sort_data[mode]": "total_impressions",
            is_targeted_country: "false",
            q: target.searchParams.get("q") === "Switch" ? "Other" : "Airbnb",
          }).toString();
      const render =
        'document.body.insertAdjacentHTML("beforeend", "<article><p>Library ID: 123456789</p></article>");';
      const script =
        paths.length === 1
          ? `const load = (src) => new Promise((resolve) => {
               const image = new Image();
               image.onload = image.onerror = resolve;
               image.src = src;
             });
             Promise.all(Array.from({length: 550}, (_, i) => [
               load("data:image/svg+xml," + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" id="' + i + '"/>')),
               load("/blocked-resource/" + i),
             ]).flat())
               .then(() => fetch("/navigation-upload", {method:"POST",body:"x".repeat(${bodyLength})}))
               .then(() => {${render}});`
          : render;
      response
        .writeHead(200, { "content-type": "text/html" })
        .end(
          `<html><body><p>Unrelated browser content</p><script>history.replaceState(null, "", "?${next}");${script}</script></body></html>`,
        );
    }
  });
  const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
  try {
    await new Promise<void>((resolve, reject) => {
      site.once("error", reject).listen(0, "127.0.0.1", resolve);
    });
    const origin = `http://127.0.0.1:${(site.address() as NodeNet.AddressInfo).port}`;
    const browser = await chromium.launch(
      executablePath ? { executablePath, chromiumSandbox: true } : {},
    );
    try {
      const openContext = () =>
        browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
      const openNative = async () => {
        const context = await openContext();
        await context.route("**/*", (route) => {
          const request = route.request();
          const target = new URL(request.url());
          const allowed =
            target.origin === origin &&
            (request.isNavigationRequest() ||
              (["/navigation-upload", "/api/graphql/"].includes(target.pathname) &&
                request.method() === "POST"));
          return allowed ? route.continue() : route.abort("blockedbyclient");
        });
        return { page: await context.newPage(), close: () => context.close() };
      };
      const signal = new AbortController().signal;
      let received = 0;
      let uploaded = 0;
      const budget: TransferBudget = {
        speed: () => 10,
        charge: async (bytes, direction) => {
          if (direction === "download") received += bytes;
          else uploaded += bytes;
        },
      };
      const success = await openNative();
      const network = await success.page.context().newCDPSession(success.page);
      let localAttempts = 0;
      let blockedAttempts = 0;
      network.on("Network.requestWillBeSent", ({ request }) => {
        if (request.url.startsWith("data:")) localAttempts += 1;
        if (request.url.startsWith(`${origin}/blocked-resource/`)) blockedAttempts += 1;
      });
      await network.send("Network.enable");
      const url = `${origin}/ads/library/?q=Airbnb`;
      const readAds = vi.fn(async () => ({
        html: await success.page.locator("article").innerHTML(),
      }));
      const rendered = Promise.withResolvers<boolean>();
      const excluded = Array.from({ length: 100 }, (_, index) => String(100000 + index));
      const worker = await metaBrowser(
        success.page,
        signal,
        budget,
        success.close,
        () => rendered.resolve(success.page.url().includes("total_impressions")),
        readAds,
        "SK",
        "104007422384508",
        excluded,
        "2026-11-01",
        "2026-11-30",
      );
      expect(worker.isPublicPage()).toBe(false);
      await expect(worker.request(`${origin}/private`)).rejects.toThrow("permitted limits");
      await expect(worker.request(url)).resolves.toContain("Library ID: 123456789");
      expect(await rendered.promise).toBe(true);
      expect(worker.isPublicPage()).toBe(true);
      expect(readAds).toHaveBeenCalledExactlyOnceWith(url, signal, excluded);
      expect((await success.page.screenshot({ type: "jpeg" })).subarray(0, 2).toString("hex")).toBe(
        "ffd8",
      );
      expect(received).toBeGreaterThan(0);
      expect(uploaded).toBeGreaterThanOrEqual(bodyLength);
      expect(localAttempts + blockedAttempts).toBeGreaterThan(1024);
      expect(localAttempts).toBeGreaterThan(192);
      expect(blockedAttempts).toBeGreaterThan(192);
      await success.close();

      const active = await openNative();
      const today = "2026-12-19";
      vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(today) });
      const tomorrow = "2026-12-20";
      const activeUrl = `${origin}/ads/library/?country=SK&active_status=active&view_all_page_id=104007422384508&sort_data%5Bmode%5D=relevancy_monthly_grouped&start_date%5Bmin%5D=2000-01-01&start_date%5Bmax%5D=${tomorrow}`;
      const activeRead = vi.fn(async () => ({
        html: await active.page.locator("article").innerHTML(),
      }));
      const activeWorker = await metaBrowser(
        active.page,
        signal,
        budget,
        active.close,
        () => undefined,
        activeRead,
        "SK",
        "104007422384508",
        undefined,
        "2000-01-01",
        today,
        false,
        false,
        true,
      );
      await expect(activeWorker.request(activeUrl)).resolves.toContain("123456789");
      expect(activeRead).toHaveBeenCalledExactlyOnceWith(activeUrl, signal, undefined);
      expect(activeWorker.isPublicPage()).toBe(true);
      vi.useRealTimers();
      await active.close();

      const organic = await openNative();
      const organicRead = vi.fn(async () => ({
        html: await organic.page.locator("article").innerHTML(),
      }));
      const organicWorker = await metaBrowser(
        organic.page,
        signal,
        budget,
        organic.close,
        () => undefined,
        organicRead,
      );
      await expect(organicWorker.request(`${origin}/continue?q=Airbnb`)).resolves.toContain(
        "123456789",
      );
      expect(organicRead).toHaveBeenCalledOnce();
      expect(organicWorker.accessDenied()).toBe(false);
      expect(organicWorker.isPublicPage()).toBe(true);
      await organic.close();

      const twice = await openNative();
      const twiceRead = vi.fn(async () => ({
        html: await twice.page.locator("article").innerHTML(),
      }));
      const twiceWorker = await metaBrowser(
        twice.page,
        signal,
        budget,
        twice.close,
        () => undefined,
        twiceRead,
      );
      await expect(twiceWorker.request(`${origin}/continue-twice?q=Airbnb`)).resolves.toContain(
        "123456789",
      );
      expect(twiceRead).toHaveBeenCalledOnce();
      expect(twiceWorker.accessDenied()).toBe(false);
      await twice.close();

      const moved = await openNative();
      const movedWorker = await metaBrowser(
        moved.page,
        signal,
        budget,
        moved.close,
        () => undefined,
        readAds,
      );
      await expect(movedWorker.request(`${origin}/ads/library/?q=Switch`)).rejects.toThrow(
        "unavailable",
      );
      expect(movedWorker.isPublicPage()).toBe(false);
      await moved.close();

      const loadingFrame = Promise.withResolvers<string | null>();
      const denialFrame = Promise.withResolvers<string | null>();
      const denied = await openNative();
      const deniedWorker = workerBrowser(openContext, async () => {
        await loadingFrame.promise;
        return denied;
      });
      const result = await deniedWorker.execute(
        assignment(`${origin}/denied`, true),
        signal,
        (step, view) => {
          if (step === "loading") void view?.capture().then(loadingFrame.resolve);
          if (step === "extracting") void view?.capture().then(denialFrame.resolve);
        },
        budget,
      );
      expect(result).toEqual({ ads: [], unavailable: true, reason: "access_denied" });
      expect(await loadingFrame.promise).toMatch(/^data:image\/jpeg;base64,/);
      expect(await denialFrame.promise).toMatch(/^data:image\/jpeg;base64,/);
      expect(denied.page.isClosed()).toBe(true);

      let elapsed = 0;
      const delays: number[] = [];
      const pacing = new AdSearchPacing(
        () => elapsed,
        async (ms) => {
          delays.push(ms);
          elapsed += ms;
        },
      );
      const retryWorker = workerBrowser(openContext, openNative, pacing);
      expect(
        await retryWorker.execute(assignment(`${origin}/retry`, false), signal, () => {}, budget),
      ).toEqual({ ads: [], unavailable: true, reason: "rate_limited" });
      expect(delays).toEqual([30000]);
      const limitedWorker = workerBrowser(openContext, openNative, pacing);
      expect(
        await limitedWorker.execute(
          assignment(`${origin}/limited`, false),
          signal,
          () => {},
          budget,
        ),
      ).toEqual({ ads: [], unavailable: true, reason: "rate_limited" });

      expect(delays).toEqual([30000, 30000, 30000]);

      const unrelated = await openNative();
      const unrelatedWorker = await metaBrowser(
        unrelated.page,
        signal,
        budget,
        unrelated.close,
        () => undefined,
        readAds,
      );
      await expect(unrelatedWorker.request(`${origin}/unrelated`)).rejects.toThrow("unavailable");
      expect(unrelatedWorker.accessDenied()).toBe(true);
      expect(unrelatedWorker.isPublicPage()).toBe(false);
      await unrelated.close();

      const graceCancel = new AbortController();
      const gracePage = await openNative();
      const graceWorker = workerBrowser(openContext, async () => gracePage);
      const waiting = graceWorker.execute(
        assignment(`${origin}/abort-grace`, false),
        graceCancel.signal,
        () => undefined,
        budget,
      );
      const graceCancelled = expect(waiting).rejects.toThrow("Paused in grace period");
      await graceNavigating.promise;
      graceCancel.abort(new Error("Paused in grace period"));
      await graceCancelled;
      expect(gracePage.page.isClosed()).toBe(true);

      const cancelling = new AbortController();
      const slow = await openNative();
      const slowWorker = workerBrowser(openContext, async () => slow);
      const running = slowWorker.execute(
        assignment(`${origin}/slow`, false),
        cancelling.signal,
        () => undefined,
        budget,
      );
      const cancelled = expect(running).rejects.toThrow("Worker paused");
      await navigating.promise;
      cancelling.abort(new Error("Worker paused"));
      await cancelled;
      expect(slow.page.isClosed()).toBe(true);

      const capped = await openNative();
      const stop = vi.fn(capped.close);
      const cappedWorker = await metaBrowser(
        capped.page,
        signal,
        {
          speed: () => 10,
          charge: async (_bytes, direction) => {
            if (direction === "download") throw new Error("Budget exhausted");
          },
        },
        stop,
        () => undefined,
        readAds,
      );
      await expect(cappedWorker.request(url)).rejects.toThrow();
      expect(stop).toHaveBeenCalledOnce();
      await stop.mock.results[0]?.value;
      expect(capped.page.isClosed()).toBe(true);
      expect(readAds).toHaveBeenCalledOnce();
      expect(paths).toEqual([
        "/ads/library/",
        "/navigation-upload",
        "/ads/library/",
        "/continue",
        "/continue",
        "/continue-twice",
        "/continue-twice",
        "/continue-twice",
        "/ads/library/",
        "/denied",
        "/retry",
        "/retry",
        "/limited",
        "/api/graphql/",
        "/limited",
        "/api/graphql/",
        "/unrelated",
        "/ads/library/",
        "/abort-grace",
        "/slow",
        "/ads/library/",
      ]);
    } finally {
      await browser.close();
    }
  } finally {
    vi.useRealTimers();
    site.closeAllConnections();
    await new Promise<void>((resolve) => site.close(() => resolve()));
  }
});
