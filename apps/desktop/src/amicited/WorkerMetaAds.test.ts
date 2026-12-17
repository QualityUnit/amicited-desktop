// @effect-diagnostics nodeBuiltinImport:off - Models Electron's guest navigation events.
import * as NodeEvents from "node:events";
import { expect, it, vi } from "vite-plus/test";

import { readWorkerMetaAds } from "./WorkerMetaAds.ts";

const queryUrl =
  "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&search_type=keyword_unordered&media_type=all&q=Airbnb";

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
