import type { BrowserContext } from "playwright-core";
import { expect, it, vi } from "vite-plus/test";

import * as AdBrowser from "./AdBrowser.ts";
import { AdSearchPacing } from "./AdSearchPacing.ts";
import * as GoogleBrowser from "./GoogleBrowser.ts";
import { workerBrowser } from "./WorkerBrowser.ts";
import type { WorkerAssignment } from "./WorkerProtocol.ts";

function assignment(slot: number, platform: "linkedin" | "booking"): WorkerAssignment {
  return {
    assignment_id: `00000000-0000-4000-8000-00000000000${slot}`,
    task_id: `00000000-0000-4000-8000-00000000001${slot}`,
    slot,
    kind: "ads.discover",
    version: platform === "linkedin" ? 2 : 1,
    expires_at: "2030-01-01",
    input: {
      url:
        platform === "linkedin"
          ? "https://www.linkedin.com/ad-library/"
          : "https://www.booking.com/",
      html: "",
      viewer_allowed: false,
      discovery: { query: "Acme", platform },
    },
  };
}

it("paces separate HTTP searches across slots independently by platform and respects 429", async () => {
  vi.useFakeTimers();
  vi.setSystemTime(0);
  const started: { host: string; at: number }[] = [];
  let limited = false;
  const now = () => vi.getMockedSystemTime()!.getTime();
  const request = vi
    .spyOn(AdBrowser, "adBrowserRequest")
    .mockImplementation(
      async (_page, _signal, _budget, _allowed, _accept, retry) => async (url) => {
        const host = new URL(url).hostname;
        started.push({ host, at: now() });
        if (host === "www.linkedin.com") {
          if (!limited) {
            limited = true;
            retry?.("3");
            throw new Error("Too many requests");
          }
          return '<form action="/ad-library/search"></form><h1>No results found</h1>';
        }
        return '{"data":{"searchAdvertisement":{"items":[],"resultsCount":0}}}';
      },
    );
  const pacing = new AdSearchPacing(now);
  const worker = workerBrowser(
    async () =>
      ({
        newPage: async () => ({ url: () => "about:blank" }),
        close: async () => undefined,
      }) as unknown as BrowserContext,
    undefined,
    pacing,
  );
  const budget = { speed: () => null, charge: async () => undefined };
  const controllers = [new AbortController(), new AbortController(), new AbortController()];
  const tasks = controllers.map((controller, index) =>
    worker.execute(
      assignment(index + 1, index === 1 ? "booking" : "linkedin"),
      controller.signal,
      () => undefined,
      budget,
    ),
  );
  const finish = Promise.allSettled(tasks);
  try {
    await vi.advanceTimersByTimeAsync(0);
    expect(started.map(({ at }) => at)).toEqual([0, 0]);
    expect(new Set(started.map(({ host }) => host)).size).toBe(2);

    controllers[2]!.abort();
    await vi.advanceTimersByTimeAsync(15_000);
    expect(started.map(({ at }) => at)).toEqual([0, 0, 15_000]);
    expect(started[2]?.host).not.toBe("www.linkedin.com");

    await vi.advanceTimersByTimeAsync(15_000);
    expect(started[3]).toEqual({ host: "www.linkedin.com", at: 30_000 });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(started[4]).toEqual({ host: "www.linkedin.com", at: 45_000 });
    expect(started).toHaveLength(5);
    expect((await finish).map(({ status }) => status)).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
    ]);
  } finally {
    controllers.forEach((controller) => controller.abort());
    await finish;
    request.mockRestore();
    vi.useRealTimers();
  }
});

it("reopens the single-use Google browser after a rate limit", async () => {
  const started: number[] = [];
  let now = 0;
  let contexts = 0;
  const google = vi
    .spyOn(GoogleBrowser, "googleBrowserRequest")
    .mockImplementation(async (_page, _signal, _budget, _close, _country, retry) => {
      const current = contexts;
      return async () => {
        started.push(now);
        if (current === 1) {
          retry?.();
          throw new Error("Too many requests");
        }
        return "<creative-grid></creative-grid>";
      };
    });
  const pacing = new AdSearchPacing(
    () => now,
    async (delay) => {
      now += delay;
    },
  );
  const browser = workerBrowser(
    async () => {
      contexts++;
      return {
        newPage: async () => ({}),
        close: async () => undefined,
      } as unknown as BrowserContext;
    },
    undefined,
    pacing,
  );
  try {
    await browser.execute(
      {
        ...assignment(1, "booking"),
        input: {
          url: "https://adstransparency.google.com/",
          html: "",
          viewer_allowed: false,
          discovery: { query: "acme.com", platform: "google" },
        },
      },
      new AbortController().signal,
      () => undefined,
      { speed: () => null, charge: async () => undefined },
    );
    expect(contexts).toBe(2);
    expect(started).toEqual([0, 30_000]);
  } finally {
    google.mockRestore();
  }
});
