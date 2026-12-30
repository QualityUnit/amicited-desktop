import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { createModelSelection } from "@t3tools/shared/model";
import { vi } from "vite-plus/test";
import * as Settings from "../serverSettings.ts";
import * as Registry from "../provider/ProviderInstanceRegistry.ts";
import { ProviderInstanceId, type ServerSettings } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import {
  TrackingRun,
  availableEngines,
  engineConnection,
  supportedEngines,
  trackingAnswer,
  type TrackingEngine,
} from "@amicited/cloud-client/tracking";
import { engines, type EngineRegistry } from "@amicited/visibility/engines";
import { answeredResult, engineIds } from "@amicited/visibility/result";
import { FakePage, fakeEngine } from "@amicited/visibility/testing";
import * as DateTime from "effect/DateTime";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import * as Stream from "effect/Stream";
import * as Fiber from "effect/Fiber";
import * as SqlClient from "effect/sql/SqlClient";
import { CloudClient } from "@amicited/cloud-client";
import { AccountConnections } from "@amicited/cloud-client/account";
import { DomainConnections } from "@amicited/cloud-client/domains";
import { BrowserConnections } from "@amicited/cloud-client/connections";
import {
  type TrackingConfig,
  type TrackingSnapshot,
  trackingFindings,
} from "@amicited/cloud-client/tracking";
import type { Issue } from "@amicited/cloud-client/issues";
import { evidencePage } from "./EvidenceFixtures.ts";
import * as Sqlite from "../persistence/Sqlite.ts";
import { AmicitedCloud } from "./Cloud.ts";
import { runConnection } from "./ConnectionSessionAdapter.ts";
import { Connections } from "./Connections.ts";
import { AmicitedIssues } from "./Issues.ts";
import * as Tracking from "./Tracking.ts";
const encodeTestRun = Schema.encodeEffect(Schema.fromJsonString(TrackingRun));
/** Every engine id runs the fake engine, on its real site and needing a sign-in. */
const fakeEngines = Object.fromEntries(
  engineIds.map((id) => [id, fakeEngine(id, { site: engines[id].site, requiresLogin: true })]),
) as unknown as EngineRegistry;
const fixture = (recorded = false, blockAnswer = false, generation = false) => {
  let browserUnavailable = false;
  const cloudCalls: { tool: string; args: Record<string, unknown> }[] = [];
  const openedSites: string[] = [];
  const visibleThreads: string[] = [];
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const secrets = {
    read: async () => JSON.stringify({ apiKey: "saved-test-key" }),
    write: async () => {},
    clear: async () => {},
  };
  const cloud = new CloudClient({ secrets, openExternal: async () => {} });
  cloud.domains = new DomainConnections({
    read: async () =>
      ["one", "two", "paid"].map((id) => ({
        projectId: id,
        ...(id === "paid" ? { domainId: "cloud-site" } : {}),
        hostname: `${id}.example`,
        brand: id,
        workspaceId: id,
        connectionRef: id,
      })),
    write: async () => {},
    secrets: () => secrets,
    legacy: secrets,
    client: () => cloud,
    changed: () => {},
  });
  cloud.account = new AccountConnections({
    read: async () => ({
      workspaces: ["one", "two", "paid"].map((id) => ({
        id,
        name: id,
        email: "test@example.com",
        plan: id === "paid" ? "Pro" : "Free",
        access: id === "paid" ? ("full" as const) : ("free" as const),
        sessionEnded: false,
        userName: "Test",
        attentionCount: 0,
        websites: [],
      })),
      currentWorkspaceId: "one",
    }),
    write: async () => {},
    secrets: () => secrets,
    client: () =>
      ({
        status: async () => ({ state: "error", kind: "network" }),
        call: async (tool: string, args: Record<string, unknown>) => {
          if (tool === "list_prompts" && args.domain_id === "cloud-site")
            return { structuredContent: { prompts: [{ content: " Cloud  QUESTION ONE " }] } };
          cloudCalls.push({ tool, args });
          return {
            structuredContent: {
              prompts: [
                "Cloud question one",
                " ",
                "Cloud question one",
                "Cloud question two",
                "EU analytics software",
                "EU ANALYTICS software",
              ],
            },
          };
        },
      }) as unknown as CloudClient,
    openExternal: async () => {},
    userinfo: async () => ({ email: "test@example.com", name: "Test" }),
    domains: () => cloud.domains,
  });
  const page = new FakePage({ state: "logged_out" });
  const engine = new BrowserConnections({
    open: async (site, visibleThread) => {
      openedSites.push(site);
      if (visibleThread) visibleThreads.push(visibleThread);
      if (browserUnavailable) throw new Error("The server preview browser could not start.");
      const selected = recorded
        ? evidencePage(
            0,
            blockAnswer
              ? async () => {
                  entered.resolve();
                  await release.promise;
                }
              : undefined,
          )
        : page;
      return {
        page: selected,
        close: async () => {
          await selected.close();
          if (blockAnswer) release.reject(new Error("Page closed"));
          closed.resolve();
        },
      };
    },
    clearCookies: async () => {},
  });
  const findings: Issue[] = [];
  const extractionModels: string[] = [];
  // A signed-in Codex whose small model reads brands the way the cloud's extractor does.
  const codex = {
    instanceId: ProviderInstanceId.make("codex"),
    driverKind: "codex",
    enabled: true,
    snapshot: {
      getSnapshot: Effect.succeed({
        enabled: true,
        installed: true,
        auth: { status: "authenticated" },
      }),
    },
    textGeneration: {
      generateMarketingText: ({
        prompt,
        modelSelection,
      }: {
        prompt: string;
        modelSelection: { model: string };
      }) =>
        Effect.sync(() => {
          extractionModels.push(modelSelection.model);
          return {
            text: prompt.includes("extract every distinct brand")
              ? JSON.stringify({
                  brands: [
                    { name: "Northwind", homepage: "https://northwind.example/" },
                    { name: "One", homepage: "https://one.example/", tracked: true },
                  ],
                })
              : "[]",
          };
        }),
    },
  };
  const deps = Layer.mergeAll(
    Layer.mock(Settings.ServerSettingsService)({
      getSettings: Effect.succeed({
        defaultModelSelection: createModelSelection(ProviderInstanceId.make("assistant"), "test"),
        textGenerationModelSelection: createModelSelection(
          ProviderInstanceId.make("assistant"),
          "small",
        ),
      } as ServerSettings),
    }),
    Layer.mock(Registry.ProviderInstanceRegistry)({
      listInstances: Effect.succeed(
        generation
          ? [codex as unknown as import("@t3tools/provider-core/server/driver").ProviderInstance]
          : [],
      ),
      getInstance: () =>
        Effect.succeed(
          generation
            ? ({
                textGeneration: {
                  generateMarketingText: ({ prompt }: { prompt: string }) =>
                    Effect.succeed({
                      text: prompt.includes("three concrete")
                        ? '["Fix A","Fix B","Fix C"]'
                        : '["Which analytics tool works for a small team?", "How much does hosting cost?", "Can I export reports?", "one.example pricing", "team analytics", "EU analytics software", "EU analytics software!"]',
                    }),
                },
              } as unknown as import("@t3tools/provider-core/server/driver").ProviderInstance)
            : undefined,
        ),
    }),
    Sqlite.layerMemory,
    NodeCrypto.layer,
    Layer.succeed(Tracking.TrackingEngines, fakeEngines),
    Layer.succeed(AmicitedCloud, cloud),
    Layer.mock(Connections)({
      engine,
      snapshot: Effect.sync(() => engine.snapshot()),
      run: (action) => runConnection(engine, action),
    }),
    Layer.mock(AmicitedIssues)({
      list: () => Effect.succeed([]),
      snapshot: () => Effect.succeed({ issues: findings, audits: [] }),
      update: (input) =>
        Effect.sync(() => {
          const i = findings.findIndex((i) => i.id === input.id);
          const updated = { ...findings[i]!, status: input.status ?? findings[i]!.status };
          findings[i] = updated;
          return updated;
        }),
      upsert: (_id, input) =>
        Effect.sync(() => {
          const result: Issue = {
            ...input,
            id: `issue:${input.fingerprint}`,
            projectId: "one",
            status: "open",
            resolution: null,
            threadId: null,
            firstSeenAt: "",
            lastSeenAt: "",
            resolvedAt: null,
            updatedAt: "",
            effort: input.effort ?? null,
          };
          findings.push(result);
          return result;
        }),
    }),
  );
  return {
    cloudCalls,
    extractionModels,
    openedSites,
    visibleThreads,
    makeBrowserUnavailable: () => {
      browserUnavailable = true;
    },
    entered: entered.promise,
    closed: closed.promise,
    setRecorded: (value: boolean) => {
      recorded = value;
    },
    cloud,
    findings,
    engine,
    layer: Tracking.layer.pipe(Layer.provideMerge(deps)),
  };
};
const config = (projectId: string, count: number, country: string): TrackingConfig => ({
  projectId,
  country,
  time: "09:00",
  engines: [],
  prompts: Array.from({ length: count }, (_, i) => ({
    id: `${projectId}:${i}`,
    text: `Question ${i}`,
    enabled: true,
    created: "2026-11-17",
  })),
});
it.effect(
  "enforces one computer budget across every workspace atomically, paid ones included",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      const country = (yield* t.snapshot()).country;
      assert.deepEqual(
        yield* t.save({ ...config("one", 12, country), threadId: "first-check-chat" }),
        { status: "saved" },
      );
      assert.equal(
        (yield* t.snapshot()).configs.find((c) => c.projectId === "one")?.threadId,
        "first-check-chat",
      );
      assert.deepEqual(yield* t.save(config("two", 8, country)), { status: "saved" });
      const limited = yield* t.save(config("two", 9, country));
      assert.equal(limited.status, "limit_reached");
      if (limited.status === "limit_reached") assert.equal(limited.usage.used, 20);
      assert.equal((yield* t.snapshot()).usage.used, 20);
      // Paid workspaces track on this computer too, inside the same daily budget.
      assert.equal((yield* t.save(config("paid", 1, country))).status, "limit_reached");
      assert.equal((yield* t.snapshot()).usage.domains.length, 2);
      assert.deepEqual(yield* t.save(config("two", 9, country), "one:0"), { status: "saved" });
      assert.equal((yield* t.snapshot()).usage.used, 20);
      assert.equal(f.engine.snapshot().usage?.used, 20);
      yield* t.save(config("one", 0, country));
      yield* t.save(config("two", 0, country));
      const concurrent = yield* Effect.all(
        [t.save(config("one", 12, country)), t.save(config("two", 12, country))],
        { concurrency: "unbounded" },
      );
      assert.equal(concurrent.filter((r) => r.status === "saved").length, 1);
      assert.equal((yield* t.snapshot()).usage.used, 12);
      const sql = yield* SqlClient.SqlClient;
      assert.equal((yield* sql`SELECT migration_id FROM amicited_tracking_migrations`).length, 2);
      assert.equal(
        (yield* sql`SELECT name FROM sqlite_master WHERE name = 'amicited_migrations'`).length,
        0,
      );
    }).pipe(Effect.provide(f.layer));
  },
);
it.effect(
  "catches up the latest missed day once, records older ones, and never runs a day twice",
  () => {
    const f = fixture(true);
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      const start = DateTime.toDate(DateTime.makeUnsafe("2026-11-17T08:00:00Z"));
      start.setMinutes(start.getMinutes() + start.getTimezoneOffset());
      yield* TestClock.setTime(start.getTime());
      const country = (yield* t.snapshot()).country;
      yield* t.save({ ...config("one", 1, country), engines: ["perplexity"] });
      yield* TestClock.adjust("3 days");
      yield* t.tick;
      const runsOn = (s: TrackingSnapshot, day: string) =>
        s.runs.filter((r) => r.projectId === "one" && r.day === day);
      let s = yield* t.snapshot();
      assert.deepEqual(
        s.runs.filter((r) => r.status === "missed").map((r) => r.day),
        ["2026-11-18", "2026-11-17"],
      );
      const caughtUp = runsOn(s, "2026-11-19")[0]!;
      assert.equal(caughtUp.status, "running");
      yield* TestClock.adjust("1 minute");
      yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.id === caughtUp.id && r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
      );
      yield* t.tick;
      s = yield* t.snapshot();
      assert.equal(runsOn(s, "2026-11-19").length, 1);
      assert.equal(runsOn(s, "2026-11-20").length, 0);
      yield* TestClock.adjust("2 hours");
      yield* t.tick;
      yield* t.tick;
      assert.equal(runsOn(yield* t.snapshot(), "2026-11-20").length, 1);
      yield* t.stopNow("one");
    }).pipe(Effect.provide(f.layer));
  },
);
it.effect("records sign-in failures without aborting the run and creates connection Issues", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    const country = (yield* t.snapshot()).country;
    yield* t.save({
      ...config("one", 1, country),
      engines: ["chatgpt", "google", "google_overviews"],
    });
    const id = yield* t.runNow("one");
    const done = yield* t.subscribe().pipe(
      Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
    yield* TestClock.adjust("1 minute");
    yield* Fiber.join(done);
    assert.equal(f.findings.length, 2);
    const r = (yield* t.snapshot()).runs.find((r) => r.id === id)!;
    // Google AI Mode is cloud-only, so the saved config tracks the other two.
    assert.deepEqual((yield* t.snapshot()).configs[0]!.engines, ["chatgpt", "google_overviews"]);
    assert.deepEqual(
      r.answers.map((a) => a.engine),
      ["chatgpt", "google_overviews"],
    );
    assert.isTrue(r.answers.every((a) => a.status === "needs_sign_in"));
    const reported = yield* t.reportIssue(id);
    assert.equal(yield* t.reportIssue(id), reported);
    const filed = f.findings.find((i) => i.id === reported)!;
    assert.equal(filed.fingerprint, `tracking-run:${id}`);
    assert.include(filed.body, "Website: one.example");
    assert.include(filed.body, "Check: complete, 0 of 2 answered");
    assert.include(filed.body, "Failed asks (2):");
    assert.include(filed.body, "- Google AI Overviews · Question 0: Sign in");
    assert.notEqual(
      f.engine.snapshot().connections.find((c) => c.id === "chatgpt")?.status,
      "connected",
    );
    f.setRecorded(true);
    yield* t.runNow("one");
    const recovered = yield* t.subscribe().pipe(
      Stream.filter((s) => s.runs.some((r) => r.id === id && r.outcome === "ok")),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
    yield* TestClock.adjust("5 minutes");
    yield* Fiber.join(recovered);
    assert.isTrue(f.findings.filter((i) => i.kind === "connect").every((i) => i.status === "done"));
    // A clean run closes unmatched `tracking:` findings, but not an Issue the user filed.
    assert.equal(f.findings.find((i) => i.id === reported)?.status, "open");
  }).pipe(Effect.provide(f.layer));
});
it.effect("finishes after the browser fails to open on both attempts", () => {
  const f = fixture();
  f.makeBrowserUnavailable();
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    const country = (yield* t.snapshot()).country;
    yield* t.save({ ...config("one", 2, country), engines: ["chatgpt", "gemini"] });
    const id = yield* t.runNow("one");
    const done = yield* t.subscribe().pipe(
      Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
      Stream.take(1),
      Stream.runDrain,
      Effect.forkChild,
    );
    yield* TestClock.adjust("10 minutes");
    yield* Fiber.join(done);
    const run = yield* t.detail(id);
    assert.equal(run?.outcome, "failed");
    assert.equal(run?.total, 4);
    assert.deepEqual(
      run?.answers.map((answer) => answer.status),
      ["failed"],
    );
    assert.deepEqual(f.openedSites, ["chatgpt", "chatgpt"]);
    assert.equal((yield* t.snapshot()).usage.consumed, 0);
  }).pipe(Effect.provide(f.layer));
});
it("raises findings for dropped visibility and for sign-in walls", () => {
  const answer = trackingAnswer(
    "p",
    answeredResult(
      { engine: "chatgpt", prompt: "Question", capturedAt: "", country: "SK" },
      { text: "1. Mixpanel\n2. Northwind Analytics", links: [] },
      { brand: "Northwind Analytics", domain: "northwind.io" },
    ),
  );
  assert.isTrue(answer.mentioned);
  assert.equal(answer.position, 2);
  const dropped = { ...answer, mentioned: false };
  assert.equal(trackingFindings([dropped], [answer])[0]?.priority, "high");
  assert.equal(trackingFindings([{ ...answer, status: "needs_sign_in" }], [])[0]?.kind, "connect");
  assert.include(trackingFindings([{ ...answer, status: "blocked" }], [])[0]?.title, "CAPTCHA");
});

it.effect("stops a check without the scheduler restarting it, and permits a manual restart", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const tracking = yield* Tracking.Tracking;
    const country = (yield* tracking.snapshot()).country;
    yield* tracking.save({ ...config("one", 1, country), engines: ["google", "google_overviews"] });
    const id = yield* tracking.runNow("one");
    yield* tracking.stopNow("one");
    assert.equal((yield* tracking.snapshot()).runs.find((r) => r.id === id)?.status, "stopped");
    yield* tracking.tick;
    assert.equal((yield* tracking.snapshot()).runs.find((r) => r.id === id)?.status, "stopped");
    assert.equal(yield* tracking.runNow("one"), id);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "collects recorded answers, preserves consumption after replacement, and binds a thread to its original run",
  () => {
    const f = fixture(true);
    f.findings.push({
      id: "legacy",
      projectId: "one",
      fingerprint: "tracking:chatgpt:one:0",
      kind: "fix",
      title: "Old per-question finding",
      body: "Question",
      report: "AI visibility",
      priority: "medium",
      effort: "small",
      status: "open",
      resolution: null,
      threadId: null,
      firstSeenAt: "",
      lastSeenAt: "",
      resolvedAt: null,
      updatedAt: "",
    });
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      const country = (yield* t.snapshot()).country;
      yield* t.save({ ...config("one", 1, country), engines: ["chatgpt"] });
      const id = yield* t.runNow("one", { threadId: "first-check" });
      const done = yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(done);
      assert.equal((yield* t.detail(id))?.outcome, "ok");
      assert.notProperty(
        (yield* t.snapshot()).runs.find((r) => r.id === id),
        "current",
      );
      assert.equal(f.findings.find((i) => i.id === "legacy")?.status, "done");
      assert.notProperty((yield* t.detail(id))!.answers[0]!, "text");
      assert.equal((yield* t.snapshot()).usage.consumed, 1);
      yield* t.save({
        ...config("one", 1, country),
        prompts: [
          { id: "replacement", text: "Different question", enabled: true, created: "today" },
        ],
        engines: ["chatgpt"],
      });
      const next = yield* t.runNow("one");
      assert.notEqual(next, id);
      yield* t.stopNow("one");
      assert.equal((yield* t.detail("first-check"))?.id, id);
      assert.isAtLeast((yield* t.snapshot()).usage.consumed!, 1);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`INSERT OR IGNORE INTO amicited_tracking_ledger SELECT ${(yield* t.detail(id))!.day}, 'consumed ' || value FROM json_each('[1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16,17,18,19,20]')`;
      yield* t.save({
        ...config("two", 1, country),
        prompts: [{ id: "new", text: "Unasked question", enabled: true, created: "today" }],
        engines: ["chatgpt"],
      });
      const limited = yield* t.runNow("two");
      const exhausted = yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.id === limited && r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
        Effect.forkChild,
      );
      yield* TestClock.adjust("1 minute");
      yield* Fiber.join(exhausted);
      assert.equal(
        (yield* t.detail(limited))?.answers.filter((a) => a.status === "answered").length,
        0,
      );
      assert.equal((yield* t.detail(limited))?.outcome, "failed");
      assert.equal((yield* t.detail(limited))?.answers[0]?.status, "budget_exhausted");
      const restored = yield* Effect.gen(function* () {
        return yield* (yield* Tracking.Tracking).snapshot();
      }).pipe(Effect.provide(Layer.fresh(Tracking.layer)));
      assert.isAtLeast(restored.usage.consumed!, 20);
    }).pipe(Effect.provide(f.layer));
  },
);
it.effect("keeps a prompt's cloud id only while its text stays the same", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    const sql = yield* SqlClient.SqlClient;
    const base = config("one", 3, (yield* t.snapshot()).country);
    yield* t.save(base);
    yield* sql`UPDATE amicited_tracking_config SET value = json_set(value, '$.prompts[0].cloudId', 'c0', '$.prompts[1].cloudId', 'c1') WHERE project_id = 'one'`;
    const [same, renamed, fresh] = base.prompts;
    yield* t.save({
      ...base,
      prompts: [
        { ...same!, text: "  question 0 " },
        { ...renamed!, text: "Another question", cloudId: "c1" },
        { ...fresh!, cloudId: "sent-by-client" },
      ],
    });
    const saved = (yield* t.snapshot()).configs.find((c) => c.projectId === "one")!.prompts;
    assert.deepEqual(
      saved.map((p) => p.cloudId),
      ["c0", undefined, undefined],
    );
  }).pipe(Effect.provide(f.layer));
});
it.effect("excludes removed and ended workspaces from capacity and execution", () => {
  const f = fixture();
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    const country = (yield* t.snapshot()).country;
    yield* t.save(config("one", 20, country));
    assert.equal(
      (yield* Effect.flip(t.runNow("one"))).message,
      "Choose at least one AI app to run a check.",
    );
    f.cloud.account = {
      status: async () => ({ workspaces: [{ id: "one", sessionEnded: true, access: "free" }] }),
    } as unknown as AccountConnections;
    assert.equal((yield* t.snapshot()).usage.used, 0);
    assert.isTrue((yield* Effect.exit(t.runNow("one")))._tag === "Failure");
    f.cloud.account = { status: async () => ({ workspaces: [] }) } as unknown as AccountConnections;
    assert.equal((yield* t.snapshot()).usage.used, 0);
    yield* t.tick;
    assert.equal((yield* t.snapshot()).runs.length, 0);
  }).pipe(Effect.provide(f.layer));
});

it.effect("Stop cancels answer collection and closes its page before returning", () => {
  const f = fixture(true, true);
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    const country = (yield* t.snapshot()).country;
    yield* t.save({ ...config("one", 1, country), engines: ["chatgpt"] });
    const id = yield* t.runNow("one", { watch: true });
    yield* TestClock.adjust("10 seconds");
    yield* Effect.promise(() => f.entered);
    assert.deepEqual(f.visibleThreads, ["amicited-visibility:one"]);
    assert.deepInclude((yield* t.snapshot()).runs.find((r) => r.id === id)?.current, {
      promptId: "one:0",
      engine: "chatgpt",
      step: "ask",
    });
    yield* t.stopNow("one");
    yield* Effect.promise(() => f.closed);
    assert.equal((yield* t.detail(id))?.status, "stopped");
    assert.notProperty(
      (yield* t.snapshot()).runs.find((r) => r.id === id),
      "current",
    );
    assert.equal((yield* t.detail(id))?.answers.length, 0);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "verifies an app outside the prompt budget, keeping its site's Issue open while another app needs the user",
  () => {
    const f = fixture();
    type Checked = "gemini" | "google_overviews";
    const verification = (engine: Checked) =>
      f.engine.snapshot().connections.find((c) => c.id === "google")?.verifications?.[engine];
    // Subscribes before the check starts, so its end cannot be missed.
    const settled = (engine: Checked) =>
      Effect.sync(() => {
        const ended = Promise.withResolvers<void>();
        const off = f.engine.subscribe(() => {
          const v = verification(engine);
          if (v?.status === "passed" || v?.issueId) {
            off();
            ended.resolve();
          }
        });
        return Effect.promise(() => ended.promise);
      });
    // Answers at once, so the check needs no test clock.
    const answering = (id: Checked) => {
      const engine = fakeEngine(id, { site: "google" });
      engine.run = async (_page, query, ctx) => {
        ctx.step?.("open");
        return answeredResult(
          { engine: id, prompt: query.prompt, capturedAt: "", country: query.country },
          { text: "Northwind leads.", links: [] },
          query,
        );
      };
      return engine;
    };
    const check = (engine: Checked, answers = false) =>
      Effect.gen(function* () {
        const t = yield* Tracking.Tracking;
        const done = yield* settled(engine);
        const started = yield* t
          .verify({ engine, prompt: "Best CRM?", threadId: "check" })
          .pipe(
            Effect.provideService(
              Tracking.TrackingEngines,
              answers ? { ...fakeEngines, [engine]: answering(engine) } : fakeEngines,
            ),
          );
        yield* done;
        return started;
      });
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      yield* t.save({ ...config("one", 1, (yield* t.snapshot()).country), engines: ["chatgpt"] });
      const tracked = Effect.map(t.snapshot(), (s) => s.configs[0]!.engines);
      const started = yield* check("gemini");
      assert.equal(
        started.connections.find((c) => c.id === "google")?.verifications?.gemini?.status,
        "running",
      );
      assert.deepEqual(f.visibleThreads, ["check"]);
      // One Issue per site, named after the app that stopped.
      assert.include(verification("gemini"), {
        status: "needs_user",
        reason: "sign_in",
        issueId: "issue:tracking:connection:google",
      });
      assert.deepEqual(
        f.findings.map((i) => [i.fingerprint, i.kind, i.title, i.status]),
        [["tracking:connection:google", "connect", "Gemini needs your sign-in", "open"]],
      );
      // Another Google app passing leaves the Issue open while Gemini still needs the user.
      assert.deepEqual(yield* tracked, ["chatgpt"]);
      yield* check("google_overviews", true);
      assert.include(verification("google_overviews"), { status: "passed" });
      // A verified app joins every saved config, so its prompts are checked there too.
      assert.deepEqual(yield* tracked, ["chatgpt", "google_overviews"]);
      assert.deepEqual(
        f.findings.map((i) => i.status),
        ["open"],
      );
      yield* check("gemini", true);
      assert.include(verification("gemini"), {
        status: "passed",
        answerPreview: "Northwind leads.",
      });
      assert.notProperty(verification("gemini"), "issueId");
      assert.deepEqual(
        f.findings.map((i) => i.status),
        ["done"],
      );
      assert.deepEqual(yield* tracked, ["chatgpt", "gemini", "google_overviews"]);
      const opened = f.visibleThreads.length;
      const refused = yield* Effect.flip(
        t
          .verify({ engine: "google", prompt: "Best CRM?", threadId: "check" })
          .pipe(Effect.provideService(Tracking.TrackingEngines, fakeEngines)),
      );
      assert.match(refused.message, /cloud/i);
      assert.equal(f.visibleThreads.length, opened);
      assert.deepEqual(yield* tracked, ["chatgpt", "gemini", "google_overviews"]);
      const sql = yield* SqlClient.SqlClient;
      assert.equal((yield* sql`SELECT * FROM amicited_tracking_ledger`).length, 0);
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect("groups engine findings and maps every Google engine to its connection", () => {
  return Effect.sync(() => {
    assert.deepEqual(
      ["gemini", "google", "google_overviews"].map((e) => engineConnection(e as TrackingEngine)),
      ["google", "google", "google"],
    );
    // Google AI Mode stays out of local checks.
    assert.deepEqual(supportedEngines, [
      "chatgpt",
      "perplexity",
      "gemini",
      "claude",
      "google_overviews",
    ]);
    assert.deepEqual(availableEngines([]), ["gemini", "google_overviews"]);
    assert.deepEqual(
      availableEngines([
        { id: "perplexity", status: "connected" },
        { id: "google", status: "connected" },
        { id: "chatgpt", status: "signed_out" },
        { id: "claude", status: "signed_out", verifications: { claude: { status: "passed" } } },
      ]),
      ["perplexity", "gemini", "google_overviews"],
    );
    // A passed check counts too, though the older Connect flow never set the row up.
    assert.deepEqual(
      availableEngines([
        { id: "chatgpt", status: "connected" },
        {
          id: "perplexity",
          status: "not_set_up",
          verifications: { perplexity: { status: "passed" } },
        },
        { id: "claude", status: "not_set_up", verifications: { claude: { status: "failed" } } },
      ]),
      ["chatgpt", "perplexity", "gemini", "google_overviews"],
    );
    const answer = trackingAnswer(
      "one",
      answeredResult(
        { engine: "chatgpt", prompt: "Question one", capturedAt: "", country: "SK" },
        { text: "1. **Acme** – fast", links: [] },
        { brand: "Northwind", domain: "northwind.io" },
      ),
      undefined,
      [{ name: "Acme", domain: null, tracked: false }],
    );
    const grouped = trackingFindings(
      [answer, { ...answer, promptId: "two", prompt: "Question two" }],
      [],
    );
    assert.equal(grouped.length, 1);
    assert.include(grouped[0]!.body, "2 affected prompts");
    assert.include(grouped[0]!.body, "Question two");
  });
});

it.effect("reserves on the current local day across midnight and persists dismissals", () => {
  const f = fixture(true);
  const before = DateTime.toDate(DateTime.makeUnsafe("2026-11-17T23:59:59Z"));
  before.setMinutes(before.getMinutes() + before.getTimezoneOffset());
  return Effect.gen(function* () {
    const t = yield* Tracking.Tracking;
    yield* TestClock.setTime(before.getTime());
    const country = (yield* t.snapshot()).country;
    yield* t.save({ ...config("one", 2, country), engines: ["chatgpt"] });
    const id = yield* t.runNow("one");
    yield* TestClock.adjust("1 minute");
    yield* t.subscribe().pipe(
      Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
      Stream.take(1),
      Stream.runDrain,
    );
    const sql = yield* SqlClient.SqlClient;
    const rows = yield* sql<{
      day: string;
      count: number;
    }>`SELECT day, COUNT(*) AS count FROM amicited_tracking_ledger GROUP BY day ORDER BY day`;
    assert.deepEqual(
      rows.map((r) => r.count),
      [1, 1],
    );
    assert.equal((yield* t.snapshot()).usage.askedToday, 1);
    yield* t.dismiss("workspace:two", "later");
    yield* t.dismiss("connection:linkedin:thread", "dismiss");
    yield* TestClock.adjust("1 day");
    assert.deepEqual((yield* t.snapshot()).dismissals, ["connection:linkedin:thread"]);
    yield* t.dismiss("connection:linkedin:thread", "restore");
    assert.deepEqual((yield* t.snapshot()).dismissals, []);
  }).pipe(Effect.provide(f.layer));
});

it.effect(
  "resumes a persisted incomplete run after restart and manually recovers a partial run",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      const country = (yield* t.snapshot()).country;
      const c = { ...config("one", 2, country), engines: ["gemini" as const] };
      yield* t.save(c);
      const id = yield* t.runNow("one");
      yield* TestClock.adjust("1 minute");
      yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
      );
      assert.equal((yield* t.detail(id))?.outcome, "failed");
      const sql = yield* SqlClient.SqlClient;
      const partial = (yield* t.detail(id))!;
      const preserved = {
        ...partial.answers[0]!,
        status: "answered" as const,
        browser: "Original saved answer",
      };
      const partialValue = yield* encodeTestRun({
        ...partial,
        outcome: "partial",
        answers: [
          preserved,
          { ...partial.answers[0]!, promptId: c.prompts[1]!.id, prompt: c.prompts[1]!.text },
        ],
      });
      yield* sql`UPDATE amicited_tracking_runs SET value=${partialValue} WHERE id=${id}`;
      f.setRecorded(true);
      assert.equal(yield* t.runNow("one", { watch: true }), id);
      assert.deepEqual((yield* t.detail(id))?.answers, [preserved]);
      yield* TestClock.adjust("1 minute");
      yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
      );
      assert.equal((yield* t.detail(id))?.outcome, "ok");
      assert.equal(
        (yield* t.detail(id))?.answers.find((a) => a.promptId === preserved.promptId)?.browser,
        "Original saved answer",
      );
      const old = { ...(yield* t.detail(id))!, answers: [] };
      const value = yield* encodeTestRun({ ...old, status: "interrupted" });
      yield* sql`UPDATE amicited_tracking_runs SET value=${value}, status='interrupted' WHERE id=${id}`;
      f.setRecorded(true);
      yield* Effect.gen(function* () {
        const restored = yield* Tracking.Tracking;
        yield* restored.tick;
        yield* TestClock.adjust("1 minute");
        yield* restored.subscribe().pipe(
          Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
          Stream.take(1),
          Stream.runDrain,
        );
        assert.equal((yield* restored.detail(id))?.outcome, "ok");
        assert.deepEqual((yield* restored.detail(id))?.engines, ["gemini"]);
        assert.equal(yield* restored.checkMissing(id), id);
        assert.equal((yield* restored.detail(id))?.fixesSource, "template");
      }).pipe(Effect.provide(Layer.fresh(Tracking.layer)));
    }).pipe(Effect.provide(f.layer));
  },
);

it.effect("generates website suggestions and persists assistant-written fixes", () => {
  const f = fixture(true, false, true);
  const check = Effect.gen(function* () {
    using _fetch = vi
      .spyOn(globalThis, "fetch")
      .mockImplementation(async (url) =>
        String(url).includes("two.example")
          ? new Response("", { status: 503 })
          : new Response("<html>Analytics for small teams</html>"),
      );
    const t = yield* Tracking.Tracking;
    const country = (yield* t.snapshot()).country;
    // A workspace with cloud access gets FlowHunt's suggestions; free ones use the local model.
    assert.deepEqual(yield* t.suggest({ projectId: "paid" }), [
      "Cloud question two",
      "EU analytics software",
    ]);
    assert.deepEqual(f.cloudCalls, [
      {
        tool: "generate_prompts_from_url",
        args: {
          generate_request: {
            url: "https://paid.example",
            brand_name: "paid",
            max_suggestions: 10,
            include_preview: false,
            country,
          },
        },
      },
    ]);
    assert.deepEqual(yield* t.suggest({ projectId: "one", category: "analytics" }), [
      "Which analytics tool works for a small team?",
      "team analytics",
      "How much does hosting cost?",
      "EU analytics software",
      "Can I export reports?",
    ]);
    // Generate from URL reads the given page and leaves out prompts the user already has.
    assert.deepEqual(
      yield* t.suggest({
        projectId: "paid",
        url: "paid.example/pricing",
        avoid: [" cloud  QUESTION one"],
      }),
      ["Cloud question two", "EU analytics software"],
    );
    assert.deepInclude(f.cloudCalls.at(-1)?.args.generate_request, {
      url: "https://paid.example/pricing",
    });
    assert.deepEqual(
      yield* t.suggest({
        projectId: "one",
        url: "https://one.example/features",
        avoid: ["Which analytics tool works for a small team?", "TEAM analytics"],
      }),
      ["How much does hosting cost?", "EU analytics software", "Can I export reports?"],
    );
    assert.equal(String(_fetch.mock.calls.at(-1)?.[0]), "https://one.example/features");
    assert.equal(
      (yield* Effect.flip(t.suggest({ projectId: "one", url: "ftp://one.example" }))).message,
      "Enter a web address, such as https://example.com/pricing.",
    );
    const unreadable = yield* Effect.flip(t.suggest({ projectId: "two" }));
    assert.equal(
      unreadable.message,
      "Couldn't suggest prompts for two.example. Add your own, or try again.",
    );
    yield* t.save({ ...config("one", 1, country), engines: ["chatgpt"] });
    const id = yield* t.runNow("one");
    yield* TestClock.adjust("1 minute");
    yield* t.subscribe().pipe(
      Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
      Stream.take(1),
      Stream.runDrain,
    );
    assert.deepEqual((yield* t.detail(id))?.fixes, ["Fix A", "Fix B", "Fix C"]);
    assert.equal((yield* t.detail(id))?.fixesSource, "assistant");
    // Luna read the answer's brands; the run keeps only how the ask ended.
    assert.deepEqual(f.extractionModels, ["gpt-6-luna"]);
    const [kept] = (yield* t.detail(id))!.answers;
    assert.deepInclude(kept, { mentioned: true, position: 2, competitorsMentioned: ["Northwind"] });
    assert.notProperty(kept, "text");
    const sql = yield* SqlClient.SqlClient;
    const queued = yield* sql<{ payload: string }>`SELECT payload FROM amicited_tracking_outbox`;
    assert.lengthOf(queued, 1);
    assert.deepInclude(JSON.parse(queued[0]!.payload), {
      country: "US",
      engine: "chatgpt",
      status: "answered",
      brand: { mentioned: true, position: 2 },
      competitors: [{ name: "Northwind", position: 1, domain: "northwind.example" }],
    });
  });
  return Effect.gen(function* () {
    const locale = new Intl.DateTimeFormat().resolvedOptions();
    using _location = vi
      .spyOn(Intl.DateTimeFormat.prototype, "resolvedOptions")
      .mockReturnValue({ ...locale, timeZone: "America/New_York" });
    yield* check.pipe(Effect.provide(f.layer));
  });
});

it.effect(
  "retries Google questions once per reconnect even if probes keep claiming connected",
  () => {
    const f = fixture();
    return Effect.gen(function* () {
      const t = yield* Tracking.Tracking;
      const country = (yield* t.snapshot()).country;
      yield* t.save({ ...config("one", 1, country), engines: ["gemini", "chatgpt"] });
      const id = yield* t.runNow("one");
      const connected = (stamp: string) =>
        f.engine.restore([
          {
            id: "google",
            status: "connected",
            lastChecked: stamp,
            reconnectedAt: stamp,
            lastUsed: null,
            usedBy: [],
            signingIn: false,
          },
        ]);
      const waitFor = (count: number) =>
        t.subscribe().pipe(
          Stream.filter((s) => s.runs.some((r) => r.id === id && r.answers.length === count)),
          Stream.take(1),
          Stream.runDrain,
        );
      yield* waitFor(1);
      connected("2026-11-29T10:00:00.000Z");
      yield* t.tick;
      assert.deepEqual((yield* t.detail(id))?.reconnectAttempts, []);
      yield* TestClock.adjust("1 minute");
      yield* waitFor(2);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`UPDATE amicited_tracking_config SET value=json_set(value, '$.prompts[0].cloudId', 'cloud-id') WHERE project_id='one'`;
      yield* t.tick;
      assert.equal((yield* t.detail(id))?.status, "running");
      assert.deepEqual(
        (yield* t.detail(id))?.answers.map((a) => a.engine),
        ["chatgpt"],
      );
      yield* TestClock.adjust("1 minute");
      yield* t.subscribe().pipe(
        Stream.filter((s) => s.runs.some((r) => r.id === id && r.status === "complete")),
        Stream.take(1),
        Stream.runDrain,
      );
      assert.deepEqual(f.openedSites, ["google", "chatgpt", "google"]);
      connected("2026-11-29T10:00:00.000Z");
      yield* t.tick;
      assert.equal((yield* t.detail(id))?.status, "complete");
      connected("2026-11-29T10:05:00.000Z");
      yield* t.tick;
      assert.equal((yield* t.detail(id))?.status, "running");
      yield* t.stopNow("one");
    }).pipe(Effect.provide(f.layer));
  },
);
