import type { AdLibraryCreative, AdLibraryResponse } from "@amicited/cloud-client/adLibrary";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";

import { act, fakeTimers, render } from "../../test/render";
import { AdLibrarySearchPanel } from "./AdLibrary";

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
  await using screen = await render(
    <AdLibrarySearchPanel workspaceId={workspaceId} startSearch={start} pollSearch={poll} />,
    { router: "/ad-library" },
  );
  using _timers = fakeTimers();
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("button", { name: "Search ads" }).click();
  await expect.element(screen.getByText("Waiting for a personal worker…")).toBeVisible();
  expect(start).toHaveBeenCalledWith({
    workspaceId,
    query: "Airbnb",
    requestId: expect.any(String),
  });
  await expect
    .element(screen.getByRole("link", { name: "Background workers" }))
    .toHaveAttribute("href", "/settings/general#background-workers");
  await screen.getByText("Public sources").click();
  await expect.element(screen.getByText("Searching…", { exact: true })).toBeVisible();
  await expect.element(screen.getByText("Search on platform")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Search ads" }).click();
  await act(() => vi.advanceTimersByTimeAsync(3500));
  expect(poll).toHaveBeenCalledWith(searchId);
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
      workspaceId={workspaceId}
      linkedSearchId={linkedSearchId}
      clearLink={clearLink}
      startSearch={start}
      pollSearch={poll}
    />
  );
  await using screen = await render(panel(searchId), { router: `/ad-library?search=${searchId}` });
  await expect.element(screen.getByText("Loading search results…")).toBeVisible();
  await act(() => resolveExisting({ ...job, state: "complete", ads: [ad] }));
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
    <AdLibrarySearchPanel workspaceId={workspaceId} startSearch={start} pollSearch={vi.fn()} />,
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
    <AdLibrarySearchPanel workspaceId={workspaceId} startSearch={start} pollSearch={vi.fn()} />,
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
      <AdLibrarySearchPanel workspaceId={workspaceId} startSearch={start} pollSearch={vi.fn()} />,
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
    <AdLibrarySearchPanel workspaceId={workspaceId} startSearch={start} pollSearch={vi.fn()} />,
    { router: "/ad-library" },
  );
  await screen.getByRole("textbox", { name: "Advertiser or website" }).fill("Airbnb");
  await screen.getByRole("combobox", { name: "Platform" }).click();
  await page.getByRole("option", { name: "Temu" }).click();
  await screen.getByRole("button", { name: "Search ads" }).click();
  expect(start).toHaveBeenCalledWith({
    workspaceId,
    query: "Airbnb",
    platform: "temu",
    requestId: expect.any(String),
  });
  await expect.element(screen.getByText("Search on platform")).toBeVisible();
  await expect
    .element(screen.getByRole("link").first())
    .toHaveAttribute("href", "https://ads.temu.com/library");
  await expect.element(screen.getByText(/found no matching ads/)).not.toBeInTheDocument();
});
