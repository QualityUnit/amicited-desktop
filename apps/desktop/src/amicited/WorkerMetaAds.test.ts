// @effect-diagnostics nodeBuiltinImport:off - Models Electron's guest navigation events.
import * as NodeEvents from "node:events";
import { chromium } from "playwright-core";
import { afterAll, expect, it, vi } from "vite-plus/test";

import { matchesMetaSearch, readWorkerMetaAds } from "./WorkerMetaAds.ts";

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

it("reads exactly the admitted non-US Meta search and rejects a different browser market", async () => {
  const slovakia = queryUrl.replace("country=US", "country=SK");
  const france = queryUrl.replace("country=US", "country=FR");
  const approved = setup({ url: slovakia + "&is_targeted_country=false" });
  approved.contents.executeJavaScriptInIsolatedWorld.mockResolvedValue({
    url: slovakia + "&is_targeted_country=false",
    cards: [{ id: "123456789", links: [{ href: "/airbnb/", label: "Airbnb" }] }],
  });
  const result = await approved.reader(slovakia, slovakia);
  expect(result.html).toContain("Library ID: 123456789");

  for (const changed of [france, slovakia.replace("SK", "ZZ"), slovakia + "&country=SK"]) {
    const blocked = setup({ url: changed });
    await expect(blocked.reader(slovakia, slovakia)).resolves.toEqual({ html: "" });
    expect(blocked.contents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
  }
});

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
    '<main data-ad-scope-keyword="true" data-ad-scope-country="US" data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="false"><article data-ad-cta-link="https://www.airbnb.com/"><p>Library ID: 123456789</p><p>Started running on Oct 7, 2026</p><a href="https://www.facebook.com/airbnb/">Airbnb &amp; More</a><p data-ad-preview="message">Public &lt;escape&gt; &amp; text</p><video></video><img><a href="https://www.airbnb.com/">Visit website</a></article>' +
      '<article><p>Library ID: 111111111</p><a href="https://www.facebook.com/airbnb/">Airbnb</a><p data-ad-preview="message"></p><img></article></main>',
  );
});

let fixtureBrowser: ReturnType<typeof chromium.launch> | undefined;
afterAll(async () => {
  await (await fixtureBrowser)?.close();
});

async function readFixture(
  url: string,
  fixture: string,
  options: {
    lease?: () => boolean;
    onRead?: () => void;
    details?: boolean;
    excludeIds?: readonly string[];
  } = {},
) {
  const { reader, contents } = setup({ url });
  const executablePath = process.env.AMICITED_WORKER_TEST_CHROME;
  fixtureBrowser ??= chromium.launch(
    executablePath ? { executablePath, chromiumSandbox: true } : {},
  );
  const context = await (
    await fixtureBrowser
  ).newContext({ serviceWorkers: "block", acceptDownloads: false });
  try {
    await context.route("**/*", (route) =>
      route.request().isNavigationRequest() && route.request().url() === url
        ? route.fulfill({
            contentType: "text/html; charset=utf-8",
            body: `<!doctype html><main>${fixture}</main>`,
          })
        : route.abort("blockedbyclient"),
    );
    const page = await context.newPage();
    await page.goto(url);
    contents.executeJavaScriptInIsolatedWorld.mockImplementation(async (_world, scripts) => {
      const result = await page.evaluate(scripts[0]!.code);
      options.onRead?.();
      return result;
    });

    return options.lease || options.excludeIds || options.details
      ? (
          await readWorkerMetaAds(
            contents as unknown as Electron.WebContents,
            {
              url,
              ...(options.details ? { include_details: true } : {}),
              ...(options.excludeIds ? { exclude_ids: options.excludeIds } : {}),
            },
            url,
            options.lease ?? (() => true),
          )
        ).html
      : (await reader(url, url)).html;
  } finally {
    await context.close();
  }
}

it("requires a matching domain destination and keeps its visible creative from the isolated worker DOM", async () => {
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
  const html = await readFixture(queryUrl.replace("Airbnb", "airbnb.com"), fixture);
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
});

it("uses later copy, creative headlines and split text without crossing carousel items or card chrome", async () => {
  const url = queryUrl.replace("Airbnb", "customized+children+books");
  const sponsor = '<a href="/publisher/">Small Publisher</a>';
  const create = (id: number, content: string) =>
    `<article><span>Library ID: ${id}</span>${sponsor}${content}</article>`;
  const message = (copy: string, attributes = "") =>
    `<div data-ad-comet-preview="message" ${attributes}>${copy}</div>`;
  const headline = (copy: string, host = "publisher.example", prefix = "") =>
    `<a href="https://l.facebook.com/l.php?u=${encodeURIComponent(`https://${host}/product`)}">${prefix}<div style="line-height: 14px; max-height: 28px; -webkit-line-clamp: 2; overflow: hidden">${copy}</div></a>`;
  const fixture = [
    create(12345001, headline("Find customized books for children")),
    create(
      12345002,
      message("Our business opened today") + message("Shop customized books for children"),
    ),
    create(
      12345003,
      message("Our titles are customized") + headline("Books for children available"),
    ),
    create(
      12345004,
      message("New releases") +
        headline("customized", "one.example") +
        headline("books for children", "two.example"),
    ),
    create(
      12345005,
      message("customized stories") +
        headline("Read more", "one.example") +
        headline("Books for children", "two.example"),
    ),
    create(12345006, message("New releases") + headline("customized children books")),
    create(
      12345007,
      message("Read <a href='https://publisher.example/'>customized children's books</a>") +
        headline("Hidden <span hidden>customized children books</span>"),
    ),
    create(
      12345008,
      '<div style="line-height: 14px; max-height: 28px; -webkit-line-clamp: 2">Find customized books for children</div>',
    ),
    create(12345009, headline("{{customized.children.books}}")),
    create(12345010, headline("Find customized books for children", "www.facebook.com")),
    create(
      12345011,
      message("new books") +
        headline(
          "See details",
          "publisher.example",
          "<button>Find customized books for children</button>",
        ),
    ),
    create(12345012, message("Customizing books for children") + "<span>customized</span>"),
  ].join("");
  const html = await readFixture(url, fixture);
  expect([...html.matchAll(/Library ID: (\d+)/g)].map((match) => match[1])).toEqual([
    "12345001",
    "12345002",
    "12345003",
  ]);
  expect(html).toContain('<p data-ad-preview="message">Find customized books for children</p>');
  expect(html).toContain('<p data-ad-preview="message">Shop customized books for children</p>');
  expect(html).toContain(
    '<p data-ad-preview="message">Our titles are customized Books for children available</p>',
  );
});

it("retains substantive dated provider cards and requires destination evidence for domain searches", async () => {
  const keyword = queryUrl.replace("Airbnb", "customized+children+books");
  const destination = queryUrl.replace("Airbnb", "publisher.example");
  const makeCard = (id: number, content: string, date = "Feb 28, 2024") =>
    `<article><span>Library ID: ${id}</span>${date ? `<span>Started running on ${date}</span>` : ""}<a href="/publisher/">Publisher Example</a>${content}</article>`;
  const message = (copy: string) => `<div data-ad-preview="message">${copy}</div>`;
  const image = (url: string) => `<img width="220" height="160" src="${url}">`;
  const fixture = [
    makeCard(
      12345019,
      '<div role="button"><div style="white-space: pre-wrap">Personalized stories for young readers</div></div>',
    ),
    makeCard(
      12345020,
      '<div data-ad-preview="cta" role="button"><div style="white-space: pre-wrap">Get your copy today</div></div>',
    ),
    makeCard(12345021, message("Make a personalized storybook for a child")),
    makeCard(12345022, message("Unrelated book with no date"), ""),
    makeCard(12345023, message("customized children books")),
    makeCard(12345024, message("Learn more")),
    makeCard(12345025, message("{{product.customized.children.books}}")),
    makeCard(12345026, message("Find a special story book for children"), "Feb 30, 2024"),
    makeCard(12345027, '<div data-ad-preview="message" hidden>hidden substantive book copy</div>'),
    makeCard(12345028, image(creativeImage)),
    makeCard(12345029, image("https://other.example/ad.png")),
    makeCard(
      12345030,
      message("This storybook is illustrated") +
        '<a href="https://publisher.example/book">Buy now</a>',
    ),
    makeCard(
      12345031,
      message("A similar unknown publisher") +
        '<a href="https://publisher.example.bad.test/book">Buy now</a>',
    ),
  ].join("");
  const ids = (html: string) => [...html.matchAll(/Library ID: (\d+)/g)].map((match) => match[1]);
  expect(ids(await readFixture(keyword, fixture))).toEqual([
    "12345019",
    "12345021",
    "12345028",
    "12345030",
    "12345031",
  ]);
  expect(ids(await readFixture(destination, fixture))).toEqual(["12345030"]);
});

it("combines only two advertisers in one explicit visible joint sponsorship", async () => {
  const keyword = queryUrl.replace("Airbnb", "customized+children+books");
  const ownerOne = '<a href="/one/">Playbakecreate</a>';
  const ownerTwo = '<a href="/two/">Wonderbly</a>';
  const sponsors = `<div><span>${ownerOne} with ${ownerTwo}</span> Sponsored</div>`;
  const create = (id: number, header: string) =>
    `<article><span>Library ID: ${id}</span><span>Started running on Feb 28, 2024</span>${header}<div data-ad-preview="message">Illus\u2060trated stor\u200bies for new readers. 👩\u200d💻</div></article>`;
  const fixture = [
    create(12345041, sponsors),
    create(12345042, `<div><span>${ownerOne} and ${ownerTwo}</span> Sponsored</div>`),
    create(12345043, `<div><span>${ownerOne} with ${ownerTwo}</span></div>`),
    create(
      12345044,
      `<div><span>${ownerOne} with ${ownerTwo}</span><span hidden> Sponsored</span></div>`,
    ),
    create(12345045, sponsors + '<a href="/three/">Other Advertiser</a>'),
    create(12345046, sponsors + sponsors),
    create(
      12345047,
      `<div><span>${ownerOne} with ${ownerTwo}</span> Sponsored <span>Library ID: 12345999</span></div>`,
    ),
    create(
      12345048,
      `<div><span>${ownerOne} with <a href="https://another.example/">Unrelated link</a></span> Sponsored</div>`,
    ),
  ].join("");
  const html = await readFixture(keyword, fixture);
  expect([...html.matchAll(/Library ID: (\d+)/g)].map((match) => match[1])).toEqual([
    "12345041",
    "12345048",
  ]);
  expect(html).toContain(
    '<a href="https://www.facebook.com/one/">Playbakecreate with Wonderbly</a>',
  );
  expect(html).not.toContain('href="https://www.facebook.com/two/"');
  expect(html).toContain("Illustrated stories for new readers. 👩\u200d💻");
  expect(html).not.toContain("Playbakecreate with Unrelated link");
});

function scrollingFixture(
  batches: readonly (readonly number[])[],
  ineligible: readonly number[] = [],
  render?: (id: number) => string,
) {
  const pages = batches.map((ids) =>
    ids
      .map(
        (id) =>
          render?.(id) ??
          `<article style="min-height:180px"><span>Library ID: ${id}</span>${ineligible.includes(id) ? '<a href="/elsewhere/">An unrelated advertiser</a>' : '<a href="/airbnb/">Airbnb</a>'}</article>`,
      )
      .join(""),
  );
  return `<div id="results">${pages[0]}</div><script>
    const cards = document.getElementById("results");
    const pages = ${JSON.stringify(pages)};
    let index = 0;
    window.addEventListener("scroll", () => {
      if (window.scrollY === 0 || window.scrollY + window.innerHeight < document.documentElement.scrollHeight) return;
      if (index + 1 >= pages.length) return;
      cards.innerHTML = pages[++index];
      window.scrollTo(0, 0);
    });
  </script>`;
}

it("scrolls through virtualized Meta pages until 100 distinct eligible cards are collected", async () => {
  const batches = Array.from({ length: 7 }, (_, page) =>
    Array.from({ length: 18 }, (_, index) => 12345100 + 16 * page + index),
  );
  const excluded = [...batches[0]!.slice(0, 7), ...batches[2]!.slice(3, 5)];
  const onRead = vi.fn();
  const html = await readFixture(queryUrl, scrollingFixture(batches, excluded), { onRead });
  const result = [...html.matchAll(/Library ID: (\d+)/g)].map((match) => Number(match[1]));
  expect(result).toHaveLength(100);
  expect(result).toEqual(
    [...new Set(batches.flat())].filter((id) => !excluded.includes(id)).slice(0, 100),
  );
  expect(onRead).toHaveBeenCalledTimes(7);
});

it("keeps the first page when scrolling yields no new IDs", async () => {
  const ids = Array.from({ length: 8 }, (_, index) => 12345200 + index);
  const onRead = vi.fn();
  const html = await readFixture(queryUrl, scrollingFixture([ids, ids]), { onRead });
  expect(onRead).toHaveBeenCalledTimes(2);
  expect([...html.matchAll(/Library ID: (\d+)/g)].map((match) => Number(match[1]))).toEqual(ids);
});

it("discards previously verified cards if the lease is lost during scrolling", async () => {
  const first = Array.from({ length: 8 }, (_, index) => 12345300 + index);
  const second = Array.from({ length: 8 }, (_, index) => 12345308 + index);
  let reads = 0;
  expect(
    await readFixture(queryUrl, scrollingFixture([first, second]), {
      onRead: () => {
        reads++;
      },
      lease: () => reads < 2,
    }),
  ).toBe("");
  expect(reads).toBe(2);
});

const pageId = "20531316728";
const pageUrl = queryUrl
  .replace("country=US", "country=FR")
  .replace("search_type=keyword_unordered", "search_type=page")
  .replace("q=Airbnb", `view_all_page_id=${pageId}`);

const idsIn = (html: string) => [...html.matchAll(/Library ID: (\d+)/g)].map((hit) => hit[1]!);
const confirmedCard = (id: number, owner = pageId, status = "Active") =>
  `<article><span>${status}</span><span>Library ID: ${id}</span>
    <a href="/profile.php?id=${owner}">Example Page</a>
    <span>Started running on Feb 28, 2024</span>
    <a role="button" href="https://brand.example/campaign?trace=private">Shop now</a></article>`;

it("pins monitoring cards to the exact numeric Page and emits only a new verified batch", async () => {
  const fixture = `<h1>~7 results</h1>${[
    confirmedCard(12345701),
    confirmedCard(12345702),
    confirmedCard(12345702),
    confirmedCard(12345703, "20531316729"),
    confirmedCard(12345704, pageId, "Inactive"),
    confirmedCard(12345705).replace(`/profile.php?id=${pageId}`, "/example-vanity/"),
    `<section hidden>${confirmedCard(12345706)}</section>`,
  ].join("")}`;
  const html = await readFixture(pageUrl, fixture, { excludeIds: ["12345701"] });
  expect(idsIn(html)).toEqual(["12345702"]);
  expect(html).toContain(`data-ad-scope-page="${pageId}" data-ad-scope-country="FR"`);
  expect(html).toContain(
    'data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="true" data-ad-reported-total="7"',
  );
  expect(html).toContain(
    `data-ad-page-id="${pageId}" data-ad-active="true" data-ad-cta-text="Shop now" data-ad-cta-link="https://brand.example/"`,
  );
  expect(html).not.toContain("trace=");
});

it("requires explicit verified exhaustion and a stable admitted Page navigation", async () => {
  const header = `<header><h1><a href="/profile.php?id=${pageId}">Example Page</a></h1></header>`;
  const empty = await readFixture(pageUrl, `${header}<h2>0 results</h2><h2>No results found</h2>`);
  expect(empty).toContain(
    'data-ad-coverage="complete" data-ad-stop="exhausted" data-ad-has-more="false"',
  );
  const raw = await readFixture(pageUrl, "<h2>No results found</h2>");
  expect(raw).toContain('data-ad-coverage="unverified" data-ad-stop="unverified"');
  const blocked = setup({ url: pageUrl.replace(pageId, "20531316729") });
  await expect(blocked.reader(pageUrl, pageUrl)).resolves.toEqual({ html: "" });
  expect(blocked.contents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
});

it("continues a pinned Page beyond 100 ads without claiming exhaustion from a mismatched exclusion list", async () => {
  const batches = Array.from({ length: 7 }, (_, page) =>
    Array.from({ length: 18 }, (_, index) => 12345100 + 16 * page + index),
  );
  const fixture = `<h1>114 results</h1>${scrollingFixture(batches, [], (id) =>
    confirmedCard(id).replace("<article>", '<article style="min-height:180px">'),
  )}`;
  const first = await readFixture(pageUrl, fixture);
  const firstIds = idsIn(first);
  expect(firstIds).toHaveLength(100);
  expect(first).toContain(
    'data-ad-coverage="truncated" data-ad-stop="limit" data-ad-has-more="true"',
  );

  const next = await readFixture(pageUrl, fixture, { excludeIds: firstIds });
  const remaining = idsIn(next);
  expect(remaining).toHaveLength(14);
  expect(new Set([...firstIds, ...remaining])).toEqual(new Set(batches.flat().map(String)));
  expect(next).toContain('data-ad-coverage="partial"');
});

it("scrolls past nine previously collected Page batches without skipping unseen ads", async () => {
  const batches = Array.from({ length: 15 }, (_, page) =>
    Array.from({ length: 10 }, (_, index) => 12345100 + 10 * page + index),
  );
  const fixture = `<h1>~150 results</h1>${scrollingFixture(batches, [], (id) =>
    confirmedCard(id).replace("<article>", '<article style="min-height:180px">'),
  )}`;
  const ids = batches.flat().map(String);
  const next = await readFixture(pageUrl, fixture, { excludeIds: ids.slice(0, 90) });
  expect(idsIn(next)).toEqual(ids.slice(90));
  expect(next).toContain(
    'data-ad-coverage="partial" data-ad-stop="repeated" data-ad-has-more="false"',
  );
});

it("requires both an exact reported total and matching observed exclusions for complete coverage", async () => {
  const card = confirmedCard(12345701);
  const fixture = `<h1>1 result</h1>${card}<h2>No more results</h2>`;
  expect(await readFixture(pageUrl, fixture, { excludeIds: ["12345701"] })).toContain(
    'data-ad-coverage="complete" data-ad-stop="exhausted" data-ad-has-more="false" data-ad-reported-total="1"',
  );
  expect(await readFixture(pageUrl, fixture, { excludeIds: ["12345999"] })).toContain(
    'data-ad-coverage="partial"',
  );
  expect(await readFixture(pageUrl, fixture.replace("1 result", "~1 result"))).toContain(
    'data-ad-coverage="partial"',
  );
});

it("retains verified cards on an admitted Page when another card has a different sponsor", async () => {
  const nikeHeading =
    '<a href="https://facebook.com/nike"><div role="heading" aria-level="1">Nike</div></a>';
  const nike = (id: number) =>
    confirmedCard(id).replace(
      `<a href="/profile.php?id=${pageId}">Example Page</a>`,
      '<a href="https://www.facebook.com/nike/">Nike</a>',
    );
  const navigation =
    '<a href="/elsewhere/"><span role="heading" aria-level="3">Other Page</span></a>';
  const first = nike(12345701);
  const second = nike(12345702);
  expect(idsIn(await readFixture(pageUrl, nikeHeading + navigation + first + second))).toEqual([
    "12345701",
    "12345702",
  ]);
  expect(idsIn(await readFixture(pageUrl, first + second))).toEqual([]);
  const mixed = await readFixture(
    pageUrl,
    nikeHeading + first + second.replace("/nike/", "/other/"),
  );
  expect(idsIn(mixed)).toEqual(["12345701"]);
  expect(mixed).toContain('data-ad-coverage="partial"');
  expect(
    idsIn(await readFixture(pageUrl, nikeHeading + first + "<h2>Suggested ads</h2>" + second)),
  ).toEqual([]);
});

it("attributes an explicit partnership to either listed sponsor without trusting unrelated ads", async () => {
  const title = '<a href="/nike/"><div role="heading" aria-level="1">Nike</div></a>';
  const nike = '<a href="/nike/">Nike</a>';
  const partner = '<a href="/partner/">Partner</a>';
  const card = (id: number, sponsors: string) =>
    confirmedCard(id).replace(`<a href="/profile.php?id=${pageId}">Example Page</a>`, sponsors);
  const partnerCard = (id: number, sponsors: string) =>
    card(id, `<div><span>${sponsors}</span> Sponsored</div>`);
  const fixture =
    title +
    '<div role="heading">~27 results</div>' +
    card(12345701, nike) +
    partnerCard(12345702, partner + " with " + nike) +
    partnerCard(12345703, nike + " with " + partner);
  const result = await readFixture(pageUrl, fixture);
  expect(idsIn(result)).toEqual(["12345701", "12345702", "12345703"]);
  expect(result).toContain('data-ad-coverage="partial"');
  expect(result).toContain('data-ad-reported-total="27"');
  expect(
    idsIn(
      await readFixture(
        pageUrl,
        fixture + partnerCard(12345704, partner + ' with <a href="/other/">Other</a>'),
      ),
    ),
  ).toEqual(idsIn(result));
  expect(idsIn(await readFixture(pageUrl, fixture + card(12345705, nike + partner)))).toEqual(
    idsIn(result),
  );
});

it("accepts Meta's explicit empty Page heading only with an uncontested page and no ad evidence", async () => {
  const title = '<a href="/nike/"><div role="heading" aria-level="1">Nike</div></a>';
  const none = '<div role="heading">No ads match your search criteria</div>';
  const result = await readFixture(pageUrl, title + none);
  expect(result).toContain(
    'data-ad-coverage="complete" data-ad-stop="exhausted" data-ad-has-more="false" data-ad-reported-total="0"',
  );
  for (const fixture of [
    none,
    title + "<div hidden>" + none + "</div>",
    title + none + "<span>Library ID: 12345701</span>",
    title + none + "<h2>Suggested ads</h2>",
    title + none + '<div role="heading">~27 results</div>',
    title + "<article>" + none + "</article>",
  ]) {
    expect(await readFixture(pageUrl, fixture)).not.toContain('data-ad-coverage="complete"');
  }
});

it("does not confirm a false zero while Meta displays its ad blocker warning", async () => {
  const title = '<a href="/nike/"><div role="heading" aria-level="1">Nike</div></a>';
  const none = '<div role="heading">No ads match your search criteria</div>';
  const warning = '<div role="dialog"><div role="heading">Turn off ad blocker</div></div>';
  for (const url of [queryUrl, pageUrl]) {
    expect(await readFixture(url, title + none + warning)).not.toContain(
      'data-ad-coverage="complete"',
    );
    expect(
      await readFixture(url, title + none + '<div aria-hidden="true">' + warning + "</div>"),
    ).toContain('data-ad-coverage="complete"');
  }
});

it("reads only active verified versions in the parent Page's public summary dialog", async () => {
  const parent = confirmedCard(12345701);
  const group = parent.replace(
    "</article>",
    `<div>4 ads use this creative and text</div>
    <div role="button" onclick="document.getElementById('summary').hidden=false">See summary details</div></article>`,
  );
  const fixture = `<h1>~4 results</h1>${group}
    <div id="summary" role="dialog" hidden>Summary Data
      <div role="button" onclick="this.parentElement.hidden=true">Close</div>
      <span>4 ad versions</span>${parent}${confirmedCard(12345702)}
      ${confirmedCard(12345703, pageId, "Inactive")}${confirmedCard(12345704, "20531316729")}
    </div>`;
  const historical = await readFixture(
    pageUrl.replace("active_status=active", "active_status=all") +
      "&start_date%5Bmin%5D=2026-11-01&start_date%5Bmax%5D=2026-12-01",
    fixture.replace(
      confirmedCard(12345703, pageId, "Inactive"),
      confirmedCard(12345703, pageId, "Inactive").replace(
        "Started running on Feb 28, 2024",
        "Jul 7, 2026 - Dec 11, 2026",
      ),
    ),
    { excludeIds: ["12345701"] },
  );
  expect(idsIn(historical)).toEqual(["12345702", "12345703"]);
  const html = await readFixture(pageUrl, fixture, { excludeIds: ["12345701"] });
  expect(idsIn(html)).toEqual(["12345702"]);
  expect(html).toContain('data-ad-coverage="partial"');
  expect(
    idsIn(await readFixture(pageUrl, fixture.replace(parent, confirmedCard(12345705)))),
  ).toEqual(["12345701"]);
  expect(
    idsIn(
      await readFixture(
        pageUrl,
        fixture.replace('<div role="button"', '<a href="#" role="button"'),
      ),
    ),
  ).toEqual(["12345701"]);
});

it("waits for dismissal before opening another group and prioritizes unseen versions on resume", async () => {
  const group = (id: number) => {
    const parent = confirmedCard(id);
    return (
      parent.replace(
        "</article>",
        `<div>2 ads use this creative and text</div>
      <div role="button" onclick="document.getElementById('summary${id}').hidden=false">See summary details</div></article>`,
      ) +
      `<div id="summary${id}" role="dialog" hidden>Summary Data
        <div role="button" onclick="window.postMessage('${id}', '*')">Close</div>
        <span>2 ad versions</span>${parent}${confirmedCard(id + 1)}
      </div>`
    );
  };
  const fixture = `<h1>~4 results</h1>${group(12345701)}${group(12345703)}
    <script>window.onmessage = event => document.getElementById('summary' + event.data).hidden = true</script>`;
  expect(idsIn(await readFixture(pageUrl, fixture))).toEqual([
    "12345701",
    "12345703",
    "12345702",
    "12345704",
  ]);
  expect(
    idsIn(
      await readFixture(pageUrl, fixture, { excludeIds: ["12345701", "12345702", "12345703"] }),
    ),
  ).toEqual(["12345704"]);
});

it("reads overlapping inactive and active dates from the monthly Page without accepting unrelated dates", async () => {
  const url =
    pageUrl.replace("active_status=active", "active_status=all") +
    "&start_date%5Bmin%5D=2026-11-01&start_date%5Bmax%5D=2026-12-01";
  const inactive = (id: number, range: string) =>
    confirmedCard(id, pageId, "Inactive").replace("Started running on Feb 28, 2024", range);
  const html = await readFixture(
    url,
    [
      inactive(12345701, "Aug 18, 2026 - Nov 1, 2026"),
      inactive(12345702, "Nov 30, 2026 – Dec 11, 2026"),
      inactive(12345703, "Aug 18, 2026 - Oct 31, 2026"),
      inactive(12345704, "Nov 30, 2026 – Nov 31, 2026"),
      confirmedCard(12345705),
      confirmedCard(12345706, pageId, "Inactive"),
      confirmedCard(12345707).replace("Feb 28, 2024", "Dec 1, 2026"),
    ].join(""),
  );
  expect(idsIn(html)).toEqual(["12345701", "12345702", "12345705"]);
  expect(html).toContain(
    'data-ad-active="false" data-ad-first="2026-08-18" data-ad-last="2026-11-01"',
  );
  expect(html).toContain('data-ad-active="true" data-ad-first="2024-02-28"');
  expect(html).toContain('data-ad-coverage="partial"');
  const moved = setup({ url: url.replace("2026-11-01", "2026-11-02") });
  expect((await moved.reader(url, url)).html).toBe("");
  expect(moved.contents.executeJavaScriptInIsolatedWorld).not.toHaveBeenCalled();
});

it("pins exact phrase navigation and reads only explicit public reach and CDN media", async () => {
  const exact = queryUrl
    .replace("keyword_unordered", "keyword_exact_phrase")
    .replace("country=US", "country=FR");
  const changed = setup({ url: exact.replace("keyword_exact_phrase", "keyword_unordered") });
  await expect(changed.reader(exact, exact)).resolves.toEqual({ html: "" });
  const video = "https://video.xx.fbcdn.net/v/t42/123.mp4?oh=signed&oe=ABCDEF12";
  const article = confirmedCard(12345701)
    .replace("/campaign?", "/products/summer?")
    .replace(
      "</article>",
      `
    <div data-ad-preview="message">Airbnb holidays for everyone <dl><dt>EU reach</dt><dd>999</dd></dl></div>
    <dl><dt>EU reach</dt><dd>1,234</dd><dt>France reach</dt><dd>20</dd><dt>Germany reach</dt><dd>100</dd></dl>
    <video src="${video}" poster="${creativeImage}"></video></article>`,
    );
  for (const url of [exact, pageUrl]) {
    const html = await readFixture(url, "<h2>1 result</h2>" + article + "<h2>No more results</h2>");
    expect(html).toContain('data-ad-coverage="complete"');
    expect(html).toContain('data-ad-eu-reach="1234" data-ad-market-reach="20"');
    expect(html).toContain(`data-ad-video="${video.replace("&", "&amp;")}"`);
    expect(html).toContain('data-ad-cta-link="https://brand.example/products/summer"');
    expect(html).not.toContain("trace=");
  }
});

it("reads at most one matching public monitor detail and extracts nested localized actions", async () => {
  const page = (id: string) =>
    confirmedCard(12345701)
      .replace('role="button" href=', "href=")
      .replace("Shop now", "<span>Letné vône</span><div>Nakúpiť teraz</div>")
      .replace(
        "</article>",
        `<div role="button" onclick="document.getElementById('details').hidden=false">See ad details</div></article>
 <div role="dialog" id="details" hidden><span>Library ID: ${id}</span>
 <dl><dt>EU reach</dt><dd>5,236</dd><dt>FR reach</dt><dd>345</dd></dl></div>`,
      );
  const detail = await readFixture(pageUrl, page("12345701"), { details: true });
  expect(detail).toContain('data-ad-eu-reach="5236" data-ad-market-reach="345"');
  expect(detail).toContain('data-ad-cta-text="Nakúpiť teraz"');
  expect(await readFixture(pageUrl, page("12345701"))).not.toContain("data-ad-eu-reach=");
  expect(await readFixture(pageUrl, page("12345702"), { details: true })).not.toContain(
    "data-ad-eu-reach=",
  );
});

it("opens public location transparency for a verified ad and sums only the selected market", async () => {
  const rows = [
    "Slovakia Unknown Unknown 45",
    "Slovakia Unknown Male 2",
    "Slovakia Unknown Female 8",
    "Slovakia 65+ Unknown 155",
    "Slovakia 65+ Male 99,323",
    "Slovakia 65+ Female 300,000",
    "France 65+ Male 100",
  ];
  const fixture = (data: string[]) =>
    confirmedCard(12345701).replace(
      "</article>",
      `<div role="button" onclick="document.getElementById('details').hidden=false">See ad details</div></article>
 <div role="dialog" style="position:fixed;left:100vw;width:305px">Navigation</div>
 <div role="dialog" id="details" hidden><span>Library ID: 12345701</span>
 <div role="button" onclick="document.getElementById('location').hidden=false"><span>Transparency by location</span></div>
 <div id="location" hidden><div>EU ad delivery</div><div>Reach</div><div>397,298</div><div>The number of Meta Accounts in the EU reached.</div>
 <div>Reach by location, age and gender</div><div>The demographic breakdown</div><div role="row">Location Age Range Gender Reach</div>
 ${data.map((row) => `<div role="row">${row}</div>`).join("")}<div>About the advertiser</div></div></div>`,
    );
  const url = pageUrl.replace("country=FR", "country=SK");
  const html = await readFixture(url, fixture(rows), { details: true });
  expect(html).toContain('data-ad-eu-reach="397298" data-ad-market-reach="399533"');
  expect(html).toContain('data-ad-market="SK" data-ad-ages="unknown:2:8:45;65+:99323:300000:155"');
  const heading = fixture(rows)
    .replace(
      '<span>Library ID: 12345701</span>\n <div role="button"',
      '<span>Library ID: 12345701</span><span>Library ID: 12345701</span>\n <div role="link" tabindex="0"',
    )
    .replace(
      "<span>Transparency by location</span>",
      '<div role="heading">Transparency by location</div>',
    );
  const earlier = confirmedCard(12345700).replace(
    "</article>",
    '<div role="button" onclick="this.remove()">See ad details</div></article>',
  );
  const latest = await readFixture(url, earlier + heading + confirmedCard(12345702), {
    details: true,
  });
  expect(latest).toContain('data-ad-eu-reach="397298" data-ad-market-reach="399533"');
  const unsafe = heading.replace(
    '<div role="heading">Transparency by location</div>',
    '<a href="https://example.com"><div role="heading">Transparency by location</div></a>',
  );
  const refused = await readFixture(url, unsafe, { details: true });
  expect(idsIn(refused)).toEqual(["12345701"]);
  expect(refused).not.toContain("data-ad-eu-reach=");
  const sparse = await readFixture(
    url,
    fixture(["Slovakia Unknown Unknown 2", "Slovakia 65+ Female 500", "France 65+ Male 100"]),
    { details: true },
  );
  expect(sparse).toContain('data-ad-market-reach="502"');
  expect(sparse).not.toContain("data-ad-ages=");
  const missing = await readFixture(url, fixture(["France 65+ Male 100"]), { details: true });
  expect(missing).not.toContain("data-ad-market-reach=");
  const dup = await readFixture(url, fixture([...rows, rows[0]!]), { details: true });
  expect(dup).not.toContain("data-ad-market-reach=");
  expect(dup).toContain('data-ad-eu-reach="397298"');
});

it("reads details once before the next page, closes the verified dialog and keeps descriptive product slugs", async () => {
  const slug = "/darcekove-balenie-puella-parfumov-na-pranie/";
  const first = confirmedCard(12345701)
    .replace("<article>", '<article style="min-height:960px">')
    .replace("/campaign?", slug + "?")
    .replace(
      "</article>",
      `<div role="button" onclick="document.getElementById('details').hidden=false">See ad details</div></article>`,
    );
  const next =
    confirmedCard(12345702).replace("/campaign?", "/private-reset-link/?") +
    confirmedCard(12345703).replace("/campaign?", "/abc-12345-dzf-data/?");
  const html = await readFixture(
    pageUrl,
    first +
      `
 <div id="details" role="dialog" style="position:fixed;top:0;left:0" hidden>
 <span>Library ID: 12345701</span>
 <div role="button" aria-label="Close" onclick="this.parentElement.hidden=true; document.getElementById('next').hidden=false"></div>
 <div role="link" tabindex="0" onclick="document.getElementById('region').hidden=false"><div role="heading">Transparency by location</div></div>
 <div id="region" hidden>EU ad\u200b delivery Reach \u200e100 The number of Meta Accounts in the EU
 Reach by location, age and gender Location Age Range Gender Reach France Unknown Male 20 France Unknown Female 30 France Unknown Unknown 50 About the advertiser</div>
 </div>
 <div hidden id="next">${next}</div>`,
    { details: true },
  );
  expect(idsIn(html)).toEqual(["12345701", "12345702", "12345703"]);
  expect(html).toContain('data-ad-eu-reach="100" data-ad-market-reach="100"');
  expect(html).toContain('data-ad-cta-link="https://brand.example' + slug + '"');
  expect(html).not.toContain("private-reset-link");
  expect(html).not.toContain("abc-12345-dzf-data");
  expect(html).not.toContain("trace=");
});

it("saves the single detail lookup for a later batch with a usable ad button", async () => {
  const fixture = scrollingFixture([[12345701], [12345702]], [], (id) => {
    const card = confirmedCard(id).replace("<article>", '<article style="min-height:1100px">');
    if (id === 12345701) return `<style>body{margin:0}</style>${card}`;
    return card.replace(
      "</article>",
      `
      <div role="button" onclick="document.getElementById('details').hidden=false">See ad details</div>
      </article>
      <div role="dialog" id="details" style="position:fixed;top:0;left:0" hidden>
      <div role="button"><span>Library ID: 12345702</span><span>Library ID: 12345702</span></div>
      <div role="link" tabindex="0" onclick="document.getElementById('region').hidden=false"><div role="heading">Transparency by location</div></div>
      <div id="region" hidden>EU ad delivery Reach 397,298 The number of Meta Accounts in the EU
      Reach by location, age and gender Location Age Range Gender Reach
      Slovakia 18–24 Male 100,000 Slovakia 18–24 Female 299,530 Slovakia 18–24 Unknown 3
      About the advertiser</div></div>`,
    );
  });
  const html = await readFixture(pageUrl.replace("country=FR", "country=SK"), fixture, {
    details: true,
  });
  expect(idsIn(html)).toEqual(["12345701", "12345702"]);
  expect(html).toContain('data-ad-eu-reach="397298" data-ad-market-reach="399533"');
  expect(html).toContain('data-ad-market="SK" data-ad-ages="18-24:100000:299530:3"');
});

it("accepts only Meta's empty edge dates for active Page windows", ({ onTestFinished }) => {
  onTestFinished(() => {
    vi.useRealTimers();
  });
  const today = "2026-12-19";
  vi.useFakeTimers({ toFake: ["Date"], now: Date.parse(today) });
  const tomorrow = "2026-12-20";
  const requested =
    pageUrl +
    `&is_targeted_country=false&sort_data[mode]=relevancy_monthly_grouped&sort_data[direction]=desc&start_date[min]=2000-01-01&start_date[max]=${tomorrow}`;
  const empty = requested.replace("2000-01-01", "").replace(tomorrow, "");
  expect(matchesMetaSearch(empty, requested)).toBe(true);
  expect(matchesMetaSearch(empty, empty)).toBe(false);
  expect(matchesMetaSearch(empty, requested.replace("2000-01-01", "2000-01-02"))).toBe(false);
  expect(matchesMetaSearch(empty, requested.replace(tomorrow, today))).toBe(false);
  expect(matchesMetaSearch(empty + "&start_date[min]=", requested)).toBe(false);
  expect(matchesMetaSearch(empty.replace("country=FR", "country=SK"), requested)).toBe(false);
  expect(matchesMetaSearch(empty.replace(pageId, "103519821297613"), requested)).toBe(false);
  expect(matchesMetaSearch(empty.replace("desc", "asc"), requested)).toBe(false);
  expect(matchesMetaSearch(empty.replace("&start_date[min]=", ""), requested)).toBe(false);
  expect(matchesMetaSearch(requested.replace(tomorrow, ""), requested)).toBe(true);
  expect(matchesMetaSearch(requested.replace("2000-01-01", ""), requested)).toBe(true);
});

it("admits only active ads launched inside a cross-month interval and includes both boundaries", async () => {
  const url =
    pageUrl +
    "&is_targeted_country=false&sort_data%5Bmode%5D=relevancy_monthly_grouped&sort_data%5Bdirection%5D=desc&start_date%5Bmin%5D=2023-12-30&start_date%5Bmax%5D=2024-03-01";
  const fixture = ["Dec 29, 2023", "Dec 30, 2023", "Feb 29, 2024", "Mar 1, 2024", "Jan 15, 2024"]
    .map((day, index) =>
      confirmedCard(12345701 + index, pageId, index === 4 ? "Inactive" : "Active").replace(
        "Feb 28, 2024",
        day,
      ),
    )
    .join("");
  const html = await readFixture(url, fixture);
  expect(idsIn(html)).toEqual(["12345702", "12345703"]);
  expect(html).toContain('data-ad-active="true" data-ad-first="2024-02-29"');
  expect(
    (
      await setup({ url: url.replace("active_status=active", "active_status=all") }).reader(
        url,
        url,
      )
    ).html,
  ).toBe("");
});

it("collects grouped variants before a later listing can exhaust the page budget", async () => {
  const { reader, contents } = setup({ url: pageUrl });
  const item = (id: string) => ({
    id,
    links: [{ href: "/profile.php?id=" + pageId, label: "Example Page", evidence: true }],
    active: true,
    started: "Started running on Feb 28, 2024",
  });
  contents.executeJavaScriptInIsolatedWorld
    .mockResolvedValueOnce({
      url: pageUrl,
      cards: [{ ...item("12345701"), versions: 2 }],
      more: true,
    })
    .mockResolvedValueOnce({ url: pageUrl, cards: [item("12345702")] })
    .mockResolvedValueOnce({ url: pageUrl, cards: [item("12345703")], more: false });
  const { html } = await reader(pageUrl, pageUrl);
  expect(idsIn(html)).toEqual(["12345701", "12345702", "12345703"]);
  expect(contents.executeJavaScriptInIsolatedWorld.mock.calls[1]?.[1][0]?.code).toContain(
    'true,"12345701"]',
  );
});

it("stops a Most recent partition at a fully verified older batch and reports partial exhaustion", async () => {
  const url =
    pageUrl +
    "&is_targeted_country=false&sort_data%5Bmode%5D=relevancy_monthly_grouped&sort_data%5Bdirection%5D=desc&start_date%5Bmin%5D=2024-02-01&start_date%5Bmax%5D=2024-03-01";
  const { reader, contents } = setup({ url });
  const card = (id: string, day: string) => ({
    id,
    links: [{ href: "/profile.php?id=" + pageId, label: "Example Page", evidence: true }],
    active: true,
    started: "Started running on " + day,
  });
  contents.executeJavaScriptInIsolatedWorld
    .mockResolvedValueOnce({
      url,
      reportedTotal: 1300,
      cards: [card("12345701", "Feb 15, 2024"), card("12345702", "Jan 15, 2024")],
      more: true,
    })
    .mockResolvedValueOnce({ url, cards: [card("12345703", "Jan 1, 2024")], more: true });
  const { html } = await reader(url, url);
  expect(idsIn(html)).toEqual(["12345701"]);
  expect(html).toContain(
    'data-ad-coverage="partial" data-ad-stop="exhausted" data-ad-has-more="false"',
  );
  expect(contents.executeJavaScriptInIsolatedWorld).toHaveBeenCalledTimes(2);
});

it("keeps the admitted Library ID when the matching heading and card use a different profile ID", async () => {
  const profile = "61581625595500";
  const heading = `<header><h1><a href="/profile.php?id=${profile}">Example Page</a></h1></header>`;
  const body =
    heading + confirmedCard(12345701, profile) + confirmedCard(12345702, "61581625595501");
  const html = await readFixture(pageUrl, body);
  expect(idsIn(html)).toEqual(["12345701"]);
  expect(html).toContain(`data-ad-page-id="${pageId}"`);
  expect(
    idsIn(
      await readFixture(
        pageUrl,
        `<header><a href="/ads/library/?view_all_page_id=${profile}">Conflict</a></header>` + body,
      ),
    ),
  ).toEqual([]);
});

it("uses a unique public advertiser option, never a numeric profile, for keyword cards", async () => {
  const card = confirmedCard(12345701, "61581625595500").replace("Example Page", "Airbnb");
  const field = '<input placeholder="Search by keyword or advertiser"/>';
  const option = '<li role="option" id="pageID:830873986770505">Airbnb<br>Bookstore</li>';
  const html = await readFixture(queryUrl, field + option + card);
  expect(html).toContain('data-ad-page-id="830873986770505"');
  expect(
    await readFixture(
      queryUrl,
      field + option + option.replace("830873986770505", "830873986770506") + card,
    ),
  ).not.toContain("data-ad-page-id=");
  expect(await readFixture(queryUrl, card)).not.toContain("data-ad-page-id=");
});
