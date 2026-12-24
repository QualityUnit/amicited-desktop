import { expect, it } from "vite-plus/test";
import { AdSearchPacing } from "./AdSearchPacing.ts";

it("shares the rolling window across slots and counts retries", async () => {
  let now = 0;
  const starts: number[] = [];
  const signal = new AbortController().signal;
  const limiter = new AdSearchPacing(
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  await Promise.all(
    Array.from({ length: 3 }, () => limiter.run("meta", signal, async () => starts.push(now))),
  );
  await limiter.run("meta", signal, async (retry) => {
    starts.push(now);
    retry();
  });
  expect(starts).toEqual([0, 15_000, 30_000, 45_000, 75_000]);
});

it("retries a 429 once after 30 seconds or a longer Retry-After", async () => {
  for (const [header, delay] of [
    [undefined, 30000],
    ["3", 30000],
    ["60", 60000],
  ] as const) {
    let now = 0;
    const starts: number[] = [];
    const limiter = new AdSearchPacing(
      () => now,
      async (ms) => {
        now += ms;
      },
    );
    const signal = new AbortController().signal;
    await limiter.run("google", signal, async (retry) => {
      starts.push(now);
      retry(header);
    });
    expect(starts).toEqual([0, delay]);
    await limiter.run("meta", signal, async () => expect(now).toBe(delay));
  }
});

it("does not start a retry after cancellation", async () => {
  const controller = new AbortController();
  const limiter = new AdSearchPacing(
    () => 0,
    async () => {
      controller.abort();
    },
  );
  let calls = 0;
  await expect(
    limiter.run("meta", controller.signal, async (retry) => {
      calls++;
      retry();
    }),
  ).rejects.toThrow();
  expect(calls).toBe(1);
});

it("keeps partial Meta results and respects the cooldown on the next search", async () => {
  let now = 0;
  const limiter = new AdSearchPacing(
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  const signal = new AbortController().signal;
  const result = await limiter.run(
    "meta",
    signal,
    async (retry) => {
      retry("60");
      return [now];
    },
    { keepResult: (ads) => ads.length > 0 },
  );
  expect(result).toEqual([0]);
  expect(await limiter.run("meta", signal, async () => now)).toBe(60_000);
});

it("ends optional LinkedIn details before a long retry would expire the assignment", async () => {
  let now = 0;
  const limiter = new AdSearchPacing(
    () => now,
    async (ms) => {
      now += ms;
    },
  );
  const signal = new AbortController().signal;
  await expect(
    limiter.run(
      "linkedin",
      signal,
      async (retry) => {
        retry("600");
        throw new Error("limited");
      },
      { followup: true, deadline: 105_000 },
    ),
  ).rejects.toMatchObject({ name: "TimeoutError" });
  expect(now).toBe(0);
  expect(signal.aborted).toBe(false);
});
