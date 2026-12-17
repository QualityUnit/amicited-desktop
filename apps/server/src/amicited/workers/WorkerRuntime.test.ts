import { defaultWorkerSettings, type WorkerSnapshot } from "@amicited/cloud-client/workers";
import { describe, expect, it, vi } from "vite-plus/test";

import { validateWorkerHtml, type WorkerBrowser } from "./WorkerBrowser.ts";
import type { WorkerHostSnapshot } from "./WorkerHost.ts";
import type { WorkerAssignment } from "./WorkerProtocol.ts";
import {
  decodeWorkerState,
  initialWorkerState,
  WorkerRuntime,
  type WorkerState,
} from "./WorkerRuntime.ts";
import { workerTransport } from "./WorkerTransport.ts";

const workspaceId = "97a94a78-d313-4713-880a-d645afd20dad";
const deviceId = "c600767c-af70-4692-9f20-0192e411ed50";
const html =
  '<!doctype html><html><head><title>Example</title><meta name="description" content="Description"><link rel="canonical" href="https://example.com/"></head><body><p>Test &lt;script&gt;</p><a href="https://example.com/next">Next</a></body></html>';
const start = Date.UTC(2026, 11, 17, 15);
const end = "2026-12-17T15:15:00Z";
const id = (sequence: number) => `213f403a-1e4c-42ad-a04b-${sequence.toString().padStart(12, "0")}`;
const assignment = (slot: number, sequence = slot): WorkerAssignment => ({
  assignment_id: id(sequence),
  task_id: id(sequence + 100),
  slot,
  kind: "website.extract_links",
  version: 1,
  expires_at: end,
  input: { url: "https://example.com/", html, viewer_allowed: true },
});
const exchangeResponse = (...assignments: WorkerAssignment[]) => ({
  assignments,
  acknowledgements: [],
  retry_after_seconds: 30,
});

function harness(
  options: {
    readonly state?: WorkerState;
    readonly execute?: WorkerBrowser["execute"];
    readonly exchange?: ReturnType<typeof workerTransport>;
    readonly earnings?: () => unknown;
    readonly browserReady?: () => Promise<boolean>;
  } = {},
) {
  let now = start;
  let state = options.state ?? initialWorkerState(deviceId);
  let profile: WorkerHostSnapshot["profile"] = "ethernet";
  let owner = "owner";
  let exchange = options.exchange;
  let observer: ((snapshot: WorkerSnapshot) => void) | undefined;
  const host = (): WorkerHostSnapshot => ({
    profile,
    metered: profile === "mobile",
    online: true,
    cpuPercent: 12,
    memoryMb: 84,
    idle: true,
    onPower: true,
  });
  const execute = options.execute ?? vi.fn(async () => ({ links: ["https://example.com/next"] }));
  const requests: { path: string; data: unknown }[] = [];
  const runtime = new WorkerRuntime({
    supported: true,
    state,
    write: (next) => {
      state = next;
      return Promise.resolve();
    },
    publish: (snapshot) => observer?.(snapshot),
    host: async () => host(),
    workspace: async () => ({ id: workspaceId, owner }),
    token: async () => "fixture-oauth-token",
    transport: async (...args) => {
      const [path, , , , , data] = args;
      requests.push({ path, data });
      if (path === "earnings")
        return options.earnings?.() ?? { earned_all_time: 0, earned_today: 0, slots: [] };
      return exchange ? exchange(...args) : exchangeResponse();
    },
    browser: { execute },
    ...(options.browserReady ? { browserReady: options.browserReady } : {}),
    now: () => now,
    timezone: () => "UTC",
    jitter: () => 0,
  });
  return {
    runtime,
    requests,
    state: () => state,
    waitFor: (predicate: (snapshot: WorkerSnapshot) => boolean) => {
      const waiting = Promise.withResolvers<WorkerSnapshot>();
      if (predicate(runtime.snapshot())) return Promise.resolve(runtime.snapshot());
      observer = (snapshot) => {
        if (predicate(snapshot)) {
          observer = undefined;
          waiting.resolve(snapshot);
        }
      };
      return waiting.promise;
    },
    setExchange: (next: ReturnType<typeof workerTransport>) => {
      exchange = next;
    },
    setProfile: (next: WorkerHostSnapshot["profile"]) => {
      profile = next;
    },
    setOwner: (next: string) => {
      owner = next;
    },
    advance: (milliseconds: number) => {
      now += milliseconds;
    },
  };
}

async function startPersonal(runtime: WorkerRuntime) {
  await runtime.sampleHost();
  await runtime.refreshAccount();
  await runtime.update({ ...defaultWorkerSettings, personal: true });
  await runtime.run(true);
}

describe("desktop worker policy and queue", () => {
  it("waits for consent and reports community-only eligibility explicitly", async () => {
    const { runtime, requests } = harness();
    await runtime.sampleHost();
    await runtime.tick();
    expect(requests).toEqual([]);
    await expect(runtime.run(true)).rejects.toThrow("participate");
    await runtime.update({ ...defaultWorkerSettings, community: true });
    await runtime.run(true);
    await runtime.tick();
    expect(requests.at(0)?.data).toMatchObject({
      enabled: true,
      personal_enabled: false,
      community_enabled: true,
      slots: [1, 2],
    });
    await runtime.dispose();
  });

  it("claims no tasks until the internal browser is installed explicitly", async () => {
    let installed = false;
    const h = harness({ browserReady: async () => installed });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.runtime.snapshot()).toMatchObject({ browserReady: false, status: "blocked" });
    expect(h.requests.some(({ path }) => path === "exchange")).toBe(false);
    installed = true;
    await h.runtime.refreshBrowser();
    await h.runtime.tick();
    expect(h.runtime.snapshot()).toMatchObject({ browserReady: true, status: "waiting" });
    expect(h.requests.some(({ path }) => path === "exchange")).toBe(true);
    await h.runtime.dispose();
  });

  it("agrees with device slot totals and leaves the prior day stale until the server confirms the new one", async () => {
    let earnedToday = 0.001;
    const h = harness({
      earnings: () => ({
        earned_today: 1.01,
        earned_all_time: 2,
        available: 2,
        pending: 0.125,
        held: 0.075,
        slots: [
          { device_id: deviceId, slot: 1, earned_today: earnedToday, earned_all_time: 0.01 },
          { device_id: deviceId, slot: 2, earned_today: earnedToday * 2, earned_all_time: 0.02 },
          { device_id: id(90), slot: 1, earned_today: 0.1, earned_all_time: 0.95 },
        ],
      }),
    });
    const { runtime } = h;
    await startPersonal(runtime);
    await runtime.tick();
    expect(runtime.snapshot()).toMatchObject({
      earningsStatus: "fresh",
      earnings: {
        day: "2026-12-17",
        earnedToday: 0.003,
        earnedAllTime: 0.03,
        pending: 0.125,
        held: 0.075,
      },
    });
    h.advance(24 * 60 * 60 * 1000);
    await runtime.sampleHost();
    expect(runtime.snapshot()).toMatchObject({
      earningsStatus: "stale",
      earnings: { day: "2026-12-17", earnedToday: 0.003 },
    });
    earnedToday = 0;
    await runtime.tick();
    expect(runtime.snapshot()).toMatchObject({
      earningsStatus: "fresh",
      earnings: { day: "2026-12-18", earnedToday: 0, earnedAllTime: 0.03 },
    });
    await runtime.dispose();
  });

  it("releases an unsupported version without blocking a valid sibling", async () => {
    const execute = vi.fn<WorkerBrowser["execute"]>(async () => ({ links: [] }));
    const h = harness({
      execute,
      exchange: async () => ({
        ...exchangeResponse(),
        assignments: [{ ...assignment(1), version: 2 }, assignment(2)],
      }),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(execute).toHaveBeenCalledTimes(1);
    expect(execute.mock.calls[0]?.[0].assignment_id).toBe(id(2));
    h.setExchange(async () => exchangeResponse());
    h.advance(31_000);
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      releases: [id(1)],
    });
    await h.runtime.dispose();
  });

  it("drains current execution on a capacity cut and drops an outstanding view when paused", async () => {
    const render = Promise.withResolvers<{ links: string[] }>();
    const capture = Promise.withResolvers<string>();
    const launch = vi.fn<WorkerBrowser["execute"]>(async (_assignment, signal, report) => {
      report("extracting", { capture: () => capture.promise });
      return new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        void render.promise.then(resolve, reject);
      });
    });
    const h = harness({
      execute: launch,
      exchange: async () => exchangeResponse(assignment(1), assignment(2), assignment(3)),
    });
    const { runtime } = h;
    await startPersonal(runtime);
    await runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 4 },
      },
    });
    await runtime.tick();
    expect(
      runtime
        .snapshot()
        .workers.filter(({ assignmentId }) => assignmentId)
        .map(({ slot }) => slot),
    ).toEqual([1, 2, 3]);
    const oldFrame = runtime.frame(1, id(1));
    await runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 1 },
      },
    });
    h.setExchange(async () => exchangeResponse());
    await runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      slots: [],
    });
    expect(launch).toHaveBeenCalledTimes(3);
    await runtime.run(false);
    capture.resolve("data:image/jpeg;base64,abc");
    expect(await oldFrame).toEqual({ assignmentId: id(1), dataUrl: null });
    expect(runtime.snapshot().workers[0]?.assignmentId).toBeNull();
    expect(runtime.snapshot().history).toHaveLength(3);
    await runtime.dispose();
  });

  it("keeps a transfer and uses one allowance when switching from Ethernet to Wi-Fi", async () => {
    const started = Promise.withResolvers<AbortSignal>();
    const finish = Promise.withResolvers<void>();
    const h = harness({
      exchange: async (_path, _params, _token, signal, budget) => {
        await budget.charge(1111, "upload");
        started.resolve(signal);
        await finish.promise;
        signal.throwIfAborted();
        await budget.charge(2222, "download");
        return exchangeResponse();
      },
    });
    const { runtime } = h;
    await startPersonal(runtime);
    const tick = runtime.tick();
    const signal = await started.promise;
    expect(runtime.snapshot()).toMatchObject({ profile: "wifi", bytesToday: 1111 });
    h.setProfile("wifi");
    await runtime.sampleHost();
    const aborted = signal.aborted;
    finish.resolve();
    await tick;
    expect(aborted).toBe(false);
    expect(runtime.snapshot()).toMatchObject({
      profile: "wifi",
      bytesToday: 3333,
      status: "waiting",
    });
    expect(h.state().bytes).toEqual({ "2026-12-17:wifi": 3333 });
    await runtime.dispose();
  });

  it("migrates manual Ethernet, keeps the stricter limits, and combines each day's usage once", async () => {
    const initial = initialWorkerState(deviceId);
    const partition = `owner:${workspaceId}`;
    const earnings = {
      earnedToday: 2,
      earnedAllTime: 5,
      available: 2,
      pending: 1,
      held: 0,
      day: "2026-12-17",
      slots: [{ slot: 1, earnedToday: 2, earnedAllTime: 5 }],
      history: [],
    };
    const legacy = {
      ...initial,
      owner: "owner",
      running: true,
      settings: {
        ...initial.settings,
        personal: true,
        community: true,
        profile: "ethernet",
        profiles: {
          mobile: initial.settings.profiles.mobile,
          wifi: { enabled: false, downloadMbps: 3, uploadMbps: 2, dailyMb: null, workers: 3 },
          ethernet: {
            enabled: true,
            downloadMbps: null,
            uploadMbps: 5,
            dailyMb: 0.003,
            workers: 2,
          },
        },
      },
      bytes: {
        "2026-12-17:wifi": 1000,
        "2026-12-17:ethernet": 3000,
        "2026-12-17:mobile": 500,
        "2026-12-16:ethernet": 2000,
      },
      earnings: { [partition]: earnings },
    };
    const { state, migrated } = decodeWorkerState(legacy);
    expect(migrated).toBe(true);
    expect(state.settings).toMatchObject({
      personal: true,
      community: true,
      profile: "wifi",
      profiles: {
        mobile: initial.settings.profiles.mobile,
        wifi: { enabled: false, downloadMbps: 3, uploadMbps: 2, dailyMb: 0.003, workers: 2 },
      },
    });
    expect(state.settings.profiles).not.toHaveProperty("ethernet");
    expect(state.bytes).toEqual({
      "2026-12-17:wifi": 4000,
      "2026-12-17:mobile": 500,
      "2026-12-16:wifi": 2000,
    });
    const restarted = decodeWorkerState(JSON.parse(JSON.stringify(state)));
    expect(restarted).toEqual({ state, migrated: false });
    const h = harness({ state: restarted.state });
    h.setProfile("wifi");
    await h.runtime.sampleHost();
    await h.runtime.tick();
    expect(h.runtime.snapshot()).toMatchObject({
      running: true,
      status: "blocked",
      bytesToday: 4000,
      remainingBytes: 0,
      earnings,
    });
    expect(h.requests).toEqual([]);
    await h.runtime.dispose();
  });

  it("persists received traffic under the old connection profile and retains its cap across restart", async () => {
    const downloading = Promise.withResolvers<void>();
    const stop = Promise.withResolvers<void>();
    const read = Promise.withResolvers<void>();
    const h = harness({
      exchange: async (_path, _params, _token, signal, budget) => {
        signal.addEventListener("abort", () => stop.resolve(), { once: true });
        downloading.resolve();
        await stop.promise;
        await budget.charge(1111, "download").catch(() => undefined);
        read.resolve();
        signal.throwIfAborted();
        return exchangeResponse();
      },
    });
    const { runtime } = h;
    await startPersonal(runtime);
    await runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, dailyMb: 0.0011 },
      },
    });
    const tick = runtime.tick();
    await downloading.promise;
    h.setProfile("mobile");
    await runtime.sampleHost();
    await read.promise;
    await tick;
    expect(runtime.snapshot()).toMatchObject({
      profile: "mobile",
      bytesToday: 0,
      status: "blocked",
    });
    expect(h.state().bytes).toEqual({ "2026-12-17:wifi": 1111 });
    const restarted = harness({ state: h.state() });
    await restarted.runtime.sampleHost();
    await restarted.runtime.tick();
    expect(restarted.runtime.snapshot()).toMatchObject({
      profile: "wifi",
      bytesToday: 1111,
      remainingBytes: 0,
      status: "blocked",
    });
    expect(restarted.requests).toEqual([]);
    restarted.advance(24 * 60 * 60 * 1000);
    await restarted.runtime.sampleHost();
    await restarted.runtime.tick();
    expect(restarted.runtime.snapshot()).toMatchObject({ bytesToday: 0, status: "waiting" });
    await runtime.dispose();
    await restarted.runtime.dispose();
  });

  it("retries the same persisted submission after losing the response and clears it on acknowledgement", async () => {
    const h = harness({ exchange: async () => exchangeResponse(assignment(1)) });
    await startPersonal(h.runtime);
    const submitted = h.waitFor((snapshot) =>
      snapshot.workers.some(({ step }) => step === "submitting"),
    );
    await h.runtime.tick();
    await submitted;
    h.setExchange(async () => {
      throw new Error("Dropped after Cloud commit.");
    });
    h.advance(31_000);
    await h.runtime.tick();
    const attempted = h.requests.filter(({ path }) => path === "exchange").at(-1)?.data;
    expect(attempted).toMatchObject({
      submissions: [{ assignment_id: id(1), result: { links: ["https://example.com/next"] } }],
    });
    await h.runtime.dispose();

    const restarted = harness({
      state: h.state(),
      exchange: async () => ({
        ...exchangeResponse(),
        acknowledgements: [{ assignment_id: id(1), status: "accepted" }],
      }),
    });
    await restarted.runtime.sampleHost();
    await restarted.runtime.tick();
    expect(restarted.requests.filter(({ path }) => path === "exchange")[0]?.data).toMatchObject({
      submissions: [{ assignment_id: id(1), result: { links: ["https://example.com/next"] } }],
    });
    expect(restarted.state().pending).toEqual([]);
    expect(restarted.runtime.snapshot().history).toMatchObject([
      { assignmentId: id(1), status: "completed" },
    ]);
    restarted.setOwner("second-owner");
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot()).toMatchObject({
      history: [],
      earnings: null,
      running: false,
      settings: { personal: false },
    });
    await restarted.runtime.dispose();
  });
});

describe("worker snapshot browser input", () => {
  it("accepts escaped text and rejects script, links with event handlers, and external subresources", () => {
    expect(() => validateWorkerHtml(html)).not.toThrow();
    expect(() =>
      validateWorkerHtml(html.replace("<p>", '<img src="http://127.0.0.1/"><p>')),
    ).toThrow();
    expect(() => validateWorkerHtml(html.replace("<p>", '<p onclick="alert(1)">'))).toThrow();
    expect(() =>
      validateWorkerHtml(html.replace("&lt;script&gt;", "<script>alert(1)</script>")),
    ).toThrow();
  });
});
