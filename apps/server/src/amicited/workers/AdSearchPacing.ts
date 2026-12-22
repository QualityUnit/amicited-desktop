import * as Effect from "effect/Effect";

export type RetryAfter = (header?: string) => void;

interface PlatformPacing {
  searchAt: number;
  retryAt: number;
  active?: Promise<void>;
}

export class AdSearchPacing {
  private readonly platforms = new Map<string, PlatformPacing>();

  private readonly now: () => number;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(
    now = () => performance.now(),
    wait = (ms: number, signal: AbortSignal) => Effect.runPromise(Effect.sleep(ms), { signal }),
  ) {
    this.now = now;
    this.wait = wait;
  }

  async run<A>(
    platform: string,
    signal: AbortSignal,
    attempt: (retry: RetryAfter) => Promise<A>,
    followup = false,
  ) {
    const state = this.platforms.get(platform) ?? { searchAt: 0, retryAt: 0 };
    this.platforms.set(platform, state);
    for (let index = 0; ; index++) {
      for (;;) {
        signal.throwIfAborted();
        const active = state.active;
        if (active) {
          await Effect.runPromise(
            Effect.promise(() => active),
            { signal },
          );
          continue;
        }
        const remaining = Math.max(state.retryAt, followup ? 0 : state.searchAt) - this.now();
        if (remaining <= 0) break;
        await this.wait(Math.min(60_000, Math.ceil(remaining)), signal);
      }
      const settled = Promise.withResolvers<void>();
      state.active = settled.promise;
      let limited = false;
      try {
        const result = await attempt((header) => {
          limited = true;
          const seconds = Number(header);
          const delay = Number.isFinite(seconds)
            ? seconds * 1000
            : Date.parse(header ?? "") - (performance.timeOrigin + performance.now());
          state.retryAt = Math.max(state.retryAt, this.now() + Math.max(30_000, delay || 0));
        });
        if (!limited || index > 0) return result;
      } catch (error) {
        if (!limited || index > 0) throw error;
      } finally {
        if (!followup) state.searchAt = this.now() + 15_000;
        delete state.active;
        settled.resolve();
      }
    }
  }
}
