import type { AdLibraryCreative, AdLibraryResponse } from "@amicited/cloud-client/adLibrary";
import { expect, it, vi } from "vite-plus/test";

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

it("shows queued status and personal worker setup after starting a search", async () => {
  const start = vi.fn(async () => job);
  const poll = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    ads: [ad],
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
  await act(() => vi.advanceTimersByTimeAsync(3500));
  expect(poll).toHaveBeenCalledWith(searchId);
  await expect.element(screen.getByText("Public creative copy")).toBeVisible();
});

it("lets the user inspect a public creative and see source availability", async () => {
  const start = vi.fn(async (): Promise<AdLibraryResponse> => ({
    ...job,
    state: "complete",
    ads: [ad, { ...ad, ad_id: "other", title: "A second ad", text: "Second creative copy" }],
    sources: [
      {
        platform: "meta",
        name: "Meta",
        url: "https://www.facebook.com/ads/library/",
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
    .element(screen.getByText("No public ads matched this search.", { exact: false }))
    .toBeVisible();
  expect(start.mock.calls[0]?.[0].requestId).toBe(start.mock.calls[1]?.[0].requestId);
});
