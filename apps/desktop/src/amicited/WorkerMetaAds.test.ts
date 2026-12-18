// @effect-diagnostics nodeBuiltinImport:off - Models Electron's guest navigation events.
import * as NodeEvents from "node:events";
import { chromium } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";

import { readWorkerMetaAds } from "./WorkerMetaAds.ts";

const queryUrl =
  "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&search_type=keyword_unordered&media_type=all&q=Airbnb";

const cdnHost = "scontent.fbts6-1.fna.fbcdn.net";
const creativeImage = `https://${cdnHost}/v/t39.30808-6/123_456_789_n.jpg?_nc_ht=${cdnHost.slice(0, -".fbcdn.net".length)}&oh=valid_signature&oe=ABCDEF12`;
const avatarImage = creativeImage.replace("123_456", "124_456");
const escapedCreativeImage = creativeImage.replaceAll("&", "&amp;");

const browserUrl = `${queryUrl}&is_targeted_country=false&sort_data[mode]=total_impressions&sort_data[direction]=desc`;

function setup({ url = queryUrl, guest = false }: { url?: string; guest?: boolean } = {}) {
  const contents = Object.assign(new NodeEvents.EventEmitter(), {
    getURL: () => url,
    isDestroyed: () => false,
    hostWebContents: guest ? {} : null,
    executeJavaScriptInIsolatedWorld:
      vi.fn<(_world: number, scripts: Electron.WebSource[]) => Promise<unknown>>(),
  });
  const reader = (requested: string, admittedUrl?: string, current = true) =>
    readWorkerMetaAds(
      contents as unknown as Electron.WebContents,
      { url: requested },
      admittedUrl,
      () => current,
    );
  return { reader, contents };
}

it.each([
  {
    url: queryUrl.replace("Airbnb", "Other"),
    requested: queryUrl,
    admitted: queryUrl,
    current: true,
  },
  {
    url: queryUrl.replace("country=US", "country=GB"),
    requested: queryUrl,
    admitted: queryUrl,
    current: true,
  },
  { url: queryUrl, requested: `${queryUrl}&q=Other`, admitted: queryUrl, current: true },
  {
    url: queryUrl,
    requested: queryUrl.replace("facebook.com", "facebook.com.example"),
    admitted: queryUrl,
    current: true,
  },
  { url: queryUrl, requested: queryUrl, admitted: queryUrl, current: false },
  { url: queryUrl, requested: queryUrl, admitted: undefined, current: true },
  { url: queryUrl, requested: queryUrl, admitted: queryUrl, current: true, guest: true },
])(
  "rejects other documents, expired worker leases and all user webviews (#%#)",
  async ({ url, requested, admitted, current, ...options }) => {
    const { reader, contents } = setup({ url, ...options });
    await expect(reader(requested, admitted, current)).resolves.toEqual({ html: "" });
    expect(contents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
  },
);

it("discards extraction if the worker tab navigates while the DOM read is in flight", async () => {
  const { reader, contents } = setup();
  const captured = Promise.withResolvers<unknown>();
  const started = Promise.withResolvers<void>();
  contents.executeJavaScriptInIsolatedWorld.mockImplementation(() => {
    started.resolve();
    return captured.promise;
  });
  const reading = reader(queryUrl, queryUrl);
  await started.promise;
  contents.emit("did-start-navigation", { isMainFrame: true });
  await expect(reading).resolves.toEqual({ html: "" });
  captured.resolve({ url: queryUrl, cards: [] });
});

it("rejects the obsolete displayed-tab shortcut even with a valid worker document", async () => {
  const { contents } = setup();
  await expect(
    readWorkerMetaAds(
      contents as unknown as Electron.WebContents,
      { url: queryUrl, displayed: true },
      queryUrl,
      () => true,
    ),
  ).resolves.toEqual({ html: "" });
  expect(contents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
});

it("keeps all visible query words in Meta copy without treating query echoes or domains as matches", async () => {
  const search = async (term: string) => {
    const url = queryUrl.replace("Airbnb", encodeURIComponent(term));
    const { reader, contents } = setup({ url });
    const links = [{ href: "/publisher/", label: "Small Publisher" }];
    contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({
      url,
      cards: [
        { id: "12345001", links, text: "Our books are CUSTOMIZED for children" },
        { id: "12345002", links, text: "Customized books" },
        { id: "12345003", links, text: "Customized bookshelves for children" },
        { id: "12345004", links, text: "Read about publisher.com today" },
      ],
    });
    return (await reader(url, url)).html;
  };
  const html = await search("customized books");
  expect(html).toContain("Our books are CUSTOMIZED for children");
  expect(html).not.toContain("12345002");
  expect(html).not.toContain("12345003");
  expect(await search("publisher.com")).toBe("");
});

it("exports validated ad fields as escaped inert HTML", async () => {
  const { reader, contents } = setup({ url: browserUrl });
  contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({
    url: browserUrl,
    cards: [
      {
        id: "123456789",
        text: "Public <escape> & text",
        started: "Started running on Oct 7, 2026",
        video: true,
        image: true,
        mediaUrl: "https://example.com/private.mp4",
        links: [
          { href: "/Airbnb/?private=1", label: "Airbnb & More" },
          {
            href: "https://l.facebook.com/l.php?u=https%3A%2F%2Fwww.airbnb.com%2F%3Ftoken%3Dprivate",
            label: "Visit",
          },
          { href: "javascript:alert(1)", label: "Unsafe URL" },
        ],
        privateAccountName: "Never exported",
      },
      {
        id: "987654321",
        text: "Unrelated ad",
        links: [{ href: "/Other/", label: "Other" }],
      },
      { id: "<script>", links: [{ href: "/Airbnb/", label: "Airbnb" }] },
      {
        id: "111111111",
        started: "Started running on <img>",
        image: true,
        links: [{ href: "/Airbnb/", label: "Airbnb" }],
      },
    ],
  });
  const value = await reader(queryUrl, queryUrl);
  expect(value.html).toBe(
    '<article><p>Library ID: 123456789</p><p>Started running on Oct 7, 2026</p><a href="https://www.facebook.com/airbnb/">Airbnb &amp; More</a><p data-ad-preview="message">Public &lt;escape&gt; &amp; text</p><video></video><img><a href="https://www.airbnb.com/">Visit website</a></article>' +
      '<article><p>Library ID: 111111111</p><a href="https://www.facebook.com/airbnb/">Airbnb</a><p data-ad-preview="message"></p><img></article>',
  );
});

it("extracts a visible linked-brand card and its CTA from the isolated worker DOM", async () => {
  const { reader, contents } = setup();
  const fixture = [
    "www.airbnb.com",
    "airbnb.com.example.org",
    "airbnb-listings.com",
    "airbnb.github.io",
  ]
    .map((host, index) => {
      const destination = encodeURIComponent(`https://${host}/room?trace=private`);
      return `<article>
        <span>Library ID: ${315137118208088 + index}</span>
        <span>Started running on Feb 28, 2024</span>
        <a href="/ubudzenriverhouse/">Ubud Zen River House</a>
        <a href="/ubudzenriverhouse/"><img width="220" height="220" alt="Profile picture" src="${avatarImage}"></a>
        <div role="button"><video width="260" height="160" poster="${creativeImage}"></video></div>
        <a role="button" href="https://l.facebook.com/l.php?u=${destination}">Book now</a>
        <a hidden href="https://www.airbnb.com/">Hidden link</a>
      </article>`;
    })
    .join("");
  const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
  const browser = await chromium.launch(
    executablePath ? { executablePath, chromiumSandbox: true } : {},
  );
  try {
    const context = await browser.newContext({ serviceWorkers: "block", acceptDownloads: false });
    await context.route("**/*", (route) =>
      route.request().isNavigationRequest() && route.request().url() === queryUrl
        ? route.fulfill({
            contentType: "text/html",
            body: `<!doctype html><main>${fixture}</main>`,
          })
        : route.abort("blockedbyclient"),
    );
    const page = await context.newPage();
    await page.goto(queryUrl);
    contents.executeJavaScriptInIsolatedWorld.mockImplementation((_world, scripts) =>
      page.evaluate(scripts[0]!.code),
    );

    const { html } = await reader(queryUrl, queryUrl);
    expect(html).toContain("Library ID: 315137118208088");
    expect(html).toContain("Ubud Zen River House");
    expect(html).toContain("Started running on Feb 28, 2024");
    expect(html).toContain("<video></video>");
    expect(html).toContain(`<img data-ad-preview-image="${escapedCreativeImage}">`);
    expect(html).not.toContain("124_456_789_n.jpg");
    expect(html).toContain('href="https://www.airbnb.com/"');
    expect(html).not.toContain("315137118208089");
    expect(html).not.toContain("315137118208090");
    expect(html).not.toContain("315137118208091");
    expect(html).not.toContain("trace=");
  } finally {
    await browser.close();
  }
});
