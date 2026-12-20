import * as Effect from "effect/Effect";

export type RetryAfter = (header?: string) => void;

export class AdSearchPacing {
  private readonly platforms = new Map<string, { resume: number }>();

  private readonly now: () => number;
  private readonly wait: (ms: number, signal: AbortSignal) => Promise<void>;

  constructor(
    now = () => performance.now(),
    wait = (ms: number, signal: AbortSignal) => Effect.runPromise(Effect.sleep(ms), { signal }),
  ) {
    this.now = now;
    this.wait = wait;
  }

  async run<A>(platform: string, signal: AbortSignal, attempt: (retry: RetryAfter) => Promise<A>) {
    const state = this.platforms.get(platform) ?? { resume: 0 };
    this.platforms.set(platform, state);
    for (let index = 0; ; index++) {
      for (;;) {
        signal.throwIfAborted();
        const now = this.now();
        if (now >= state.resume) {
          state.resume = now + 15_000;
          break;
        }
        await this.wait(Math.min(60_000, Math.ceil(state.resume - now)), signal);
      }
      let limited = false;
      const result = await attempt((header) => {
        limited = true;
        const seconds = Number(header);
        const delay = Number.isFinite(seconds)
          ? seconds * 1000
          : Date.parse(header ?? "") - (performance.timeOrigin + performance.now());
        state.resume = Math.max(state.resume, this.now() + Math.max(30_000, delay || 0));
      });
      if (!limited || index > 0) return result;
    }
  }
}
