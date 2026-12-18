import { expect, it, vi } from "vite-plus/test";

import { AdLibraryClient, adLibraryErrorMessage } from "./AdLibrary.ts";

const domainId = "8c139160-4881-4c0f-b7a1-59ac9d3ca0c9";
const workspaceId = "e631337e-5d91-4ff4-ae94-0276abba7c65";
const searchId = "2376140c-09f5-4fad-9178-16a9e3959997";
const requestId = "ce8c1027-908d-4c8f-b722-2dc548fbb068";
const origin = "https://api.example.test";
const request = { workspaceId, domainId, query: "Airbnb", platform: "meta", requestId };
const search = { search_id: searchId, state: "queued", query: "Airbnb", ads: [], sources: [] };

function setup() {
  let current = workspaceId;
  let email = "owner@example.test";
  const account = {
    workerWorkspace: vi.fn(async () => ({ id: current, email })),
    client: vi.fn(() => ({ accountAccessToken: async () => "fixture-token" })),
  };
  const fetchCloud = vi.fn<typeof fetch>();
  const client = new AdLibraryClient(origin, account, fetchCloud);
  return {
    client,
    fetchCloud,
    account,
    switchWorkspace: (workspace: string) => (current = workspace),
    switchAccount: (address: string) => (email = address),
  };
}

it("starts and reads an authenticated search on the desktop API", async () => {
  const { client, fetchCloud, account } = setup();
  fetchCloud
    .mockResolvedValueOnce(Response.json(search, { status: 202 }))
    .mockResolvedValueOnce(Response.json({ ...search, state: "complete" }));
  const { signal } = new AbortController();
  expect(await client.start(request, signal)).toEqual(search);
  expect(await client.poll({ workspaceId, domainId, searchId }, signal)).toMatchObject({
    state: "complete",
  });
  expect(account.client).toHaveBeenCalledWith(workspaceId);
  expect(fetchCloud.mock.calls).toEqual([
    [
      new URL(
        `/v2/amicited/desktop-workers/ad-library/search?workspace_id=${workspaceId}&domain_id=${domainId}`,
        origin,
      ),
      expect.objectContaining({
        method: "POST",
        headers: { Authorization: "Bearer fixture-token", "Content-Type": "application/json" },
        body: JSON.stringify({ query: "Airbnb", platform: "meta", request_id: requestId }),
        redirect: "error",
      }),
    ],
    [
      new URL(
        `/v2/amicited/desktop-workers/ad-library/search/${searchId}?workspace_id=${workspaceId}&domain_id=${domainId}`,
        origin,
      ),
      expect.objectContaining({
        method: "GET",
        headers: { Authorization: "Bearer fixture-token" },
      }),
    ],
  ]);
});

it("sends an explicit search country and rejects a different returned market", async () => {
  const { client, fetchCloud } = setup();
  const { signal } = new AbortController();
  fetchCloud.mockResolvedValueOnce(Response.json({ ...search, country: "SK" }));
  await expect(client.start({ ...request, country: "SK" }, signal)).resolves.toMatchObject({
    country: "SK",
  });
  expect(fetchCloud.mock.calls[0]?.[1]?.body).toBe(
    JSON.stringify({
      query: "Airbnb",
      platform: "meta",
      country: "SK",
      request_id: requestId,
    }),
  );
  fetchCloud.mockResolvedValueOnce(Response.json({ ...search, country: "FR" }));
  await expect(client.start({ ...request, country: "SK" }, signal)).rejects.toThrow(
    "Unexpected Ad Library market",
  );
  await expect(
    client.start({ ...request, platform: "apple", country: "US" }, signal),
  ).rejects.toThrow("Select a country");
  expect(fetchCloud).toHaveBeenCalledTimes(2);
});

it("reads 1000 aggregated creatives and their historical count in one poll", async () => {
  const { client, fetchCloud } = setup();
  const ads = Array.from({ length: 1_000 }, (_, index) => ({
    platform: "meta",
    ad_id: String(100_000 + index),
    advertiser: "Airbnb",
    domain: "airbnb.com",
    title: "Public creative",
    text: "🌿".repeat(500),
    format: "image",
    country: "US",
    first_seen: "2026-10-07",
    last_seen: null,
    source_url: `https://www.facebook.com/ads/library/?id=${100_000 + index}`,
    provenance: "live",
    image_url: null,
  }));
  const result = { ...search, state: "complete", ads, historical_count: 950 };
  const payload = JSON.stringify(result);
  expect(new TextEncoder().encode(payload).byteLength).toBeGreaterThan(2 * 1024 * 1024);
  fetchCloud.mockResolvedValueOnce(new Response(payload));
  const { signal } = new AbortController();
  expect(await client.poll({ workspaceId, domainId, searchId }, signal)).toEqual(result);
  expect(fetchCloud).toHaveBeenCalledOnce();

  fetchCloud.mockResolvedValueOnce(Response.json({ ...result, ads: [...ads, ads[0]] }));
  await expect(client.poll({ workspaceId, domainId, searchId }, signal)).rejects.toThrow();
  expect(fetchCloud).toHaveBeenCalledTimes(2);
});

it("refuses a workspace mismatch and discards results after a workspace switch", async () => {
  const { client, fetchCloud, switchWorkspace, switchAccount } = setup();
  const { signal } = new AbortController();
  await expect(client.start({ ...request, workspaceId: requestId }, signal)).rejects.toThrow(
    "Select your signed-in AmICited workspace",
  );
  expect(fetchCloud).not.toHaveBeenCalled();
  fetchCloud.mockImplementationOnce(async () => {
    switchWorkspace(requestId);
    return Response.json(search);
  });
  await expect(client.start(request, signal)).rejects.toThrow(
    "Your AmICited account or workspace changed",
  );
  switchWorkspace(workspaceId);
  fetchCloud.mockImplementationOnce(async () => {
    switchAccount("other@example.test");
    return Response.json(search);
  });
  await expect(client.start(request, signal)).rejects.toThrow(
    "Your AmICited account or workspace changed",
  );
});

it("keeps upstream details private and rejects an unrelated poll response", async () => {
  const { client, fetchCloud } = setup();
  const { signal } = new AbortController();
  fetchCloud.mockResolvedValueOnce(new Response("private upstream error", { status: 403 }));
  await expect(client.start(request, signal).catch(adLibraryErrorMessage)).resolves.toBe(
    "Your AmICited account cannot search ads in this workspace.",
  );
  fetchCloud.mockResolvedValueOnce(Response.json({ ...search, search_id: requestId }));
  await expect(client.poll({ workspaceId, domainId, searchId }, signal)).rejects.toThrow(
    "Unexpected Ad Library search.",
  );
});
