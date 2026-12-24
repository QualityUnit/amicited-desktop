// @effect-diagnostics-next-line nodeBuiltinImport:off -- Serve raw HTTP fixtures to real Chromium.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";
import { chromium } from "playwright-core";
import { describe, expect, it } from "vite-plus/test";

import { adBrowserRequest, AdAccessDeniedError } from "./AdBrowser.ts";
import type { Direction } from "./WorkerTransport.ts";

describe("ad discovery Chromium network", () => {
  it("uses the browser for bounded, credential-free requests and renders only an inert preview", async () => {
    const requests: { url: string; method: string; body: string; cookie?: string | undefined }[] =
      [];
    const site = NodeHttp.createServer(async (req, res) => {
      const body = [];
      for await (const chunk of req) body.push(chunk);
      const url = req.url ?? "";
      requests.push({
        url,
        method: req.method ?? "",
        body: Buffer.concat(body).toString(),
        cookie: req.headers.cookie,
      });
      if (url === "/denied") {
        res.writeHead(403).end();
      } else if (url === "/redirect") {
        res.writeHead(302, { location: "/target" }).end();
      } else if (url === "/large") {
        res
          .writeHead(200, {
            "content-type": "text/plain",
            "content-length": 2_000_000,
          })
          .end("too large");
      } else {
        res
          .writeHead(200, {
            "content-type": "text/html",
            "set-cookie": "track=yes",
          })
          .end('<script>window.injected = true</script><img src="/tracking">Acme');
      }
    });
    try {
      await new Promise<void>((resolve, reject) => {
        site.once("error", reject).listen(0, "127.0.0.1", resolve);
      });
      const origin = `http://127.0.0.1:${(site.address() as NodeNet.AddressInfo).port}`;
      const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
      const browser = await chromium.launch(
        executablePath ? { executablePath, chromiumSandbox: true } : {},
      );
      try {
        const context = await browser.newContext({
          acceptDownloads: false,
          javaScriptEnabled: false,
          serviceWorkers: "block",
        });
        const page = await context.newPage();
        const ledger: Record<Direction, number> = { upload: 0, download: 0 };
        const request = await adBrowserRequest(
          page,
          new AbortController().signal,
          {
            speed: () => 10,
            charge: async (bytes, direction) => {
              ledger[direction] += bytes;
            },
          },
          (url) => new URL(url).origin === origin && new URL(url).pathname !== "/tracking",
        );
        await context.addCookies([{ name: "private", value: "private", url: origin }]);
        await expect(request(`${origin}/one`)).resolves.toContain("<img");
        expect(await page.locator("pre").textContent()).toContain("Acme");
        expect(await page.locator("img").count()).toBe(0);
        const frame = await page.screenshot({ scale: "css", type: "jpeg" });
        expect(frame.subarray(0, 2).toString("hex")).toBe("ffd8");
        await expect(request(`${origin}/two`, { query: "Acme" })).resolves.toContain("Acme");
        await expect(request(`${origin}/redirect`)).rejects.toThrow("unavailable");
        await expect(request(`${origin}/denied`)).rejects.toBeInstanceOf(AdAccessDeniedError);
        await expect(request(`${origin}/large`)).rejects.toThrow("download limit");
        await expect(request("http://127.0.0.1:1/blocked")).rejects.toThrow("permitted limits");
        expect(requests).toEqual([
          { url: "/one", method: "GET", body: "", cookie: undefined },
          { url: "/two", method: "POST", body: '{"query":"Acme"}', cookie: undefined },
          { url: "/redirect", method: "GET", body: "", cookie: undefined },
          { url: "/denied", method: "GET", body: "", cookie: undefined },
          { url: "/large", method: "GET", body: "", cookie: undefined },
        ]);
        expect(ledger.upload).toBeGreaterThan(0);
        expect(ledger.download).toBeGreaterThan(0);
      } finally {
        await browser.close();
      }
    } finally {
      site.closeAllConnections();
      await new Promise<void>((resolve) => site.close(() => resolve()));
    }
  });
});
