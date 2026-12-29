import type {
  AdLibraryCreative,
  AdLibraryResponse,
  AdLibrarySearch,
} from "@amicited/cloud-client/adLibrary";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { AdLibrarySearchPanel } from "./AdLibrary";

const domainId = "8c139160-4881-4c0f-b7a1-59ac9d3ca0c9";
const workspaceId = "e631337e-5d91-4ff4-ae94-0276abba7c65";
const searchId = "2376140c-09f5-4fad-9178-16a9e3959997";
const job: AdLibraryResponse = {
  search_id: searchId,
  state: "queued",
  query: "Airbnb",
  ads: [],
  sources: [],
};
const ad: AdLibraryCreative = {
  ad_id: "fixture-creative",
  platform: "meta",
  advertiser: "Airbnb",
  domain: "airbnb.com",
  title: "Plan your next trip",
  text: "Public creative copy",
  format: "video",
  country: "US",
  first_seen: "2026-10-07",
  last_seen: null,
  source_url: "https://www.facebook.com/ads/library/?id=123456789",
  provenance: "live",
  image_url: null,
};
const metaSource = {
  platform: "meta",
  name: "Meta",
  url: "https://www.facebook.com/ads/library/",
  status: "external",
  note: "Open the public Meta library.",
} as const;

it("shows queued status and personal worker setup after starting a search", async () => {
  const start = vi.fn(async () => ({
    ...job,
    sources: [{ ...metaSource, pending: true }],
  }));
  const poll = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    ads: [ad],
    sources: [{ ...metaSource, status: "live", pending: false }],
  }));
  poll.mockResolvedValueOnce({ ...job, sources: [{ ...metaSource, pending: true }] });
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={poll}
    />,
    { router: "/ad-library" },
  );
  using _timers = fakeTimers();
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("button", { name: "Search ads" }).click();
  await expect.element(screen.getByText("Waiting for a personal worker…")).toBeVisible();
  expect(start).toHaveBeenCalledWith({
    workspaceId,
    domainId,
    query: "Airbnb",
    requestId: expect.any(String),
  });
  await expect
    .element(screen.getByRole("link", { name: "Background workers" }))
    .toHaveAttribute("href", "/settings/general#background-workers");
  await screen.getByText("Public sources").click();
  await expect.element(screen.getByText("Searching…", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Manual search")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Search ads" }).click();
  await act(() => vi.advanceTimersByTimeAsync(3500));
  expect(poll).toHaveBeenCalledWith(searchId);
  await expect.element(screen.getByText("Waiting for a personal worker…")).toBeVisible();
  await act(() => vi.advanceTimersByTimeAsync(3500));
  await expect.element(screen.getByText("Public creative copy")).toBeVisible();
  await expect.element(screen.getByText("Live source")).toBeVisible();
  expect(start).toHaveBeenCalledTimes(1);
});

it("loads an existing search, hides it when the link changes, and starts a fresh search on submit", async () => {
  const nextId = "071ce81e-f8b2-48bc-94cc-5ebfdb945ddf";
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    query: "New advertiser",
  }));
  let resolveExisting!: (result: AdLibraryResponse) => void;
  const existing = new Promise<AdLibraryResponse>((resolve) => {
    resolveExisting = resolve;
  });
  const poll = vi.fn(async (id: string) => {
    if (id === nextId) throw new Error("This search was not found in your workspace.");
    return existing;
  });
  const clearLink = vi.fn();
  const panel = (linkedSearchId?: string) => (
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      linkedSearchId={linkedSearchId}
      clearLink={clearLink}
      startSearch={start}
      pollSearch={poll}
    />
  );
  await using screen = await render(panel(searchId), { router: `/ad-library?search=${searchId}` });
  await expect.element(screen.getByText("Loading search results…")).toBeVisible();
  await act(() =>
    resolveExisting({
      ...job,
      state: "complete",
      ads: [ad],
      sources: [
        { ...metaSource, status: "live" },
        { ...metaSource, platform: "apple", name: "Apple" },
      ],
    }),
  );
  await screen.getByText("Public sources").click();
  await expect.element(screen.getByRole("link", { name: "Meta" })).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Apple" })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Public creative copy")).toBeVisible();
  expect(poll).toHaveBeenCalledWith(searchId);
  expect(start).not.toHaveBeenCalled();

  await screen.rerender(panel(nextId));
  await expect
    .element(screen.getByRole("alert").getByText("This search was not found in your workspace."))
    .toBeVisible();
  await expect.element(screen.getByText("Public creative copy")).not.toBeInTheDocument();
  expect(poll).toHaveBeenLastCalledWith(nextId);
  expect(start).not.toHaveBeenCalled();

  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("New advertiser");
  await screen.getByRole("button", { name: "Search ads" }).click();
  expect(clearLink).toHaveBeenCalledOnce();
  await screen.rerender(panel());
  await expect
    .element(screen.getByRole("heading", { name: "Results for New advertiser" }))
    .toBeVisible();
  expect(start).toHaveBeenCalledOnce();
});

it("submits a supported search country and opens matching non-US creative links", async () => {
  const sourceUrl = "https://adstransparency.google.com/?domain=airbnb.com&region=FR";
  const creativeUrl =
    "https://adstransparency.google.com/advertiser/AR15908226811872411649/creative/CR06888804355084910590?region=FR";
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    country: "FR",
    ads: [{ ...ad, platform: "google", country: "FR", source_url: creativeUrl }],
    sources: [{ platform: "google", name: "Google", url: sourceUrl, status: "live", note: "" }],
  }));
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={vi.fn()}
    />,
    { router: "/ad-library" },
  );
  const platform = screen.getByRole("combobox", { name: "Platform", exact: true });
  const country = screen.getByRole("combobox", { name: "Search country", exact: true });
  await expect.element(country).toHaveTextContent("Provider defaults");
  await platform.click();
  await page.getByRole("option", { name: "Apple", exact: true }).click();
  await country.click();
  await expect
    .element(page.getByRole("option", { name: "United States", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("option", { name: "France", exact: true }).click();
  await platform.click();
  await page.getByRole("option", { name: "LinkedIn", exact: true }).click();
  await expect.element(platform).toHaveTextContent("LinkedIn");
  await expect.element(country).toHaveTextContent("France");
  await platform.click();
  await page.getByRole("option", { name: "Google", exact: true }).click();

  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("airbnb.com");
  await screen.getByRole("button", { name: "Search ads" }).click();
  await expect.element(screen.getByText("Search country: France")).toBeVisible();
  expect(start).toHaveBeenCalledWith(
    expect.objectContaining({ country: "FR", platform: "google" }),
  );
  await expect
    .element(screen.getByRole("link", { name: "Open original creative" }))
    .toHaveAttribute("href", creativeUrl);
  await screen.getByText("Public sources").click();
  await expect
    .element(screen.getByRole("link", { name: "Google" }))
    .toHaveAttribute("href", sourceUrl);
});

it("reveals more fetched ads without another request and resets the page for a new search", async () => {
  const ads = Array.from({ length: 1000 }, (_, index) => ({
    ...ad,
    ad_id: String(index + 1),
    title: `Creative number ${index + 1}`,
    format: index === 999 ? "image" : "video",
  }));
  const start = vi.fn(async (input: AdLibrarySearch): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    query: input.query,
    ads,
    ...(input.query === "Airbnb" ? { historical_count: 950 } : {}),
  }));
  const poll = vi.fn();
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={poll}
    />,
    { router: "/ad-library" },
  );
  const query = screen.getByRole("textbox", { name: "Advertiser or website" });
  const submit = screen.getByRole("button", { name: "Search ads" });
  const more = screen.getByRole("button", { name: "Load more" });
  await query.fill("Airbnb");
  await submit.click();
  await expect
    .element(screen.getByRole("button", { name: /Creative number 20(?!\d)/ }))
    .toBeVisible();
  expect(screen.getByRole("button", { name: /Creative number 21(?!\d)/ }).elements()).toHaveLength(
    0,
  );
  await more.click();
  await expect
    .element(screen.getByRole("button", { name: /Creative number 40(?!\d)/ }))
    .toBeVisible();
  await more.click();
  await expect
    .element(screen.getByRole("button", { name: /Creative number 45(?!\d)/ }))
    .toBeVisible();
  await expect.element(more).toBeVisible();
  await expect
    .element(screen.getByText("Includes 950 ads from earlier searches for this website."))
    .toBeVisible();
  await screen.getByRole("combobox", { name: "Format", exact: true }).click();
  await page.getByRole("option", { name: "video", exact: true }).click();
  await expect
    .element(screen.getByText("Includes 949 ads from earlier searches for this website."))
    .toBeVisible();
  expect(screen.getByRole("button", { name: /Creative number 21(?!\d)/ }).elements()).toHaveLength(
    0,
  );
  await more.click();
  await expect
    .element(screen.getByRole("button", { name: /Creative number 40(?!\d)/ }))
    .toBeVisible();
  expect(start).toHaveBeenCalledOnce();
  expect(poll).not.toHaveBeenCalled();

  await query.fill("Other company");
  await submit.click();
  await expect
    .element(screen.getByRole("heading", { name: "Results for Other company" }))
    .toBeVisible();
  expect(screen.getByRole("button", { name: /Creative number 21(?!\d)/ }).elements()).toHaveLength(
    0,
  );
  await expect.element(more).toBeVisible();
  await expect
    .element(screen.getByText("Includes 950 ads from earlier searches for this website."))
    .not.toBeInTheDocument();
});

function capturePreviewUrls() {
  const setAttribute = Element.prototype.setAttribute;
  const mount = vi.spyOn(HTMLImageElement.prototype, "src", "set").mockImplementation(function (
    this: HTMLImageElement,
    value,
  ) {
    this.dataset.testSrc = value;
  });
  const attribute = vi.spyOn(Element.prototype, "setAttribute").mockImplementation(function (
    this: Element,
    name,
    value,
  ) {
    setAttribute.call(
      this,
      this.tagName === "IMG" && name === "src" ? "data-test-src" : name,
      value,
    );
  });
  return {
    [Symbol.dispose]() {
      attribute.mockRestore();
      mount.mockRestore();
    },
  };
}

it("filters fetched results by creative facts and keeps unknown dates only with unrestricted dates", async () => {
  using _images = capturePreviewUrls();
  const adImage = "https://is5-ssl.mzstatic.com/image/thumb/creative.png";
  const ads: AdLibraryCreative[] = [
    {
      ...ad,
      ad_id: "1",
      title: "First day",
      platform: "apple",
      image_url: adImage,
      first_seen: "2026-10-07",
    },
    {
      ...ad,
      ad_id: "2",
      title: "Last day",
      first_seen: "2026-10-09",
      image_url: "https://untrusted.test/ad.png",
    },
    { ...ad, ad_id: "3", title: "Unknown day", first_seen: null, country: "FR" },
    { ...ad, ad_id: "4", title: "Outside range", first_seen: "2026-10-10", format: "image" },
    {
      ...ad,
      ad_id: "5",
      title: "Another advertiser",
      advertiser: "Booking.com",
      first_seen: "2026-10-08",
    },
  ];
  const start = vi.fn(async (input: AdLibrarySearch): Promise<AdLibraryResponse> => ({
    ...job,
    query: input.query,
    state: "complete",
    ads,
  }));
  const poll = vi.fn();
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={poll}
    />,
    { router: "/ad-library" },
  );
  const query = screen.getByRole("textbox", { name: "Advertiser or website" });
  const submit = screen.getByRole("button", { name: "Search ads" });
  await query.fill("Airbnb");
  await submit.click();
  const pick = async (label: string, value: string) => {
    await screen.getByRole("combobox", { name: label, exact: true }).click();
    await page.getByRole("option", { name: value, exact: true }).click();
  };
  const filters = screen.getByRole("group", { name: "Filter results" });
  const heading = screen.getByRole("heading", { name: "Results for Airbnb" });
  await expect.element(filters).toBeVisible();
  expect(filters.element().previousElementSibling).toBe(submit.element().closest("form"));
  expect(
    filters.element().compareDocumentPosition(heading.element()) & Node.DOCUMENT_POSITION_FOLLOWING,
  ).toBeTruthy();
  const list = screen.getByRole("list", { name: "Public ads" });
  const titles = () =>
    list
      .getByRole("button")
      .elements()
      .map((button) => button.querySelector("strong")?.textContent);
  await expect.element(list.getByRole("button", { name: /Unknown day/ })).toBeVisible();
  await pick("Advertiser", "Airbnb");
  await pick("Format", "video");
  await pick("Country", "US");
  expect(titles()).toEqual(["First day", "Last day"]);
  await pick("Image preview", "With image");
  expect(titles()).toEqual(["First day"]);
  await pick("Image preview", "Without image");
  expect(titles()).toEqual(["Last day"]);

  const clear = screen.getByRole("button", { name: "Clear filters" });
  await clear.click();
  const from = screen.getByLabelText("First seen from");
  const through = screen.getByLabelText("First seen through");
  await from.fill("2026-10-07");
  await through.fill("2026-10-09");
  expect(titles()).toEqual(["First day", "Last day", "Another advertiser"]);
  await through.fill("2026-10-06");
  await expect.element(screen.getByRole("alert")).toBeVisible();
  await expect.element(list).not.toBeInTheDocument();
  await clear.click();
  expect(titles()).toHaveLength(5);

  await from.fill("2026-10-09");
  expect(titles()).toEqual(["Last day", "Outside range"]);
  expect(start).toHaveBeenCalledOnce();
  expect(poll).not.toHaveBeenCalled();
  await query.fill("Other company");
  await submit.click();
  await expect
    .element(screen.getByRole("heading", { name: "Results for Other company" }))
    .toBeVisible();
  expect(titles()).toHaveLength(5);
  await expect.element(from).toHaveValue("");
});

it("shows only the allowlisted LinkedIn preview and preserves the creative link on image failure", async () => {
  const adImage = `https://media.licdn.com/dms/image/v2/D5610AQG/image-shrink_1280/B56aIwlk/0/1796111486934?e=1798192800&v=beta&t=${"a".repeat(43)}`;
  const source = "https://www.linkedin.com/ad-library/detail/123456";
  const linkedin = { ...ad, platform: "linkedin", source_url: source, image_url: adImage };
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    ads: [
      linkedin,
      {
        ...linkedin,
        ad_id: "untrusted-image",
        title: "Untrusted image source",
        image_url: adImage.replace("media.licdn.com", "media.licdn.com.test"),
      },
    ],
  }));
  using _images = capturePreviewUrls();
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={vi.fn()}
    />,
    { router: "/ad-library" },
  );
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("button", { name: "Search ads" }).click();
  const details = screen.getByRole("article", { name: "Creative details" });
  await expect.element(details).toBeVisible();
  const previews = screen
    .getByRole("list", { name: "Public ads" })
    .element()
    .querySelectorAll("img");
  expect(previews).toHaveLength(1);
  expect(previews[0]?.getAttribute("data-test-src")).toBe(adImage);
  const image = details.element().querySelector("img");
  expect(image?.getAttribute("data-test-src")).toBe(adImage);
  expect(image?.getAttribute("referrerpolicy")).toBe("no-referrer");
  expect(image?.getAttribute("loading")).toBe("lazy");
  await act(() => {
    image?.dispatchEvent(new Event("error"));
  });
  await expect.element(details.getByText("Image preview unavailable.")).toBeVisible();
  await expect
    .element(details.getByRole("link", { name: "Open original creative" }))
    .toHaveAttribute("href", source);

  await screen.getByRole("button", { name: /Untrusted image source/ }).click();
  expect(details.element().querySelector("img")).toBeNull();
});

it("lets the user inspect a public creative and see source availability", async () => {
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    ads: [ad, { ...ad, ad_id: "other", title: "A second ad", text: "Second creative copy" }],
    sources: [
      {
        ...metaSource,
        status: "unavailable",
        note: "The public source is temporarily unavailable.",
      },
    ],
  }));
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={vi.fn()}
    />,
    { router: "/ad-library" },
  );
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("button", { name: "Search ads" }).click();
  await expect.element(screen.getByText("Public creative copy")).toBeVisible();
  await screen.getByRole("button", { name: /A second ad/ }).click();
  await expect.element(screen.getByText("Second creative copy")).toBeVisible();
  await expect
    .element(screen.getByRole("link", { name: "Open original creative" }))
    .toHaveAttribute("href", ad.source_url);
  await screen.getByText("Public sources").click();
  await expect.element(screen.getByText("Search failed")).toBeVisible();
  await expect
    .element(screen.getByText("The public source is temporarily unavailable."))
    .toBeVisible();
});

it("reuses the request identity when a failed start is retried", async () => {
  const start = vi
    .fn<React.ComponentProps<typeof AdLibrarySearchPanel>["startSearch"]>()
    .mockRejectedValueOnce(new Error("Search is temporarily unavailable."))
    .mockResolvedValueOnce({ ...job, state: "complete" });
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={vi.fn()}
    />,
    { router: "/ad-library" },
  );
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("button", { name: "Search ads" }).click();
  await expect
    .element(screen.getByText("Search is temporarily unavailable.", { exact: true }))
    .toBeVisible();
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect
    .element(screen.getByText("The desktop could not verify results.", { exact: true }))
    .toBeVisible();
  expect(start.mock.calls[0]?.[0].requestId).toBe(start.mock.calls[1]?.[0].requestId);
});

it.each(["external", "live", "unavailable"] as const)(
  "distinguishes a completed %s source from a verified empty search",
  async (status) => {
    const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
      ...job,
      state: "complete",
      sources: [{ ...metaSource, status }],
    }));
    await using screen = await render(
      <AdLibrarySearchPanel
        domainId={domainId}
        workspaceId={workspaceId}
        startSearch={start}
        pollSearch={vi.fn()}
      />,
      { router: "/ad-library" },
    );
    await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
    await screen.getByRole("button", { name: "Search ads" }).click();
    const noMatches = screen.getByText(
      "Sources that completed the search found no matching ads. Try another advertiser or domain.",
      { exact: true },
    );
    if (status === "live") {
      await expect.element(noMatches).toBeVisible();
    } else {
      await expect
        .element(
          screen.getByText(
            "The desktop could not verify results. Open a public library to search there directly.",
            { exact: true },
          ),
        )
        .toBeVisible();
      await expect.element(noMatches).not.toBeInTheDocument();
    }
    await expect
      .element(screen.getByRole("link", { name: "Meta" }))
      .toHaveAttribute("href", metaSource.url);
  },
);

it("offers the selected platform's manual source even if another source searched successfully", async () => {
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    sources: [
      { ...metaSource, status: "live" },
      {
        platform: "temu",
        name: "Temu",
        url: "https://ads.temu.com/library",
        status: "external",
        note: "Choose an EU country and search in the Temu library.",
      },
    ],
  }));
  await using screen = await render(
    <AdLibrarySearchPanel
      domainId={domainId}
      workspaceId={workspaceId}
      startSearch={start}
      pollSearch={vi.fn()}
    />,
    { router: "/ad-library" },
  );
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("combobox", { name: "Platform" }).click();
  await page.getByRole("option", { name: "Temu" }).click();
  await screen.getByRole("button", { name: "Search ads" }).click();
  expect(start).toHaveBeenCalledWith({
    workspaceId,
    domainId,
    query: "Airbnb",
    platform: "temu",
    requestId: expect.any(String),
  });
  await expect.element(screen.getByText("Manual search")).toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Meta" })).not.toBeInTheDocument();
  await expect
    .element(screen.getByRole("link").first())
    .toHaveAttribute("href", "https://ads.temu.com/library");
  await expect.element(screen.getByText(/found no matching ads/)).not.toBeInTheDocument();
});
