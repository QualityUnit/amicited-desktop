import { expect, it, vi } from "vite-plus/test";

import { workerTransport } from "./WorkerTransport.ts";

it("charges complete uploaded and downloaded JSON once per attempt and refuses redirects", async () => {
  const request = { slots: [1], submissions: [{ result: { content: "Web ü" } }] };
  const response = { acknowledgements: [{ status: "accepted" }] };
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    expect(await new Response(init?.body).text()).toBe(JSON.stringify(request));
    expect(init).toMatchObject({
      redirect: "error",
      headers: { authorization: "Bearer token", "accept-encoding": "identity" },
    });
    return new Response(JSON.stringify(response));
  });
  const charge = vi.fn(async () => {});
  const transport = workerTransport("https://example.com/v2/amicited/desktop-workers", fetcher);
  expect(
    await transport(
      "exchange",
      { workspace_id: "workspace" },
      "token",
      new AbortController().signal,
      {
        speed: () => null,
        charge,
      },
      request,
    ),
  ).toEqual(response);
  expect(charge.mock.calls).toEqual([
    [new TextEncoder().encode(JSON.stringify(request)).length, "upload"],
    [new TextEncoder().encode(JSON.stringify(response)).length, "download"],
  ]);
});

it("never enqueues an upload chunk rejected by the shared data allowance", async () => {
  const fetcher = vi.fn<typeof fetch>(async (_url, init) => {
    await new Response(init?.body).text();
    return new Response("{}");
  });
  const transport = workerTransport("https://example.com/v2/amicited/desktop-workers", fetcher);
  await expect(
    transport(
      "exchange",
      {},
      "token",
      new AbortController().signal,
      {
        speed: () => null,
        charge: async () => {
          throw new Error("Data allowance reached.");
        },
      },
      { slots: [1] },
    ),
  ).rejects.toThrow("Data allowance reached.");
});

it("preserves the queue status when its error response cannot be read", async () => {
  const fetcher = vi.fn<typeof fetch>(
    async () =>
      new Response(
        new ReadableStream({
          pull(controller) {
            controller.error(new Error("private response body"));
          },
        }),
        { status: 500, headers: { "retry-after": "3" } },
      ),
  );
  const transport = workerTransport("https://example.com/v2/amicited/desktop-workers", fetcher);
  await expect(
    transport("exchange", {}, "token", new AbortController().signal, {
      speed: () => null,
      charge: async () => {},
    }),
  ).rejects.toMatchObject({ status: 500, retryAfterSeconds: 3 });
});
