// @effect-diagnostics-next-line nodeBuiltinImport:off -- Local HTTP server exercises streamed scanner responses.
import * as NodeHttp from "node:http";
import type * as NodeNet from "node:net";

import { expect, it, vi } from "vite-plus/test";

import { scanPartnerPage } from "./PartnerScan.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import { PARTNER_SCAN_MAX_BYTES } from "./WorkerProtocol.ts";
import type { TransferBudget } from "./WorkerTransport.ts";

const fixture = vi.hoisted(() => ({ port: 0 }));
vi.mock("node:http", async (importOriginal) => {
  const actual = await importOriginal<typeof NodeHttp>();
  return {
    ...actual,
    request: (
      url: URL,
      options: NodeHttp.RequestOptions,
      respond: (response: NodeHttp.IncomingMessage) => void,
    ) => actual.request(url, { ...options, port: fixture.port }, respond),
  };
});
vi.mock("@amicited/tools/public-address", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@amicited/tools/public-address")>();
  return {
    ...actual,
    checkedAddresses: (host: string, signal?: AbortSignal) =>
      ["scan.example.com", "other.example.com", "scan.example.org"].includes(host)
        ? Promise.resolve([{ address: "127.0.0.1", family: 4 }])
        : actual.checkedAddresses(host, signal),
  };
});

it("scans only the assigned public page and returns complete, conditional, and bounded results", async () => {
  let clock = 0;
  const time = vi.spyOn(performance, "now").mockImplementation(() => clock);
  const gotSlowRequest = Promise.withResolvers<void>();
  const requests: { path: string; headers: NodeHttp.IncomingHttpHeaders }[] = [];
  const page = (html: string) => `<!doctype html><html><body>${html}</body></html>`;
  const site = NodeHttp.createServer((request, response) => {
    const path = request.url ?? "";
    requests.push({ path, headers: request.headers });
    if (path !== "/page?keep=a%2Bb") clock += 15_000;
    switch (path) {
      case "/page?keep=a%2Bb":
        response
          .writeHead(200, {
            "content-type": "text/html; charset=utf-8",
            etag: '"fresh"',
            "last-modified": "Wed, 21 Oct 2015 07:28:00 GMT",
          })
          .end(
            page(`
          <main><a href="https://partner.example.org/path?x=1&y=two#remove" rel="SPONSORED  nofollow <unsafe> onclick=bad">A</a>
          <a href="https://partner.example.org/path?token=redacted#other" rel="nofollow sponsored">B</a>
          <nav><a href="https://partner.example.org/path?x=1&y=two" rel="sponsored nofollow">C</a></nav></main>
          <a href="https://example.com/">Parent</a><a href="https://shop.example.com/">Sibling</a>
          <a href="/relative">Internal</a><a href="http://127.0.0.1/secret">Private</a>
          <a href="http://[::1]/secret">Private IPv6</a><a href="https://partner.example.org:8443/path">Port</a>
          <a href="https://partner.example.org/&lt;img&gt;">Markup</a>
          <a href="https://partner.example.org/&quot;quoted">Quote</a>
          <a href="https://partner.example.org/&#96;code">Backtick</a>
          <a href="https://partner.example.org/escaped%3Cpath%3E" rel="X:Y a.b_1-0 #bad">Public</a>
          <a href="https://1.1.1.1/">Public IP</a><a href="https://[2606:4700:4700::1111]/">IPv6</a>
          <a href="https://docs.example.invalid/">Placeholder</a><a href="https://co.uk/">Suffix</a>
          <a href="https://bad_label.example.org/">Invalid host</a>
          <iframe src="http://127.0.0.1/secret"></iframe><img src="/tracking"><script src="/tracking"></script>
          ${Array.from({ length: 70 }, (_, index) => `<a href="https://partners.example.org/${index}">Partner</a>`).join("")}
        `),
          );
        return;
      case "/with-base":
        response
          .writeHead(200, { "content-type": "text/html" })
          .end(
            '<!doctype html><head><base href="https://partner.example.org/folder/"></head><footer><a href="../meet?p=2#x">Meet</a></footer>',
          );
        return;
      case "/unchanged":
        response.writeHead(304, { etag: '"fresh"' }).end();
        return;
      case "/redirect":
        response.writeHead(302, { location: "/target" }).end();
        return;
      case "/backoff":
        response.writeHead(429, { "retry-after": "864000" }).end("Try again later");
        return;
      case "/too-many":
        response
          .writeHead(200, { "content-type": "text/html" })
          .end(
            page(
              Array.from(
                { length: 1001 },
                (_, index) => `<a href="https://partners.example.org/${index}">Partner</a>`,
              ).join(""),
            ),
          );
        return;
      case "/long-url":
        response
          .writeHead(200, { "content-type": "text/html" })
          .end(page(`<a href="https://partners.example.org/${"a".repeat(2048)}">Partner</a>`));
        return;
      case "/oversize":
        response.writeHead(200, { "content-type": "text/html" });
        response.write(Buffer.alloc(PARTNER_SCAN_MAX_BYTES, " "));
        response.end("<p>more</p>");
        return;
      case "/invalid-validators":
        response
          .writeHead(200, {
            "content-type": "text/html",
            etag: "unquoted",
            "last-modified": "Wed, 31 Feb 2016 07:28:00 GMT",
          })
          .end(page("<p>Valid page</p>"));
        return;
      case "/empty-body":
        response.writeHead(200, { "content-type": "text/html" }).end();
        return;
      case "/slow":
        gotSlowRequest.resolve();
        return;
      default:
        response.writeHead(200, { "content-type": "text/html" }).end(page("<p>Empty</p>"));
    }
  });
  const origin = "http://scan.example.com";
  const signal = new AbortController().signal;
  let received = 0;
  const budget: TransferBudget = {
    speed: () => null,
    charge: async (bytes, direction) => {
      if (direction === "download") received += bytes;
    },
  };
  const scanner = (path: string) =>
    scanPartnerPage(origin + path, {}, signal, budget, () => undefined);
  try {
    await new Promise<void>((resolve, reject) => {
      site.once("error", reject).listen(0, "127.0.0.1", resolve);
    });
    fixture.port = (site.address() as NodeNet.AddressInfo).port;
    for (const unsafe of [
      "http://127.1/secret",
      "https://printer.corp/",
      "https://router.home.arpa/",
      "https://intranet.local/",
      "https://8.8.8.8/",
      "https://[2606:4700:4700::1111]/",
      "http://168.63.129.16/",
      "http://[64:ff9b::a83f:8110]/",
      "http://[fec0::1]/",
      "http://[::ffff:10.0.0.1]/",
      "http://[fc00::1]/",
      "http://[fe80::1]/",
      "http://[::ffff:127.0.0.1]/secret",
      "http://169.254.169.254/meta-data/",
      "http://someone@scan.example.com/page",
      "http://scan.example.com:81/page",
    ]) {
      await expect(
        scanPartnerPage(unsafe, {}, signal, budget, () => undefined),
      ).resolves.toMatchObject({ scan_status: "denied", download_bytes: 0, links: [] });
    }
    expect(requests).toEqual([]);

    const first = await scanner("/page?keep=a%2Bb");
    expect(first).toMatchObject({
      scan_status: "complete",
      etag: '"fresh"',
      last_modified: "Wed, 21 Oct 2015 07:28:00 GMT",
    });
    const duplicate = new AbortController();
    const reachedGate = Promise.withResolvers<void>();
    const sibling = workerBrowser(async () => {
      throw new Error("Unexpected browser context");
    }).execute(
      {
        assignment_id: "97a94a78-d313-4713-880a-d645afd20dad",
        task_id: "c600767c-af70-4692-9f20-0192e411ed50",
        slot: 2,
        version: 1,
        kind: "website.discover_external_links",
        estimated_reward_credits: 0,
        peer_check: true,
        expires_at: "2030-01-01T00:00:00Z",
        input: {
          url: "https://other.example.com/early",
          html: "",
          viewer_allowed: false,
          scan: {},
        },
      },
      duplicate.signal,
      () => undefined,
      {
        speed: () => null,
        charge: async () => reachedGate.resolve(),
      },
    );
    await reachedGate.promise;
    const parallel = await scanPartnerPage(
      "http://scan.example.org/parallel",
      {},
      signal,
      budget,
      () => undefined,
    );
    expect(parallel.scan_status).toBe("complete");
    duplicate.abort(new Error("Paused"));
    await expect(sibling).rejects.toThrow("Paused");
    expect(requests.map(({ path }) => path)).toEqual(["/page?keep=a%2Bb", "/parallel"]);
    expect(first.download_bytes + parallel.download_bytes).toBe(received);
    expect(first.links).toHaveLength(73);
    expect(first.links[2]).toMatchObject({
      url: "https://partner.example.org/escaped%3Cpath%3E",
      rel: "a.b_1-0 x:y",
    });
    expect(first.links.slice(0, 2)).toEqual([
      {
        url: "https://partner.example.org/path",
        count: 2,
        rel: "nofollow sponsored",
        placement: "main",
      },
      {
        url: "https://partner.example.org/path",
        count: 1,
        rel: "nofollow sponsored",
        placement: "nav",
      },
    ]);
    expect(requests[0]).toMatchObject({
      path: "/page?keep=a%2Bb",
      headers: { "user-agent": "AmICitedPartnerScan" },
    });
    expect(requests[0]?.headers.cookie).toBeUndefined();
    expect(requests[0]?.headers.authorization).toBeUndefined();
    await expect(scanner("/with-base")).resolves.toMatchObject({
      scan_status: "complete",
      links: [{ url: "https://partner.example.org/meet", count: 1, rel: "", placement: "footer" }],
    });
    const unchanged = await scanPartnerPage(
      origin + "/unchanged",
      {
        etag: 'W/"old"',
        last_modified: "Wed, 21 Oct 2015 07:28:00 GMT",
      },
      signal,
      budget,
      () => undefined,
    );
    expect(unchanged).toEqual({
      scan_status: "unchanged",
      links: [],
      etag: '"fresh"',
      download_bytes: 0,
    });
    expect(requests.at(-1)?.headers).toMatchObject({
      "if-none-match": 'W/"old"',
      "if-modified-since": "Wed, 21 Oct 2015 07:28:00 GMT",
    });
    await expect(
      scanPartnerPage(
        origin + "/unchanged",
        { etag: "bad\r\nCookie: personal" },
        signal,
        budget,
        () => undefined,
      ),
    ).resolves.toMatchObject({ scan_status: "failed" });
    expect(requests.at(-1)?.headers["if-none-match"]).toBeUndefined();
    await expect(scanner("/redirect")).resolves.toMatchObject({ scan_status: "denied" });
    await expect(scanner("/backoff")).resolves.toMatchObject({
      scan_status: "denied",
      retry_after_seconds: 604800,
    });
    await expect(scanner("/too-many")).resolves.toMatchObject({
      scan_status: "incomplete",
      links: [],
    });
    await expect(scanner("/long-url")).resolves.toMatchObject({
      scan_status: "incomplete",
      links: [],
    });
    await expect(scanner("/oversize")).resolves.toMatchObject({
      scan_status: "incomplete",
      links: [],
      download_bytes: PARTNER_SCAN_MAX_BYTES,
    });
    await expect(scanner("/empty-body")).resolves.toMatchObject({
      scan_status: "incomplete",
      links: [],
    });
    const invalidValidators = await scanner("/invalid-validators");
    expect(invalidValidators.scan_status).toBe("complete");
    expect(invalidValidators).not.toHaveProperty("etag");
    expect(invalidValidators).not.toHaveProperty("last_modified");
    await expect(scanner("/valid-empty")).resolves.toMatchObject({
      scan_status: "complete",
      links: [],
    });

    const controller = new AbortController();
    const running = scanPartnerPage(
      origin + "/slow",
      {},
      controller.signal,
      budget,
      () => undefined,
    );
    const cancelled = expect(running).rejects.toThrow("Paused");
    await gotSlowRequest.promise;
    controller.abort(new Error("Paused"));
    await cancelled;
    expect(requests.map(({ path }) => path)).toEqual([
      "/page?keep=a%2Bb",
      "/parallel",
      "/with-base",
      "/unchanged",
      "/unchanged",
      "/redirect",
      "/backoff",
      "/too-many",
      "/long-url",
      "/oversize",
      "/empty-body",
      "/invalid-validators",
      "/valid-empty",
      "/slow",
    ]);
  } finally {
    time.mockRestore();
    site.closeAllConnections();
    await new Promise<void>((resolve) => site.close(() => resolve()));
  }
});
