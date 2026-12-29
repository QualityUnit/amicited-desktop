import { defaultWorkerSettings, type WorkerSnapshot } from "@amicited/cloud-client/workers";
import { describe, expect, it, vi } from "vite-plus/test";

import { validateWorkerHtml, type WorkerBrowser } from "./WorkerBrowser.ts";
import type { WorkerHostSnapshot } from "./WorkerHost.ts";
import { workerMetaEnvironmentId, type WorkerAssignment } from "./WorkerProtocol.ts";
import {
  decodeWorkerState,
  initialWorkerState,
  WorkerRuntime,
  type WorkerState,
} from "./WorkerRuntime.ts";
import { WorkerNetworkError, workerTransport } from "./WorkerTransport.ts";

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
    readonly serverOrigin?: string;
  } = {},
) {
  let now = start;
  let state = options.state ?? initialWorkerState(deviceId);
  let writes = 0;
  let profile: WorkerHostSnapshot["profile"] = "ethernet";
  let owner = "owner";
  let workspace = workspaceId;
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
    ...(options.serverOrigin ? { serverOrigin: options.serverOrigin } : {}),
    state,
    write: (next) => {
      writes++;
      state = next;
      return Promise.resolve();
    },
    publish: (snapshot) => observer?.(snapshot),
    host: async () => host(),
    workspace: async () => ({ id: workspace, owner }),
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
    writes: () => writes,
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
    setWorkspace: (next: string) => {
      workspace = next;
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
  it("preselects all tasks on first setup and preserves the confirmed choices", async () => {
    const h = harness({ state: initialWorkerState(deviceId, true) });
    await h.runtime.sampleHost();
    await h.runtime.refreshAccount();
    const settings = h.runtime.snapshot().settings;
    expect(h.runtime.snapshot().remainingBytes).toBeNull();
    expect(settings.profiles.wifi.dailyMb).toBeNull();
    expect(settings.profiles.mobile.dailyMb).toBe(100);
    expect(settings).toMatchObject({
      personal: true,
      community: false,
      needsConsent: true,
      showWorkerBrowser: false,
      categories: [
        ...defaultWorkerSettings.categories,
        "ads.discover",
        "website.discover_external_links",
      ],
    });
    await expect(h.runtime.run(true)).rejects.toThrow("Choose how");
    await h.runtime.tick();
    expect(h.requests).toHaveLength(0);
    await h.runtime.update({ ...settings, needsConsent: false, community: false });
    await h.runtime.run(true);
    await h.runtime.tick();
    expect(h.requests.find(({ path }) => path === "exchange")?.data).toMatchObject({
      community_enabled: false,
      personal_enabled: true,
    });
    expect(decodeWorkerState(h.state()).state.settings.community).toBe(false);
    await h.runtime.dispose();
  });

  it.each([false, true])(
    "sustains two busy slots in one exchange per batch with community=%s",
    async (community) => {
      const h = harness();
      await startPersonal(h.runtime);
      await h.runtime.update({ ...defaultWorkerSettings, personal: true, community });
      for (let batch = 0; batch <= 30; batch++) {
        const tasks =
          batch === 30
            ? []
            : [1, 2].map((slot) => ({
                ...assignment(slot, batch * 2 + slot),
                estimated_reward_credits: community ? 0.001 : 0,
              }));
        const previous = batch === 0 ? [] : [id(batch * 2 - 1), id(batch * 2)];
        h.setExchange(async () => ({
          ...exchangeResponse(...tasks),
          acknowledgements: previous.map((assignment_id) => ({
            assignment_id,
            status: "accepted",
          })),
        }));
        await h.runtime.tick();
        const request = h.requests.filter(({ path }) => path === "exchange").at(-1)?.data;
        expect(request).toMatchObject({
          slots: [1, 2],
          submissions: previous.map((assignment_id) => ({ assignment_id })),
        });
        if (tasks.length) {
          await h.waitFor((current) =>
            current.workers.every((worker) => worker.step === "submitting"),
          );
          h.advance(2000);
        }
      }
      await h.runtime.tick();
      expect(h.runtime.snapshot().history).toHaveLength(60);
      expect(h.requests.filter(({ path }) => path === "exchange")).toHaveLength(31);
      expect(h.requests.filter(({ path }) => path === "earnings")).toHaveLength(community ? 3 : 1);
      h.advance(239_999);
      await h.runtime.tick();
      if (!community) expect(h.requests.filter(({ path }) => path === "earnings")).toHaveLength(1);
      h.advance(1);
      await h.runtime.tick();
      if (!community) expect(h.requests.filter(({ path }) => path === "earnings")).toHaveLength(2);
      await h.runtime.dispose();
    },
  );

  it("keeps one exchange in flight and runs a task only once across slots and leases", async () => {
    const started = Promise.withResolvers<void>();
    const resume = Promise.withResolvers<void>();
    const execute = vi.fn(async () => ({ links: [] }));
    const first = assignment(1);
    const duplicate = { ...assignment(2), task_id: first.task_id };
    const h = harness({
      execute,
      exchange: async () => {
        started.resolve();
        await resume.promise;
        return exchangeResponse(first, duplicate);
      },
    });
    await startPersonal(h.runtime);
    const tick = h.runtime.tick();
    await started.promise;
    h.advance(30_000);
    await Promise.all(Array.from({ length: 10 }, () => h.runtime.tick()));
    expect(h.requests.filter(({ path }) => path === "exchange")).toHaveLength(1);
    resume.resolve();
    await tick;
    await h.waitFor((current) => current.workers[0]?.step === "submitting");
    h.setExchange(async () => exchangeResponse({ ...duplicate, assignment_id: id(3) }));
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange")[1]?.data).toMatchObject({
      releases: [duplicate.assignment_id],
    });
    expect(execute).toHaveBeenCalledTimes(1);
    await h.runtime.dispose();
  });

  it("backs off empty exchanges and resets the delay when switching workspaces", async () => {
    const empty = async () => ({ ...exchangeResponse(), retry_after_seconds: 5 });
    const h = harness({ exchange: empty });
    await startPersonal(h.runtime);
    await h.runtime.update({ ...defaultWorkerSettings, personal: true, community: true });
    const polls = () => h.requests.filter(({ path }) => path === "exchange").length;
    await h.runtime.tick();
    for (const seconds of [5, 10, 20, 40, 60, 60]) {
      const before = polls();
      h.advance(seconds * 1000 - 1);
      await h.runtime.tick();
      expect(polls()).toBe(before);
      h.advance(1);
      await h.runtime.tick();
      expect(polls()).toBe(before + 1);
    }
    expect(h.requests.filter(({ path }) => path === "earnings")).toHaveLength(1);
    h.setWorkspace(id(45));
    await h.runtime.tick();
    expect(polls()).toBe(8);
    h.advance(5000);
    await h.runtime.tick();
    expect(polls()).toBe(9);
    await h.runtime.dispose();
  });

  it("submits work immediately after an idle period and returns to the server polling interval", async () => {
    const h = harness({
      exchange: async () => ({ ...exchangeResponse(), retry_after_seconds: 5 }),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    h.advance(5000);
    await h.runtime.tick();
    h.advance(10000);
    h.setExchange(async () => exchangeResponse(assignment(1)));
    await h.runtime.tick();
    await h.waitFor((current) => current.workers[0]?.step === "submitting");
    h.setExchange(async () => ({
      ...exchangeResponse(),
      retry_after_seconds: 5,
      acknowledgements: [{ assignment_id: id(1), status: "accepted" }],
    }));
    await h.runtime.tick();
    const polls = () => h.requests.filter(({ path }) => path === "exchange");
    expect(polls()).toHaveLength(4);
    expect(h.state().pending).toHaveLength(0);
    h.advance(5000);
    await h.runtime.tick();
    expect(polls()).toHaveLength(5);
    await h.runtime.dispose();
  });

  it("skips busy queue polls until eight leases need renewal, then submits and replaces all eight", async () => {
    const work = Promise.withResolvers<{ links: string[] }>();
    const slots = Array.from({ length: 8 }, (_, index) => index + 1);
    const expires_at = "2026-12-17T15:02:00Z";
    const h = harness({
      exchange: async () =>
        exchangeResponse(...slots.map((slot) => ({ ...assignment(slot), expires_at }))),
      execute: () => work.promise,
    });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 8 },
      },
    });
    const requests = () => h.requests.filter(({ path }) => path === "exchange");
    await h.runtime.tick();
    h.advance(59_999);
    await h.runtime.tick();
    expect(requests()).toHaveLength(1);
    h.advance(1);
    h.setExchange(async () => ({
      ...exchangeResponse(),
      renewals: slots.map((slot) => ({
        assignment_id: id(slot),
        expires_at: "2026-12-17T15:03:00Z",
      })),
    }));
    await h.runtime.tick();
    expect(requests()[1]?.data).toMatchObject({ slots: [], renewals: slots.map(id) });
    h.advance(30_000);
    await h.runtime.tick();
    expect(requests()).toHaveLength(2);
    work.resolve({ links: [] });
    await h.waitFor((current) => current.workers.every((worker) => worker.step === "submitting"));
    h.setExchange(async () => ({
      ...exchangeResponse(...slots.map((slot) => assignment(slot, slot + 8))),
      acknowledgements: slots.map((slot) => ({ assignment_id: id(slot), status: "accepted" })),
    }));
    await h.runtime.tick();
    expect(requests()[2]?.data).toMatchObject({
      slots,
      renewals: [],
      submissions: slots.map((slot) => ({ assignment_id: id(slot) })),
    });
    expect(h.runtime.snapshot().history).toHaveLength(8);
    expect(h.runtime.snapshot().workers.map((worker) => worker.assignmentId)).toEqual(
      slots.map((slot) => id(slot + 8)),
    );
    await h.runtime.dispose();
  });

  it("recovers only matching submissions and keeps another workspace intact on acknowledgements", async () => {
    const row = (slot: number) => ({
      workspace: `owner:${workspaceId}`,
      assignment: {
        assignment_id: id(slot),
        kind: "website.extract_links" as const,
        slot,
        community: false,
        expires_at: end,
      },
      submission: { assignment_id: id(slot), result: { links: [] } },
    });
    const foreign = { ...row(1), workspace: `owner:${id(50)}` };
    const stored = decodeWorkerState({
      ...initialWorkerState(deviceId),
      pending: [
        row(1),
        row(1),
        { ...row(2), submission: row(1).submission },
        { ...row(3), submission: { assignment_id: id(3), result: { content: "foreign" } } },
        {
          ...row(4),
          submission: { assignment_id: id(4), result: { links: [], content: "foreign" } },
        },
        {
          ...row(5),
          submission: {
            assignment_id: id(5),
            result: { links: [], scan_status: "complete", download_bytes: 1 },
          },
        },
        { ...row(6), submission: { assignment_id: "malformed" } },
        { ...row(7), assignment: { ...row(7).assignment, expires_at: "invalid" } },
        foreign,
      ],
    });
    expect(stored.migrated).toBe(true);
    expect(stored.state.pending).toEqual([row(1), foreign]);
    const h = harness({
      state: stored.state,
      exchange: async () => ({
        ...exchangeResponse(),
        acknowledgements: [id(23), id(1), id(1)].map((assignment_id) => ({
          assignment_id,
          status: "accepted",
        })),
      }),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.requests[0]?.data).toMatchObject({ submissions: [row(1).submission] });
    expect(h.state().pending).toEqual([foreign]);
    expect(h.runtime.snapshot().history).toHaveLength(1);
    await h.runtime.dispose();
  });

  it("rechecks binding before upload without releasing an unrelated assignment", async () => {
    const h = harness({
      state: {
        ...initialWorkerState(deviceId),
        pending: [
          {
            workspace: `owner:${workspaceId}`,
            assignment: {
              assignment_id: id(1),
              kind: "website.extract_links",
              slot: 1,
              community: false,
              expires_at: end,
            },
            submission: { assignment_id: id(2), result: { links: [] } },
          },
        ],
      },
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.requests[0]?.data).toMatchObject({ submissions: [], releases: [] });
    expect(h.state().pending).toHaveLength(0);
    await h.runtime.dispose();
  });

  it("refuses a browser result for the wrong assignment kind", async () => {
    const h = harness({
      exchange: async () => exchangeResponse(assignment(1)),
      execute: async () => ({ content: "private" }),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    await h.waitFor((snapshot) => snapshot.history.length > 0);
    h.setExchange(async () => exchangeResponse());
    await h.runtime.tick();
    expect(h.requests.at(-1)?.data).toMatchObject({ submissions: [], releases: [id(1)] });
    expect(JSON.stringify(h.requests)).not.toContain("private");
    await h.runtime.dispose();
  });

  it("keeps an unacknowledged recovered slot reserved and promptly releases its replacement", async () => {
    const execute = vi.fn(async () => ({ links: [] }));
    const h = harness({
      execute,
      state: {
        ...initialWorkerState(deviceId),
        pending: [
          {
            workspace: `owner:${workspaceId}`,
            assignment: {
              assignment_id: id(1),
              kind: "website.extract_links",
              slot: 1,
              community: false,
              expires_at: end,
            },
            submission: { assignment_id: id(1), result: { links: [] } },
          },
        ],
      },
      exchange: async () => exchangeResponse(assignment(1, 2), assignment(2, 1)),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.state().pending).toHaveLength(1);
    expect(execute).not.toHaveBeenCalled();
    h.setExchange(async () => exchangeResponse());
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      slots: [1, 2],
      releases: [id(2)],
      submissions: [{ assignment_id: id(1) }],
    });
    h.advance(29_999);
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange")).toHaveLength(2);
    h.setExchange(async () => ({
      ...exchangeResponse(assignment(1, 3), assignment(1, 4), assignment(2, 3)),
      acknowledgements: [{ assignment_id: id(1), status: "rejected" }],
    }));
    h.advance(1);
    await h.runtime.tick();
    expect(execute).toHaveBeenCalledOnce();
    expect(h.runtime.snapshot().history[0]).toMatchObject({
      assignmentId: id(1),
      status: "failed",
    });
    await h.runtime.dispose();
  });

  it("splits multibyte partner submissions, drops oversized recovered results and reserves queued slots", async () => {
    const pending = [1, 2, 3, 4].map((slot) => ({
      workspace: `owner:${workspaceId}`,
      assignment: {
        assignment_id: id(slot),
        kind: "website.discover_external_links" as const,
        slot,
        community: false,
        expires_at: end,
      },
      submission: {
        assignment_id: id(slot),
        result: {
          scan_status: "complete" as const,
          download_bytes: 123,
          links: Array.from({ length: slot === 1 ? 600 : 500 }, (_, i) => ({
            url: `https://example.org/${i}/${"文".repeat(1900)}`,
            count: 1,
            rel: "",
            placement: "body" as const,
          })),
        },
      },
    }));
    const h = harness({ state: { ...initialWorkerState(deviceId), pending } });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      categories: ["website.discover_external_links"],
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 4 },
      },
    });
    const requests = () => h.requests.filter(({ path }) => path === "exchange");
    await h.runtime.tick();
    await h.runtime.tick();
    expect(requests()).toHaveLength(1);
    expect(requests()[0]?.data).toMatchObject({
      slots: [1, 2, 3],
      submissions: [{ assignment_id: id(2) }, { assignment_id: id(3) }],
      releases: [id(1)],
    });
    expect(Buffer.byteLength(JSON.stringify(requests()[0]?.data))).toBeLessThan(8 * 1024 * 1024);
    expect(h.state().pending).toHaveLength(3);
    expect(h.runtime.snapshot().history[0]).toMatchObject({
      assignmentId: id(1),
      status: "failed",
    });
    h.advance(30_000);
    h.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: [2, 3, 4].map((slot) => ({ assignment_id: id(slot), status: "accepted" })),
    }));
    await h.runtime.tick();
    expect(h.state().pending).toHaveLength(1);
    await h.runtime.tick();
    expect(requests()[2]?.data).toMatchObject({ submissions: [{ assignment_id: id(4) }] });
    expect(h.state().pending).toHaveLength(0);
    await h.runtime.dispose();
  });

  it.each([413, 422])(
    "isolates HTTP %i submissions without losing subsequent results",
    async (status) => {
      const h = harness({ exchange: async () => exchangeResponse(assignment(1), assignment(2)) });
      await startPersonal(h.runtime);
      await h.runtime.tick();
      await h.waitFor((snapshot) =>
        snapshot.workers.every((worker) => worker.step === "submitting"),
      );
      h.setExchange(async () => {
        throw new WorkerNetworkError({ status, retryAfterSeconds: 0 });
      });
      await h.runtime.tick();
      expect(h.state().pending).toHaveLength(2);
      h.advance(2000);
      await h.runtime.tick();
      expect(h.state().pending).toHaveLength(1);
      h.advance(4000);
      h.setExchange(async () => ({
        ...exchangeResponse(),
        acknowledgements: [{ assignment_id: id(2), status: "accepted" }],
      }));
      await h.runtime.tick();
      expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
        releases: [id(1)],
        submissions: [{ assignment_id: id(2) }],
      });
      expect(h.state().pending).toHaveLength(0);
      await h.runtime.dispose();
    },
  );

  it("pauses on a security hold, retains the outbox and requires a manual restart for that owner", async () => {
    const execute = vi.fn<WorkerBrowser["execute"]>(async (job, signal) => {
      if (job.slot === 1) return { links: ["https://example.org"] };
      return new Promise((_resolve, reject) =>
        signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
      );
    });
    const h = harness({
      execute,
      exchange: async () => exchangeResponse(assignment(1), assignment(2)),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    await h.waitFor((s) => s.workers[0]?.step === "submitting");
    const locked = async () => {
      throw Object.assign(new WorkerNetworkError({ status: 423, retryAfterSeconds: 1 }), {
        body: "unsafe response",
      });
    };
    h.setExchange(locked);
    await h.runtime.tick();
    const paused = h.runtime.snapshot();
    expect(paused).toMatchObject({
      running: false,
      status: "paused",
      reason: expect.stringMatching(/security review/i),
    });
    expect(paused.retryAt).toBeUndefined();
    expect(JSON.stringify(paused)).not.toContain("unsafe response");
    expect(execute.mock.calls[1]?.[1].aborted).toBe(true);
    expect(h.state().pending).toHaveLength(1);
    const count = h.requests.length;
    await h.runtime.update({ ...paused.settings, community: true });
    h.setWorkspace(id(51));
    h.advance(3600000);
    await h.runtime.sampleHost();
    await h.runtime.tick();
    expect(h.requests).toHaveLength(count);
    expect(h.runtime.snapshot().reason).toBe(paused.reason);
    await h.runtime.dispose();

    const restart = harness({ state: decodeWorkerState(h.state()).state, exchange: locked });
    await restart.runtime.sampleHost();
    await restart.runtime.tick();
    expect(restart.runtime.snapshot().reason).toBe(paused.reason);
    expect(restart.requests).toEqual([]);
    await restart.runtime.run(true);
    await restart.runtime.tick();
    expect(restart.runtime.snapshot().running).toBe(false);
    expect(restart.requests).toHaveLength(1);
    restart.setOwner("second");
    await restart.runtime.refreshAccount();
    expect(restart.runtime.snapshot().reason).not.toBe(paused.reason);
    restart.setExchange(async () => exchangeResponse());
    await startPersonal(restart.runtime);
    await restart.runtime.tick();
    expect(restart.requests[1]?.data).toMatchObject({ submissions: [] });
    restart.setOwner("owner");
    await restart.runtime.refreshAccount();
    await restart.runtime.update(paused.settings);
    expect(restart.runtime.snapshot().reason).toBe(paused.reason);
    restart.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: [{ assignment_id: id(1), status: "accepted" }],
    }));
    await restart.runtime.run(true);
    await restart.runtime.tick();
    expect(restart.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      submissions: [{ assignment_id: id(1) }],
    });
    expect(restart.state().pending).toHaveLength(0);
    expect(restart.runtime.snapshot()).toMatchObject({ running: true, reason: null });
    await restart.runtime.dispose();
  });

  it("respects device cooldowns for earnings and exchanges across settings changes", async () => {
    const h = harness({
      exchange: async () => {
        throw new WorkerNetworkError({ status: 429, retryAfterSeconds: 900 });
      },
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    await h.runtime.update({ ...defaultWorkerSettings, personal: true, community: true });
    h.advance(899999);
    await h.runtime.tick();
    expect(h.requests).toHaveLength(1);
    h.advance(1);
    h.setExchange(async () => exchangeResponse());
    await h.runtime.tick();
    expect(h.requests.map(({ path }) => path)).toEqual(["exchange", "exchange", "earnings"]);
    await h.runtime.dispose();
  });

  it("rejects oversized recovered ads without sending their content", async () => {
    const url = `https://example.org/${"文".repeat(1900)}`;
    const h = harness({
      state: {
        ...initialWorkerState(deviceId),
        pending: [
          {
            workspace: `owner:${workspaceId}`,
            assignment: {
              assignment_id: id(1),
              kind: "ads.discover",
              slot: 1,
              community: false,
              expires_at: end,
            },
            submission: {
              assignment_id: id(1),
              result: {
                unavailable: false,
                ads: Array.from({ length: 100 }, (_, i) => ({
                  platform: "meta" as const,
                  ad_id: id(i + 1),
                  advertiser: "Example",
                  title: "Example",
                  format: "video",
                  provenance: "live" as const,
                  source_url: url,
                  link_url: url,
                  image_url: url,
                  video_url: url,
                })),
              },
            },
          },
        ],
      },
    });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      categories: ["ads.discover"],
    });
    await h.runtime.tick();
    expect(h.requests[0]?.data).toMatchObject({ submissions: [], releases: [id(1)] });
    expect(h.state().pending).toHaveLength(0);
    await h.runtime.dispose();
  });

  it("never persists an oversized snapshot returned by a browser", async () => {
    const h = harness({
      exchange: async () => exchangeResponse(assignment(1)),
      execute: async () => ({ links: ["文".repeat(180000)] }),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    await h.waitFor((snapshot) => snapshot.history.length > 0);
    expect(h.state().pending).toHaveLength(0);
    expect(h.runtime.snapshot().history[0]).toMatchObject({ status: "failed" });
    h.setExchange(async () => exchangeResponse());
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      releases: [id(1)],
      submissions: [],
    });
    await h.runtime.dispose();
  });

  it("drains recovered batches within the upload cap without spinning on missing acknowledgements", async () => {
    const pending = Array.from({ length: 9 }, (_, index) => ({
      workspace: `owner:${workspaceId}`,
      assignment: {
        assignment_id: id(index + 1),
        kind: "website.extract_links" as const,
        slot: index + 1,
        community: false,
        expires_at: end,
      },
      submission: { assignment_id: id(index + 1), result: { links: [] } },
    }));
    const h = harness({ state: { ...initialWorkerState(deviceId), pending } });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, dailyMb: 0.006 },
      },
    });
    const requests = () => h.requests.filter(({ path }) => path === "exchange");
    await h.runtime.tick();
    await h.runtime.tick();
    expect(requests()).toHaveLength(1);
    expect(requests()[0]?.data).toMatchObject({
      slots: [],
      submissions: pending.slice(0, 8).map((entry) => entry.submission),
    });
    h.advance(30_000);
    h.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: pending
        .slice(0, 8)
        .map(({ assignment }) => ({ assignment_id: assignment.assignment_id, status: "accepted" })),
    }));
    await h.runtime.tick();
    await h.runtime.tick();
    expect(requests()[2]?.data).toMatchObject({ slots: [], submissions: [pending[8]!.submission] });
    await h.runtime.dispose();
  });

  it("refreshes pending personal earnings until settled and refreshes on review and workspace switch", async () => {
    let pending = 0.001;
    const h = harness({
      earnings: () => ({ pending, earned_today: 0, earned_all_time: 0, slots: [] }),
    });
    await startPersonal(h.runtime);
    const count = () => h.requests.filter(({ path }) => path === "earnings").length;
    await h.runtime.tick();
    pending = 0;
    h.advance(30_000);
    await h.runtime.tick();
    expect(count()).toBe(2);
    h.advance(30_000);
    await h.runtime.tick();
    expect(count()).toBe(2);
    await h.runtime.review(id(44));
    expect(count()).toBe(3);
    h.setWorkspace(id(45));
    await h.runtime.tick();
    expect(count()).toBe(4);
    await h.runtime.dispose();
  });

  it("reports HTTP queue failures and keeps the last failure scoped after recovery", async () => {
    const h = harness({
      exchange: async () => {
        throw new WorkerNetworkError({ status: 500, retryAfterSeconds: 3 });
      },
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    const lastFailure = {
      category: "queue",
      httpStatus: 500,
      failedAt: "2026-12-17T15:00:00.000Z",
    };
    expect(h.runtime.snapshot()).toMatchObject({
      status: "failed",
      lastFailure,
      retryAt: "2026-12-17T15:00:03.000Z",
    });
    expect(h.state()).toMatchObject({ diagnostics: expect.any(Object) });
    h.setExchange(async () => exchangeResponse());
    h.advance(2_999);
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange")).toHaveLength(1);
    h.advance(1);
    await h.runtime.tick();
    expect(h.runtime.snapshot()).toMatchObject({ status: "waiting", lastFailure });
    expect(h.runtime.snapshot().retryAt).toBeUndefined();

    h.setWorkspace(id(900));
    await h.runtime.refreshAccount();
    expect(h.runtime.snapshot().lastFailure).toBeUndefined();
    h.setWorkspace(workspaceId);
    await h.runtime.refreshAccount();
    expect(h.runtime.snapshot().lastFailure).toEqual(lastFailure);
    h.setOwner("other-owner");
    await h.runtime.refreshAccount();
    expect(h.runtime.snapshot().lastFailure).toBeUndefined();
    await h.runtime.dispose();
  });

  it("records an individual task failure without exposing the underlying error", async () => {
    const h = harness({
      execute: async () => {
        throw new Error("private task details");
      },
      exchange: async () => exchangeResponse(assignment(1)),
    });
    await startPersonal(h.runtime);
    const failed = h.waitFor((current) => current.status === "failed");
    await h.runtime.tick();
    expect(await failed).toMatchObject({
      lastFailure: { category: "task", slot: 1, taskKind: "website.extract_links" },
    });
    expect(JSON.stringify(h.runtime.snapshot())).not.toContain("private task details");
    expect(h.runtime.snapshot().retryAt).toBeUndefined();
    await h.runtime.dispose();
  });

  it("keeps execution time and completion timestamp through a retried submission", async () => {
    const browser = Promise.withResolvers<{ links: string[] }>();
    const h = harness({
      state: {
        ...initialWorkerState(deviceId),
        history: {
          [`owner:${workspaceId}`]: Array.from({ length: 100 }, (_, i) => ({
            assignmentId: id(i + 2),
            slot: 1,
            kind: "website.extract_links" as const,
            status: "completed" as const,
            finishedAt: "2026-12-17T14:00:00Z",
          })),
        },
      },
      execute: () => browser.promise,
      exchange: async () => exchangeResponse(assignment(1)),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    h.advance(230);
    const submitting = h.waitFor((current) =>
      current.workers.some(({ step }) => step === "submitting"),
    );
    browser.resolve({ links: [] });
    await submitting;
    h.advance(4_000);
    h.setExchange(async () => {
      throw new WorkerNetworkError({ status: 500, retryAfterSeconds: 0 });
    });
    await h.runtime.tick();
    h.advance(8_000);
    h.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: [{ assignment_id: id(1), status: "accepted" }],
    }));
    await h.runtime.tick();

    expect(h.runtime.snapshot().history).toHaveLength(100);
    expect(h.runtime.snapshot().daily).toMatchObject([
      { completed: 101, measured: 1, durationMs: 230 },
    ]);
    expect(h.runtime.snapshot().hourly).toMatchObject([
      { day: "2026-12-17T14:00:00.000Z", completed: 100, measured: 0 },
      { day: "2026-12-17T15:00:00.000Z", completed: 1, measured: 1, durationMs: 230 },
    ]);
    const restarted = harness({ state: decodeWorkerState(h.state()).state });
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot().hourly).toEqual(h.runtime.snapshot().hourly);
    expect(restarted.runtime.snapshot().daily).toEqual(h.runtime.snapshot().daily);
    restarted.setWorkspace(id(99));
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot().daily).toEqual([]);
    expect(restarted.runtime.snapshot().hourly).toEqual([]);
    restarted.setWorkspace(workspaceId);
    restarted.advance(30 * 86_400_000);
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot().daily).toEqual([]);
    expect(restarted.runtime.snapshot().hourly).toEqual([]);
    await restarted.runtime.dispose();
    expect(h.runtime.snapshot().history.slice(0, 1)).toMatchObject([
      {
        status: "completed",
        durationMs: 230,
        finishedAt: "2026-12-17T15:00:00.230Z",
        community: false,
      },
    ]);
    await h.runtime.dispose();
  });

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

  it("requires personal ad discovery consent and limits parallel direct traffic", async () => {
    const started: AbortSignal[] = [];
    const execution = vi.fn<WorkerBrowser["execute"]>(
      async (_assignment, signal, _report, budget) => {
        expect(budget.speed("download")).toBe(2.5);
        await budget.charge(500, "download");
        started.push(signal);
        return new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        });
      },
    );
    const discovery = (slot: number): WorkerAssignment => ({
      ...assignment(slot),
      kind: "ads.discover",
      input: {
        url: "https://adrepository.apple.com/",
        html: "",
        viewer_allowed: true,
        discovery: { query: "Airbnb", platform: "apple" },
      },
    });
    const h = harness({
      execute: execution,
      exchange: async () => exchangeResponse(discovery(1)),
    });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(execution).not.toHaveBeenCalled();
    expect(h.requests[0]?.data).toMatchObject({
      capabilities: defaultWorkerSettings.categories.map((kind) => ({ kind, version: 1 })),
    });

    const settings = {
      ...defaultWorkerSettings,
      personal: true,
      community: true,
      categories: [...defaultWorkerSettings.categories, "ads.discover" as const],
    };
    await h.runtime.update(settings);
    h.setExchange(async () => exchangeResponse({ ...discovery(2), estimated_reward_credits: 1 }));
    await h.runtime.tick();
    expect(execution).not.toHaveBeenCalled();

    await h.runtime.update(settings);
    h.setExchange(async () =>
      exchangeResponse(
        { ...discovery(1), assignment_id: id(3) },
        { ...discovery(2), assignment_id: id(4) },
      ),
    );
    await h.runtime.tick();
    expect(execution).toHaveBeenCalledTimes(2);
    expect(h.runtime.snapshot().bytesToday).toBe(1000);
    for (const workers of [3, 1]) {
      await h.runtime.update({
        ...settings,
        profiles: { ...settings.profiles, wifi: { ...settings.profiles.wifi, workers } },
      });
      expect(h.runtime.snapshot().maxWorkers).toBe(workers);
      expect(started.some((signal) => signal.aborted)).toBe(false);
    }
    await h.runtime.update({ ...settings, personal: false });
    expect(started).toHaveLength(2);
    expect(started.every((signal) => signal.aborted)).toBe(true);
    h.setExchange(async () => exchangeResponse());
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      capabilities: defaultWorkerSettings.categories.map((kind) => ({ kind, version: 1 })),
      releases: expect.arrayContaining([id(3), id(4)]),
    });
    await h.runtime.dispose();
  });

  it("scopes persistent Meta profiles to verified personal jobs, account, workspace and server", async () => {
    const active = vi.fn<WorkerBrowser["execute"]>(
      async (_assignment, signal) =>
        new Promise((_resolve, reject) => {
          signal.addEventListener("abort", () => reject(signal.reason), { once: true });
        }),
    );
    const meta = (sequence: number, patch: Partial<WorkerAssignment> = {}): WorkerAssignment => ({
      ...assignment(1, sequence),
      kind: "ads.discover",
      estimated_reward_credits: 0,
      input: {
        url: "https://www.facebook.com/ads/library/",
        html: "",
        viewer_allowed: true,
        discovery: { query: "Airbnb", platform: "meta" },
      },
      ...patch,
    });
    const h = harness({ execute: active, serverOrigin: "https://api.example.com" });
    const { runtime } = h;
    const settings = {
      ...defaultWorkerSettings,
      personal: true,
      community: true,
      categories: [...defaultWorkerSettings.categories, "ads.discover" as const],
    };
    const claim = async (item: WorkerAssignment) => {
      h.setExchange(async () => exchangeResponse(item));
      await runtime.tick();
    };
    await startPersonal(runtime);
    await runtime.update({ ...settings, showWorkerBrowser: true });
    await claim(meta(1));

    const first = active.mock.lastCall?.[4];
    const visible = workerMetaEnvironmentId("desktop", 1, first);
    expect(visible).toMatch(/^desktop:amicited-meta:1:[a-f0-9]{64}:show$/);
    expect(visible).not.toContain(workspaceId);

    await runtime.update(settings);
    expect(active.mock.lastCall?.[1].aborted).toBe(true);
    await claim(meta(2));
    expect(workerMetaEnvironmentId("desktop", 1, active.mock.lastCall?.[4])).toBe(
      visible.replace(/:show$/, ":hide"),
    );

    h.setWorkspace(id(81));
    await runtime.refreshAccount();
    expect(active.mock.lastCall?.[1].aborted).toBe(true);
    await claim(meta(3));
    const otherWorkspace = active.mock.lastCall?.[4];
    expect(otherWorkspace?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(otherWorkspace?.digest).not.toBe(first?.digest);

    h.setOwner("second-owner");
    await runtime.refreshAccount();
    expect(active.mock.lastCall?.[1].aborted).toBe(true);
    expect(runtime.snapshot().settings).toMatchObject({
      showWorkerBrowser: false,
      personal: false,
      community: false,
      needsConsent: true,
    });
    await runtime.update({ ...settings, showWorkerBrowser: true });
    await runtime.run(true);
    await claim(meta(4));
    expect(active.mock.lastCall?.[4]?.digest).not.toBe(otherWorkspace?.digest);

    await runtime.run(false);
    await runtime.run(true);
    const hidden = meta(5);
    await claim({ ...hidden, input: { ...hidden.input, viewer_allowed: false } });
    expect(workerMetaEnvironmentId("desktop", 1, active.mock.lastCall?.[4])).toBe(
      "desktop:amicited-meta:1",
    );

    await runtime.run(false);
    await runtime.run(true);
    const { estimated_reward_credits: _unconfirmed, ...unknownReward } = meta(6);
    await claim(unknownReward);
    expect(active.mock.lastCall?.[4]).toBeUndefined();

    await runtime.run(false);
    await runtime.run(true);
    const executions = active.mock.calls.length;
    await claim(meta(7, { estimated_reward_credits: 1 }));
    expect(active).toHaveBeenCalledTimes(executions);
    await runtime.dispose();

    const elsewhere = harness({ execute: active, serverOrigin: "https://other.example.com" });
    await startPersonal(elsewhere.runtime);
    await elsewhere.runtime.update(settings);
    elsewhere.setExchange(async () => exchangeResponse(meta(1)));
    await elsewhere.runtime.tick();
    expect(active.mock.lastCall?.[4]?.digest).toMatch(/^[a-f0-9]{64}$/);
    expect(active.mock.lastCall?.[4]?.digest).not.toBe(first?.digest);
    await elsewhere.runtime.dispose();
  });

  it.each([0.001, 0.005])(
    "runs authorized community partner pages at %s credits and cancels revoked work",
    async (reward) => {
      const job: WorkerAssignment = {
        ...assignment(1),
        kind: "website.discover_external_links",
        estimated_reward_credits: reward,
        input: { url: "https://example.com/public", html: "", viewer_allowed: false, scan: {} },
      };
      const settings = { ...defaultWorkerSettings, categories: [job.kind], personal: true };
      const execute = vi.fn<WorkerBrowser["execute"]>(
        async (_job, signal) =>
          new Promise((_resolve, reject) => {
            signal.addEventListener("abort", () => reject(signal.reason), { once: true });
          }),
      );
      const h = harness({ execute, exchange: async () => exchangeResponse(job) });
      await startPersonal(h.runtime);
      await h.runtime.update(settings);
      await h.runtime.tick();
      expect(execute).not.toHaveBeenCalled();
      expect(h.requests[0]?.data).not.toHaveProperty("community_partner_scans_enabled");
      await h.runtime.update({ ...settings, personal: false, community: true });
      h.setExchange(async () =>
        exchangeResponse(
          ...[
            { url: "http://example.com/" },
            { url: "https://example.com/?token=private" },
            { url: "https://secret@example.com/" },
            { scan: { etag: "cached" } },
            { scan: { last_modified: "yesterday" } },
            { viewer_allowed: true },
          ].map((patch, index) => ({
            ...job,
            assignment_id: id(10 + index),
            input: { ...job.input, ...patch },
          })),
          { ...job, assignment_id: id(22), estimated_reward_credits: 0 },
          { ...job, assignment_id: id(23) },
        ),
      );
      await h.runtime.tick();
      const request = h.requests.filter(({ path }) => path === "exchange").at(-1)?.data;
      expect(request).toMatchObject({
        community_partner_scans_enabled: true,
        personal_enabled: false,
        capabilities: [{ kind: job.kind, version: 1 }],
      });
      expect(request).not.toHaveProperty("partner_scans_enabled");
      expect(request).not.toHaveProperty("partner_peer_checks_enabled");
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].assignment_id).toBe(id(23));
      expect(h.runtime.snapshot().workers[0]).toMatchObject({
        viewerAllowed: false,
        estimatedRewardCredits: reward,
      });
      await h.runtime.update(settings);
      expect(execute.mock.calls[0]?.[1].aborted).toBe(true);
      expect(h.runtime.snapshot().history[0]).toMatchObject({
        community: true,
        status: "cancelled",
      });
      await h.runtime.dispose();
    },
  );

  it.each(["submit", "revoke"])(
    "keeps unpaid public checks bound to community consent through recovery and %s",
    async (action) => {
      const peer = (sequence: number): WorkerAssignment => ({
        ...assignment(1, sequence),
        task_id: id(sequence),
        kind: "website.discover_external_links",
        peer_check: true,
        community_peer_check: true,
        estimated_reward_credits: 0,
        input: {
          url: "https://example.com/public",
          html: "",
          viewer_allowed: false,
          scan: { etag: null, last_modified: null },
        },
      });
      const job = peer(1);
      const result = { scan_status: "complete", links: [], download_bytes: 12 } as const;
      const execute = vi.fn<WorkerBrowser["execute"]>(async () => result);
      const h = harness({ execute, exchange: async () => exchangeResponse(job) });
      const personal = {
        ...defaultWorkerSettings,
        personal: true,
        community: false,
        categories: [job.kind],
      };
      await startPersonal(h.runtime);
      await h.runtime.update(personal);
      await h.runtime.tick();
      expect(h.requests[0]?.data).not.toHaveProperty("community_peer_checks_enabled");
      expect(execute).not.toHaveBeenCalled();
      await h.runtime.update({ ...personal, community: true, personal: false });
      h.setExchange(async () =>
        exchangeResponse(
          { ...peer(2), task_id: id(90) },
          { ...peer(3), peer_check: false },
          { ...peer(4), estimated_reward_credits: 0.001 },
          { ...peer(5), community_peer_check: false },
          { ...peer(6), version: 2 },
          { ...peer(7), kind: "website.extract_content" },
          { ...peer(8), input: { ...job.input, viewer_allowed: true } },
          { ...peer(9), input: { ...job.input, html: "x" } },
        ),
      );
      await h.runtime.tick();
      expect(execute).not.toHaveBeenCalled();
      h.setExchange(async () =>
        exchangeResponse(
          ...[
            { headers: { "X-Auth": "x" } },
            { scan: { etag: "cached" } },
            { url: "https://127.0.0.1/" },
            { url: "https://example.com/a?email=private" },
            { url: "https://example.com/#private" },
            { url: "http://example.org/" },
            { url: "https://example.com/%74oken/abcd" },
          ].map((patch, index) => ({ ...peer(10 + index), input: { ...job.input, ...patch } })),
          peer(17),
        ),
      );
      await h.runtime.tick();
      await h.waitFor((s) => s.workers[0]?.step === "submitting");
      const exchanges = h.requests.filter(({ path }) => path === "exchange");
      expect(exchanges).toHaveLength(3);
      expect(exchanges[1]?.data).toMatchObject({
        community_peer_checks_enabled: true,
        releases: [id(1)],
      });
      expect(exchanges[1]?.data).not.toHaveProperty("partner_peer_checks_enabled");
      expect(execute).toHaveBeenCalledOnce();
      expect(execute.mock.calls[0]?.[0].assignment_id).toBe(id(17));
      const state = decodeWorkerState(h.state()).state;
      const pending = state.pending[0]!;
      expect(pending).toMatchObject({
        assignment: { community: true },
        scan: { communityPeerCheck: true },
      });
      expect(
        decodeWorkerState({
          ...state,
          pending: [{ ...pending, assignment: { ...pending.assignment, community: false } }],
        }).state.pending,
      ).toEqual([]);
      await h.runtime.dispose();
      const restarted = harness({
        state,
        exchange: async () => ({
          ...exchangeResponse(),
          acknowledgements: [{ assignment_id: id(17), status: "accepted" }],
        }),
      });
      await restarted.runtime.refreshAccount();
      await restarted.runtime.sampleHost();
      if (action === "revoke") await restarted.runtime.update(personal);
      await restarted.runtime.tick();
      expect(restarted.requests.find(({ path }) => path === "exchange")?.data).toMatchObject(
        action === "revoke"
          ? { submissions: [], releases: [id(17)] }
          : { submissions: [{ assignment_id: id(17), result }] },
      );
      expect(restarted.runtime.snapshot().history[0]).toMatchObject({
        community: true,
        scan: { communityPeerCheck: true },
        status: action === "revoke" ? "cancelled" : "completed",
      });
      await restarted.runtime.dispose();
    },
  );

  it("opts into peer checks only with personal scans and submits fresh public pages in the next exchange", async () => {
    const peer: WorkerAssignment = {
      ...assignment(1),
      kind: "website.discover_external_links",
      peer_check: true,
      estimated_reward_credits: 0,
      input: { url: "https://example.com/public", html: "", viewer_allowed: false, scan: {} },
    };
    const result = { scan_status: "complete", links: [], download_bytes: 12 } as const;
    const execute = vi.fn<WorkerBrowser["execute"]>(async () => result);
    const h = harness({ execute, exchange: async () => exchangeResponse(peer) });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.requests[0]?.data).not.toHaveProperty("partner_peer_checks_enabled");
    expect(execute).not.toHaveBeenCalled();
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      community: true,
      categories: [...defaultWorkerSettings.categories, peer.kind],
    });
    h.setExchange(async () =>
      exchangeResponse(
        { ...assignment(2), peer_check: true },
        { ...peer, assignment_id: id(3), estimated_reward_credits: 0.001 },
        { ...peer, assignment_id: id(4), version: 2 },
        ...[
          { scan: { etag: "cached" } },
          { scan: { last_modified: "yesterday" } },
          { url: "http://example.org/" },
          { url: "https://example.org/?token=secret" },
        ].map((patch, index) => ({
          ...peer,
          assignment_id: id(5 + index),
          input: { ...peer.input, ...patch },
        })),
        { ...peer, assignment_id: id(9) },
      ),
    );
    await h.runtime.tick();
    await h.waitFor((snapshot) => snapshot.workers[0]?.step === "submitting");
    expect(execute).toHaveBeenCalledOnce();
    expect(execute.mock.calls[0]?.[0]).toMatchObject({ peer_check: true, assignment_id: id(9) });
    h.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: [{ assignment_id: id(9), status: "accepted" }],
    }));
    await h.runtime.tick();
    const exchanges = h.requests.filter(({ path }) => path === "exchange");
    expect(exchanges).toHaveLength(3);
    expect(exchanges[1]?.data).toMatchObject({
      partner_scans_enabled: true,
      partner_peer_checks_enabled: true,
    });
    expect(exchanges[2]?.data).toMatchObject({ submissions: [{ assignment_id: id(9), result }] });
    expect(h.runtime.snapshot().history[0]).toMatchObject({
      assignmentId: id(9),
      community: false,
      status: "completed",
    });
    await h.runtime.dispose();
  });

  it("claims only explicitly opted-in personal link scans and restores empty scan submissions intact", async () => {
    const scan = (slot: number, sequence = slot): WorkerAssignment => ({
      ...assignment(slot, sequence),
      kind: "website.discover_external_links",
      estimated_reward_credits: 0,
      input: {
        url: "https://tenant.example.com/partners/private-email%40example.net?token=secret#hidden",
        html: "",
        viewer_allowed: false,
        scan: {},
      },
    });
    const result = { scan_status: "complete", links: [], download_bytes: 123 } as const;
    const resume = Promise.withResolvers<void>();
    const execute = vi.fn<WorkerBrowser["execute"]>(
      async (_assignment, _signal, report, budget) => {
        await budget.charge(50, "download");
        await budget.charge(73, "download");
        await resume.promise;
        report("extracting");
        return result;
      },
    );
    const h = harness({ execute, exchange: async () => exchangeResponse(scan(1)) });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(execute).not.toHaveBeenCalled();
    expect(h.requests[0]?.data).not.toHaveProperty("partner_scans_enabled");

    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      community: true,
      categories: [...defaultWorkerSettings.categories, "website.discover_external_links"],
    });
    h.setExchange(async () =>
      exchangeResponse(scan(1, 3), { ...scan(2, 4), estimated_reward_credits: 1 }),
    );
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      partner_scans_enabled: true,
      capabilities: expect.arrayContaining([
        { kind: "website.discover_external_links", version: 1 },
      ]),
    });
    expect(execute).toHaveBeenCalledOnce();
    const loading = await h.waitFor(
      (snapshot) => snapshot.workers[0]?.scan?.downloadedBytes === 50,
    );
    expect(loading.workers[0]).toMatchObject({
      step: "loading",
      viewerAllowed: false,
      scan: { target: { domain: "example.com", path: "/partners/…" }, downloadedBytes: 50 },
    });
    expect(loading.workers[0]?.scan).not.toHaveProperty("linkCount");
    const extracted = h.waitFor((snapshot) => snapshot.workers[0]?.step === "extracting");
    resume.resolve();
    expect((await extracted).workers[0]?.scan?.downloadedBytes).toBe(123);
    await h.waitFor((snapshot) => snapshot.workers[0]?.step === "submitting");
    await h.runtime.dispose();

    const persisted = JSON.parse(JSON.stringify(h.state()));
    const old = structuredClone(persisted);
    old.pending[0].submission.result.links.push({
      url: "https://example.org/contact?token=redacted#private",
      count: 1,
      rel: "NOFOLLOW <unsafe> sponsor:X",
      placement: "body",
    });
    old.pending[0].submission.result.links.push({
      ...old.pending[0].submission.result.links[0],
      url: `https://example.org/<unsafe>`,
    });
    old.pending[0].submission.result.links.push({
      ...old.pending[0].submission.result.links[0],
      url: "https://1.1.1.1/",
    });
    const recoveredState = decodeWorkerState(old);
    expect(recoveredState.migrated).toBe(true);
    expect(recoveredState.state.pending[0]?.submission.result).toMatchObject({
      links: [{ url: "https://example.org/contact", rel: "nofollow sponsor:x" }],
    });
    const restored = decodeWorkerState(persisted).state;
    expect(restored.pending.map(({ submission }) => submission)).toEqual([
      { assignment_id: id(3), result },
    ]);
    const recovered = harness({
      state: restored,
      exchange: async () => exchangeResponse(),
    });
    await recovered.runtime.sampleHost();
    await recovered.runtime.refreshAccount();
    expect(recovered.runtime.snapshot().workers[0]).toMatchObject({
      step: "submitting",
      scan: { downloadedBytes: 123, linkCount: 0, targetDomainCount: 0 },
    });
    await recovered.runtime.tick();
    expect(recovered.requests.find(({ path }) => path === "exchange")?.data).toMatchObject({
      submissions: [{ assignment_id: id(3), result }],
    });
    recovered.setExchange(async () => ({
      ...exchangeResponse(),
      acknowledgements: [{ assignment_id: id(3), status: "accepted" }],
    }));
    recovered.advance(30_000);
    await recovered.runtime.tick();
    expect(recovered.runtime.snapshot()).toMatchObject({
      status: "waiting",
      history: [
        { scan: { outcome: "complete", downloadedBytes: 123, linkCount: 0, targetDomainCount: 0 } },
      ],
      lastScans: [{ slot: 1, outcome: "complete", linkCount: 0 }],
    });
    expect(recovered.runtime.snapshot().workers[0]).not.toHaveProperty("scan");
    await recovered.runtime.dispose();

    const restarted = harness({ state: decodeWorkerState(recovered.state()).state });
    await restarted.runtime.sampleHost();
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot().lastScans?.[0]?.outcome).toBe("complete");
    restarted.setWorkspace(id(99));
    await restarted.runtime.refreshAccount();
    expect(restarted.runtime.snapshot().lastScans).toBeUndefined();
    expect(restarted.runtime.snapshot().workers[0]).not.toHaveProperty("scan");
    await restarted.runtime.dispose();
  });

  it("clears cancelled scan progress before reusing a slot in another workspace", async () => {
    const scan = (sequence: number, url: string): WorkerAssignment => ({
      ...assignment(1, sequence),
      kind: "website.discover_external_links",
      estimated_reward_credits: 0,
      input: { url, html: "", viewer_allowed: false, scan: {} },
    });
    const first = scan(1, "https://example.com/partners");
    const second = scan(2, "https://example.org/about");
    const resumeFirst = Promise.withResolvers<void>();
    const lateReport = Promise.withResolvers<void>();
    const finishSecond = Promise.withResolvers<void>();
    const currentStarted = Promise.withResolvers<void>();
    const h = harness({
      exchange: async () => exchangeResponse(first),
      execute: async (job, _signal, report, budget) => {
        if (job.assignment_id === first.assignment_id) {
          await budget.charge(42, "download");
          await resumeFirst.promise;
          report("extracting");
          lateReport.resolve();
        } else {
          currentStarted.resolve();
          await finishSecond.promise;
        }
        return { scan_status: "complete", links: [], download_bytes: 0 };
      },
    });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      categories: [...defaultWorkerSettings.categories, first.kind],
    });
    await h.runtime.tick();
    await h.waitFor((snapshot) => snapshot.workers[0]?.scan?.downloadedBytes === 42);
    h.setWorkspace(id(99));
    h.setExchange(async () => exchangeResponse(second));
    await h.runtime.tick();
    await currentStarted.promise;
    resumeFirst.resolve();
    await lateReport.promise;
    const current = h.runtime.snapshot();
    expect(current.history).toEqual([]);
    expect(current.workers[0]).toMatchObject({
      assignmentId: second.assignment_id,
      step: "loading",
      scan: { target: { domain: "example.org", path: "/about" } },
    });
    expect(current.workers[0]?.scan?.downloadedBytes).toBeUndefined();
    await h.runtime.run(false);
    finishSecond.resolve();
    await h.runtime.dispose();
    expect(h.state().pending).toEqual([]);
    expect(h.runtime.snapshot().history[0]?.scan?.outcome).toBe("cancelled");
    expect(h.runtime.snapshot().lastScans).toBeUndefined();
  });

  it.each([
    ["unchanged", "accepted", "unchanged", "completed"],
    ["denied", "accepted", "denied", "unavailable"],
    ["failed", "accepted", "failed", "failed"],
    ["complete", "rejected", "submission_failed", "failed"],
  ] as const)(
    "records a %s scan with a %s submission as %s and counts it as %s",
    async (scan_status, acknowledgement, outcome, bucket) => {
      const job: WorkerAssignment = {
        ...assignment(1),
        kind: "website.discover_external_links",
        estimated_reward_credits: 0,
        input: { url: "https://example.com/", html: "", viewer_allowed: false, scan: {} },
      };
      const result = { scan_status, links: [], download_bytes: 0 };
      const h = harness({
        execute: async () => result,
        exchange: async () => exchangeResponse(job),
      });
      await startPersonal(h.runtime);
      await h.runtime.update({
        ...defaultWorkerSettings,
        personal: true,
        categories: [...defaultWorkerSettings.categories, job.kind],
      });
      await h.runtime.tick();
      await h.waitFor((snapshot) => snapshot.workers[0]?.step === "submitting");
      h.setExchange(async () => ({
        ...exchangeResponse(),
        acknowledgements: [{ assignment_id: job.assignment_id, status: acknowledgement }],
      }));
      h.advance(30_000);
      await h.runtime.tick();

      const snapshot = h.runtime.snapshot();
      expect(snapshot.lastScans).toMatchObject([{ slot: 1, outcome, downloadedBytes: 0 }]);
      expect(snapshot.history[0]?.scan?.linkCount).toBe(scan_status === "complete" ? 0 : undefined);
      expect(snapshot.daily?.[0]?.[bucket]).toBe(1);
      expect(snapshot.workers[0]?.scan).toBeUndefined();
      await h.runtime.dispose();
    },
  );

  it("claims no tasks until the internal browser is installed explicitly", async () => {
    let installed = false;
    const h = harness({ browserReady: async () => installed });
    await startPersonal(h.runtime);
    await h.runtime.tick();
    expect(h.runtime.snapshot()).toMatchObject({ browserReady: false, status: "waiting" });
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
        hourly: [
          { device_id: deviceId, hour: "2026-12-17T15:00:00Z", earned: 0.003 },
          { device_id: id(90), hour: "2026-12-17T15:00:00Z", earned: 1 },
        ],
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
    expect(
      runtime.snapshot().hourly?.find((row) => row.day === "2026-12-17T15:00:00.000Z")?.earned,
    ).toBe(0.003);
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
      daily: [
        { day: "2026-12-17", earned: 0.003 },
        { day: "2026-12-18", earned: 0 },
      ],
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

  it("advertises all ad discovery versions and executes only the version supported by each provider", async () => {
    const execute = vi.fn<WorkerBrowser["execute"]>(async () => ({ ads: [], unavailable: false }));
    const discovery = (slot: number, version: number, platform: string, country?: string) => ({
      ...assignment(slot),
      kind: "ads.discover",
      version,
      input: {
        url: "",
        html: "",
        discovery: { query: "Airbnb", platform, ...(country ? { country } : {}) },
      },
    });
    const h = harness({
      execute,
      exchange: async () => ({
        ...exchangeResponse(),
        assignments: [
          discovery(1, 1, "linkedin"),
          discovery(2, 2, "apple"),
          { ...assignment(3), version: 2 },
          discovery(4, 2, "linkedin"),
          discovery(5, 1, "apple"),
          discovery(6, 3, "apple", "SK"),
          {
            ...discovery(7, 4, "meta", "FR"),
            estimated_reward_credits: 0,
            input: {
              url: "https://www.facebook.com/ads/library/",
              html: "",
              discovery: {
                query: "Airbnb",
                platform: "meta",
                country: "FR",
                page_id: "20531316728",
                exclude_ids: ["12345678"],
              },
            },
          },
          discovery(8, 3, "pinterest", "GB"),
        ],
      }),
    });
    await startPersonal(h.runtime);
    await h.runtime.update({
      ...defaultWorkerSettings,
      personal: true,
      categories: [...defaultWorkerSettings.categories, "ads.discover"],
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 8 },
      },
    });
    await h.runtime.tick();
    expect(h.requests.find(({ path }) => path === "exchange")?.data).toMatchObject({
      capabilities: [
        ...defaultWorkerSettings.categories.map((kind) => ({ kind, version: 1 })),
        { kind: "ads.discover", version: 1 },
        { kind: "ads.discover", version: 2 },
        { kind: "ads.discover", version: 3 },
        { kind: "ads.discover", version: 4 },
        { kind: "ads.discover", version: 5 },
        { kind: "ads.discover", version: 6 },
        { kind: "ads.discover", version: 7 },
        { kind: "ads.discover", version: 8 },
        { kind: "ads.discover", version: 9 },
        { kind: "ads.discover", version: 10 },
      ],
    });
    expect(execute.mock.calls.map(([job]) => job.assignment_id)).toEqual([
      id(4),
      id(5),
      id(6),
      id(7),
    ]);

    h.setExchange(async () => exchangeResponse());
    h.advance(31_000);
    await h.runtime.tick();
    expect(h.requests.filter(({ path }) => path === "exchange").at(-1)?.data).toMatchObject({
      releases: [id(1), id(2), id(3), id(8)],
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
    expect(h.requests.filter(({ path }) => path === "exchange")).toHaveLength(1);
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
      status: "waiting",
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
        await budget.charge(9111, "download").catch(() => undefined);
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
        wifi: { ...defaultWorkerSettings.profiles.wifi, dailyMb: 0.009 },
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
      status: "waiting",
    });
    expect(h.state().bytes).toEqual({ "2026-12-17:wifi": 9111 });
    const restarted = harness({ state: h.state() });
    await restarted.runtime.sampleHost();
    await restarted.runtime.tick();
    expect(restarted.runtime.snapshot()).toMatchObject({
      profile: "wifi",
      bytesToday: 9111,
      remainingBytes: 0,
      status: "waiting",
    });
    expect(restarted.requests).toEqual([]);
    restarted.advance(24 * 60 * 60 * 1000);
    await restarted.runtime.sampleHost();
    await restarted.runtime.tick();
    expect(restarted.runtime.snapshot()).toMatchObject({ bytesToday: 0, status: "waiting" });
    await runtime.dispose();
    await restarted.runtime.dispose();
  });

  it.each([
    {
      acknowledgement: "accepted",
      result: {
        ads: [
          {
            platform: "linkedin",
            ad_id: "public-creative",
            advertiser: "Fixture Brand",
            title: "Private fixture creative",
            format: "ad",
            source_url: "https://www.linkedin.com/ad-library/detail/99",
            provenance: "live",
          },
        ],
        unavailable: false,
      },
      expected: { outcome: "completed", matchCount: 1, searchId: id(90), domainId: id(89) },
    },
    {
      acknowledgement: "accepted",
      result: { ads: [], unavailable: false },
      expected: { outcome: "completed", matchCount: 0, searchId: id(90) },
    },
    {
      acknowledgement: "accepted",
      result: { ads: [], unavailable: true, reason: "access_denied" },
      expected: { outcome: "access_denied", searchId: id(90) },
    },
    {
      acknowledgement: "rejected",
      result: { ads: [], unavailable: false },
      expected: { outcome: "failed" },
    },
  ] as const)(
    "records $expected.outcome ad discovery only once acknowledged",
    async ({ acknowledgement, result, expected }) => {
      const privateQuery = "Private advertiser query";
      const publicTask: WorkerAssignment = {
        ...assignment(1),
        kind: "ads.discover",
        version: 2,
        estimated_reward_credits: 0,
        input: {
          html: "",
          url: "https://www.linkedin.com/ad-library/",
          discovery: { query: privateQuery, platform: "linkedin" },
          search_id: id(90),
          ...(result.ads.length ? { domain_id: id(89) } : {}),
        },
      };
      const execution = Promise.withResolvers<typeof result>();
      const h = harness({
        execute: () => execution.promise,
        exchange: async () => exchangeResponse(publicTask),
      });
      await h.runtime.sampleHost();
      await h.runtime.refreshAccount();
      await h.runtime.update({
        ...defaultWorkerSettings,
        personal: true,
        categories: ["ads.discover"],
      });
      await h.runtime.run(true);
      await h.runtime.tick();
      expect(h.runtime.snapshot().workers.find(({ slot }) => slot === 1)).toMatchObject({
        kind: "ads.discover",
        adPlatform: "linkedin",
        step: "loading",
      });
      expect(h.runtime.snapshot().history).toEqual([]);
      const submitted = h.waitFor((snapshot) =>
        snapshot.workers.some(({ step }) => step === "submitting"),
      );
      execution.resolve(result);
      await submitted;
      expect(h.runtime.snapshot().history).toEqual([]);
      h.setExchange(async () => ({
        ...exchangeResponse(),
        acknowledgements: [{ assignment_id: id(1), status: acknowledgement }],
      }));
      h.advance(31_000);
      await h.runtime.tick();
      const [history] = h.runtime.snapshot().history;
      expect(history?.adDiscovery).toEqual({ platform: "linkedin", ...expected });
      const blocked = expected.outcome === "access_denied";
      expect(h.runtime.snapshot().daily).toMatchObject([
        {
          completed: Number(expected.outcome === "completed"),
          unavailable: Number(blocked),
          failed: Number(expected.outcome === "failed"),
        },
      ]);
      expect(JSON.stringify(h.state().history)).not.toContain(privateQuery);
      expect(JSON.stringify(h.state().history)).not.toContain("Private fixture creative");
      h.setWorkspace(id(91));
      await h.runtime.refreshAccount();
      expect(h.runtime.snapshot().history).toEqual([]);
      h.setWorkspace(workspaceId);
      await h.runtime.refreshAccount();
      expect(h.runtime.snapshot().history).toHaveLength(1);
      h.setOwner("other-owner");
      await h.runtime.refreshAccount();
      expect(h.runtime.snapshot().history).toEqual([]);
      await h.runtime.dispose();
    },
  );

  it.each([null, 10])(
    "batches storage writes while accounting for every chunk (daily MB %s)",
    async (dailyMb) => {
      const charged = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      const h = harness({
        exchange: async (_path, _params, _token, _signal, budget) => {
          for (let i = 0; i < 128; i++) await budget.charge(16_384, "upload");
          charged.resolve();
          await finish.promise;
          return exchangeResponse();
        },
      });
      await startPersonal(h.runtime);
      const settings = h.runtime.snapshot().settings;
      await h.runtime.update({
        ...settings,
        profiles: { ...settings.profiles, wifi: { ...settings.profiles.wifi, dailyMb } },
      });
      const before = h.writes();
      const tick = h.runtime.tick();
      await charged.promise;
      const total = 2 * 1024 * 1024;
      expect(h.runtime.snapshot().bytesToday).toBe(total);
      if (dailyMb !== null) {
        const saved = h.state().bytes["2026-12-17:wifi"];
        expect(saved).toBeGreaterThanOrEqual(total);
        expect(saved).toBeLessThanOrEqual(dailyMb * 1_000_000);
      }
      finish.resolve();
      await tick;
      expect(h.writes() - before).toBeLessThan(10);
      expect(h.state().bytes).toEqual({ "2026-12-17:wifi": total });
      await h.runtime.dispose();
    },
  );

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
