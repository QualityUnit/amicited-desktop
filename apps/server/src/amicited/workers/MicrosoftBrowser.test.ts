// @effect-diagnostics nodeBuiltinImport:off -- Serve a loopback TLS fixture to Chromium.
import * as NodeChildProcess from "node:child_process";
import * as NodeCrypto from "node:crypto";
import * as NodeFS from "node:fs";
import * as NodeHttps from "node:https";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";
import { expect, test } from "vite-plus/test";

import { AdSearchPacing } from "./AdSearchPacing.ts";
import { isMicrosoftPageResource, microsoftAdCards } from "./MicrosoftBrowser.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import type { Direction } from "./WorkerTransport.ts";

const origin = "https://adlibrary.ads.microsoft.com";
const api = "https://adlibrary.api.bingads.microsoft.com";

function fixtureTls() {
  const directory = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "amicited-microsoft-test-"));
  const key = NodePath.join(directory, "fixture.key");
  const cert = NodePath.join(directory, "fixture.crt");
  try {
    NodeChildProcess.execFileSync(
      "openssl",
      [
        "req",
        "-x509",
        "-newkey",
        "ec",
        "-pkeyopt",
        "ec_paramgen_curve:prime256v1",
        "-nodes",
        "-days",
        "1",
        "-subj",
        "/CN=adlibrary.ads.microsoft.com",
        "-addext",
        "subjectAltName=DNS:adlibrary.ads.microsoft.com,DNS:adlibrary.api.bingads.microsoft.com",
        "-keyout",
        key,
        "-out",
        cert,
      ],
      { stdio: "ignore" },
    );
    return { key: NodeFS.readFileSync(key), cert: NodeFS.readFileSync(cert) };
  } finally {
    NodeFS.rmSync(directory, { recursive: true, force: true });
  }
}

test("isolates rendering to the official Microsoft library resources", () => {
  expect(isMicrosoftPageResource(`${origin}/static/js/app.012.js`, "GET", "script")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads?advertiserId=123`, "GET", "fetch")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Advertisers`, "GET", "xhr")).toBe(true);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads`, "POST", "fetch")).toBe(false);
  expect(isMicrosoftPageResource(`${api}/api/v1/Ads`, "GET", "document")).toBe(false);
  expect(isMicrosoftPageResource(`${api}/tracking`, "GET", "fetch")).toBe(false);
  expect(isMicrosoftPageResource(`${origin}.evil.test/static/js/app.js`, "GET", "script")).toBe(
    false,
  );
  expect(isMicrosoftPageResource(`${origin}/ad/12`, "GET", "document")).toBe(false);
  expect(isMicrosoftPageResource("https://127.0.0.1/static/js/app.js", "GET", "script")).toBe(
    false,
  );
});

test("returns only ads with a proven advertiser or destination and a valid official link", () => {
  const card = {
    advertiser: "Amazon Europe Core S.à r.l.",
    landing: "https://www.amazon.de/",
    path: "/ad/79920846418410",
    title: "Power tools",
  };
  expect(
    microsoftAdCards(
      [
        card,
        { ...card, path: "https://other.invalid/ad/9" },
        { ...card, advertiser: "Other", path: "/ad/10" },
      ],
      "Amazon",
      card.advertiser,
    ),
  ).toEqual([
    expect.objectContaining({
      ad_id: "79920846418410",
      domain: "amazon.de",
      advertiser: card.advertiser,
      title: "Power tools",
      source_url: `${origin}/ad/79920846418410`,
    }),
  ]);
  expect(microsoftAdCards([card], "amazon.de")).toHaveLength(1);
  expect(
    microsoftAdCards([{ ...card, landing: "https://amazon.de.evil.test/" }], "amazon.de"),
  ).toEqual([]);
  expect(microsoftAdCards([card], "Office 365")).toEqual([]);
});

const microsoftSearch = (
  worker: ReturnType<typeof workerBrowser>,
  query: string,
  ledger: Record<Direction, number>,
) =>
  worker.execute(
    {
      assignment_id: "00000000-0000-4000-8000-000000000001",
      task_id: "00000000-0000-4000-8000-000000000002",
      slot: 1,
      kind: "ads.discover",
      version: 1,
      expires_at: "2030-01-01",
      estimated_reward_credits: 0,
      input: {
        url: `${origin}/`,
        html: "",
        viewer_allowed: false,
        discovery: { platform: "microsoft", query },
      },
    },
    AbortSignal.timeout(35_000),
    () => undefined,
    {
      speed: () => null,
      charge: async (bytes, direction) => {
        ledger[direction] += bytes;
      },
    },
  );

test.each([200, 403, 429])(
  "reports ads or the provider restriction from Chromium (HTTP %s)",
  async (status) => {
    const requests: string[] = [];
    const waits: number[] = [];
    let now = 0;
    const pacing = new AdSearchPacing(
      () => now,
      async (ms) => {
        waits.push(ms);
        now += ms;
      },
    );
    const tls = fixtureTls();
    const site = NodeHttps.createServer(tls, (request, response) => {
      const url = `https://${request.headers.host}${request.url}`;
      requests.push(url);
      if (url === `${origin}/?q=Amazon`) {
        response.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html>
          <main></main><script>
            fetch("${api}/api/v1/Ads").then((response) => response.json()).then(({ advertiser }) => {
              const card = document.createElement("article");
              card.setAttribute("role", "group");
              const title = document.createElement("h3");
              title.textContent = advertiser;
              const landing = document.createElement("a");
              landing.href = "https://www.amazon.de/";
              landing.textContent = "Power tools";
              const details = document.createElement("a");
              details.href = "/ad/123";
              details.textContent = "Ad details";
              card.append(title, landing, details);
              document.querySelector("main").append(card);
            });
          </script>`);
      } else if (url === `${api}/api/v1/Ads`) {
        response
          .writeHead(status, {
            "access-control-allow-origin": origin,
            "content-type": "application/json",
            ...(status === 429 ? { "retry-after": "60" } : {}),
          })
          .end(JSON.stringify({ advertiser: "Amazon Europe" }));
      } else {
        response.writeHead(404).end();
      }
    });
    try {
      await new Promise<void>((resolve, reject) => {
        site.once("error", reject).listen(0, "127.0.0.1", resolve);
      });
      const address = site.address();
      if (!address || typeof address === "string") throw new Error("Missing fixture address.");
      const destination = `127.0.0.1:${address.port}`;
      const publicKey = new NodeCrypto.X509Certificate(tls.cert).publicKey;
      const fingerprint = NodeCrypto.createHash("sha256")
        .update(publicKey.export({ format: "der", type: "spki" }))
        .digest("base64");
      const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
      const browser = await chromium.launch({
        ...(executablePath ? { executablePath, chromiumSandbox: true } : {}),
        args: [
          "--no-proxy-server",
          `--host-resolver-rules=MAP ${new URL(origin).hostname} ${destination},MAP ${new URL(api).hostname} ${destination},MAP * ~NOTFOUND`,
          `--ignore-certificate-errors-spki-list=${fingerprint}`,
        ],
      });
      await using _closeBrowser = { [Symbol.asyncDispose]: () => browser.close() };
      const worker = workerBrowser(
        (render) =>
          browser.newContext({
            acceptDownloads: false,
            serviceWorkers: "block",
            javaScriptEnabled: render === "google",
          }),
        undefined,
        pacing,
      );
      const ledger: Record<Direction, number> = { upload: 0, download: 0 };
      const result = await microsoftSearch(worker, "Amazon", ledger);
      const searchRequests = [`${origin}/?q=Amazon`, `${api}/api/v1/Ads`];
      expect(requests).toEqual(
        status === 429 ? [...searchRequests, ...searchRequests] : searchRequests,
      );
      expect(waits).toEqual(status === 429 ? [60_000] : []);
      if (status === 200) {
        expect(result).toMatchObject({
          unavailable: false,
          ads: [
            {
              ad_id: "123",
              advertiser: "Amazon Europe",
              domain: "amazon.de",
              source_url: `${origin}/ad/123`,
              title: "Power tools",
            },
          ],
        });
        expect(ledger.download).toBeGreaterThan(0);
      } else {
        expect(result).toEqual({
          ads: [],
          unavailable: true,
          reason: status === 403 ? "access_denied" : "rate_limited",
        });
      }
      expect(ledger.upload).toBeGreaterThan(0);
      expect(browser.contexts()).toHaveLength(0);
    } finally {
      site.closeAllConnections();
      await new Promise<void>((resolve) => site.close(() => resolve()));
    }
  },
);

test.runIf(process.env.AMICITED_MICROSOFT_LIVE_TEST === "1").each([
  ["Amazon", /^Amazon Europe/i],
  ["help desk", /help[^\p{L}\p{N}]+desk\b/iu],
] as const)(
  "finds verified public Microsoft ads for '%s' through the isolated Chromium worker",
  async (query, match) => {
    const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
    if (!executablePath) throw new Error("Set AMICITED_WORKER_TEST_CHROME to a sandboxed browser.");
    const browser = await chromium.launch({ executablePath, chromiumSandbox: true });
    try {
      const navigations: string[] = [];
      const worker = workerBrowser(async (render) => {
        const context = await browser.newContext({
          acceptDownloads: false,
          serviceWorkers: "block",
          javaScriptEnabled: render === "google",
        });
        context.on("request", (request) => {
          if (request.isNavigationRequest()) navigations.push(request.url());
        });
        return context;
      });
      const ledger: Record<Direction, number> = { upload: 0, download: 0 };
      const result = await microsoftSearch(worker, query, ledger);
      expect(navigations[0]).toBe(`${origin}/?q=${encodeURIComponent(query)}`);
      expect(browser.contexts()).toHaveLength(0);
      if (!("ads" in result)) throw new Error("Expected worker ad records.");
      expect(
        result.unavailable,
        `Microsoft reported ${result.reason ?? "no restriction reason"}`,
      ).toBe(false);
      expect(result.ads).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            ad_id: expect.stringMatching(/^\d+$/),
            source_url: expect.stringMatching(
              /^https:\/\/adlibrary\.ads\.microsoft\.com\/ad\/\d+$/,
            ),
          }),
        ]),
      );
      expect(
        result.ads.every(({ advertiser, title }) => match.test(advertiser) || match.test(title)),
      ).toBe(true);
      expect(ledger.download).toBeGreaterThan(0);
      expect(ledger.upload).toBeGreaterThan(0);
    } finally {
      await browser.close();
    }
  },
);
