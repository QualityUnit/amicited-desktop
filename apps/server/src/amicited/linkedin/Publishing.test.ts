import {
  LinkedInFailure,
  type LinkedInAction,
  type LinkedInJob,
} from "@amicited/cloud-client/linkedin";
import type { LinkedInAccount } from "@amicited/cloud-client/linkedinDirectory";
import { LocalProjects } from "@amicited/cloud-client/projects";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Tool } from "effect/ai";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Sqlite from "../../persistence/Sqlite.ts";
import { Directory, LinkedInDirectoryClient } from "./Directory.ts";
import { scheduledInstant, scheduleConflict } from "./Jobs.ts";
import { MemberApi } from "./MemberApi.ts";
import { Publishing, layer } from "./Publishing.ts";
import { makeStore } from "./Store.ts";
import { LinkedInToolkit } from "./Toolkit.ts";

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const workspace = uuid(1);
const scope = { id: workspace, email: "manager@example.test" };
const account_id = uuid(2);
const actor = { projectId: "project", threadId: "chat" };
const time = { run_at: "1970-01-01T00:01:00Z", timezone: "UTC" };
const proposal = {
  ...time,
  account_id,
  action: "schedule",
  request_id: uuid(4),
  delivery: "assisted",
  post: { kind: "article", title: "A private article", body: "Local only", mode: "publish" },
} as const;
const target = (job: LinkedInJob) => ({ job_id: job.job_id, expected_revision: job.revision });
const failure = (message: string, retryAfter?: number) =>
  new LinkedInFailure({ message, ...(retryAfter ? { retryAfter } : {}) });

function fixture() {
  let row: LinkedInAccount = {
    account_id,
    workspace_id: workspace,
    operator_user_id: uuid(3),
    employee_user_id: null,
    display_name: null,
    avatar_base64: null,
    state: "pending",
    revision: 1,
    device_id: null,
    connection_kind: null,
    expires_at: null,
    plan_locked: false,
  };
  const requests: { path: string; data: Record<string, string> }[] = [];
  const controls = {
    active: true,
    removed: false,
    disabled: false,
    unavailableBinding: false,
    offboarded: false,
    vaultLocked: false,
    commits: 0,
    mismatch: false,
    expired: false,
    identityMismatch: false,
    throttled: false,
    offline: false,
    denyOnSend: false,
    outcome: "success",
    attempts: 0,
    preparations: 0,
    forgotten: 0,
    pause: () => {
      row = { ...row, state: "paused", revision: row.revision + 1 };
    },
    resume: () => {
      row = { ...row, state: "enabled", revision: row.revision + 1 };
    },
    confirmName: (display_name: string) => {
      row = { ...row, display_name, revision: row.revision + 1 };
    },
    replaceSlot: () => {
      controls.removed = false;
      row = { ...row, state: "pending", device_id: null, connection_kind: null, revision: 1 };
    },
  };
  const projects = new LocalProjects({
    read: async () =>
      ["project", "sibling"].map((projectId) => ({
        projectId,
        workspaceId: workspace,
        folder: null,
      })),
    write: async () => {},
  });
  const cloud = new LinkedInDirectoryClient(
    "https://test.invalid",
    {
      workerWorkspace: async () => (controls.active ? scope : undefined),
      client: () => ({ accountAccessToken: async () => "local auth" }),
    },
    { projects },
    async (url, init) => {
      if (controls.offline) throw new Error("network unavailable");
      const path = new URL(String(url)).pathname.split("/").at(-1)!;
      const data = JSON.parse(String(init?.body ?? "{}")) as Record<string, string>;
      requests.push({ path, data });
      if (path === "linkedin-accounts")
        return Response.json({
          items: controls.removed ? [] : [row],
          total: controls.removed ? 0 : 1,
          capacity: { can_add: true, limit: 20, used: 1, plan: "starter" },
        });
      if (controls.removed) return Response.json({ error_code: "NOT_FOUND" }, { status: 404 });
      if (init?.method === "DELETE") {
        controls.removed = true;
        return Response.json({ account_id, removed: true });
      }
      if (path === "bind") {
        if (controls.unavailableBinding) return Response.json({}, { status: 503 });
        row = {
          ...row,
          revision: 2,
          state: "enabled",
          display_name: data.display_name!,
          avatar_base64: data.avatar_base64 ?? null,
          connection_kind: data.connection_kind === "member_api" ? "member_api" : "assisted",
          device_id: data.device_id!,
        };
        return Response.json(row);
      }
      if (path === "check") {
        if (controls.offboarded) return Response.json({ error_code: "NOT_FOUND" }, { status: 404 });
        if (controls.disabled || (controls.denyOnSend && controls.preparations))
          return Response.json({ error_code: "FORBIDDEN" }, { status: 403 });
        return Response.json({ account_id, eligible: true, revision: row.revision });
      }
      if (path === "dispatch") {
        if (controls.throttled)
          return Response.json(
            { error_code: "RATE_LIMITED", retry_after: 90 },
            { status: 429, headers: { "Retry-After": "120" } },
          );
        return Response.json({
          account_id,
          job_id: controls.mismatch ? uuid(999) : data.job_id,
          task_id: uuid(10),
          revision: row.revision,
          expires_at: controls.expired ? "1970-01-01T00:00:00Z" : "1970-01-01T00:04:59Z",
        });
      }
      return Response.json(row);
    },
  );
  const deps = Layer.mergeAll(
    Sqlite.layerMemory,
    NodeCrypto.layer,
    Layer.succeed(Directory, cloud),
    Layer.mock(MemberApi)({
      available: true,
      connect: async () => ({
        label: "Guillermo",
        identityId: uuid(12),
        commit: async () => {
          controls.commits++;
        },
      }),
      forget: async () => {
        if (controls.vaultLocked) throw failure("KEYRING_LOCKED");
        controls.forgotten++;
      },
      prepare: async () => {
        controls.preparations++;
        if (controls.identityMismatch) throw failure("IDENTITY_MISMATCH");
        return async () => {
          controls.attempts++;
          if (controls.outcome === "unknown") throw new Error("reset after upload");
          if (controls.outcome === "provider429") throw failure("RATE_LIMITED", 6000);
          return "urn:li:share:21";
        };
      },
    }),
  );
  const harness = Effect.gen(function* () {
    const publishing = yield* Publishing;
    const manage = (action: LinkedInAction) => publishing.manage(workspace, action);
    const refresh = () => manage({ action: "refresh" });
    const connect = Effect.fn("LinkedIn.test.connect")(function* (automatic = false) {
      const config = { account_id, expected_revision: 1, label: "Guillermo" };
      if (!automatic) yield* manage({ action: "prepare", ...config });
      const grant = automatic
        ? (yield* manage({ action: "authorize", account_id, expected_revision: 1 })).authorization
        : undefined;
      return yield* manage({
        ...(grant ? { authorization_id: grant.authorization_id } : {}),
        action: "connect",
        connection_kind: automatic ? "member_api" : "assisted",
        ...config,
      });
    });
    const auto = Effect.gen(function* () {
      yield* connect(true);
      const queued = yield* manage({
        ...proposal,
        delivery: "automatic",
        post: { kind: "text", text: "A public announcement" },
      });
      const reviewed = yield* manage({ action: "approve", ...target(queued.jobs[0]!) });
      return reviewed.jobs[0]!;
    });
    return { publishing, manage, refresh, connect, auto };
  });
  return { live: layer.pipe(Layer.provideMerge(deps)), controls, requests, harness };
}

it("rejects unexpected authority, non-IANA abbreviations, invalid dates and times in the daylight saving gap", () => {
  const { action: _, ...args } = proposal;
  const tool = LinkedInToolkit.tools.amicited_linkedin_schedule;
  const parse = Schema.decodeUnknownOption(Schema.toCodecJson(tool.parametersSchema), {
    onExcessProperty: Tool.getStrictMode(tool) ? "error" : "ignore",
  });
  for (const extra of [
    { approved: true },
    { workspace_id: workspace },
    { post: { ...proposal.post, access_token: "private" } },
  ]) {
    expect(parse({ ...args, ...extra })._tag).toBe("None");
  }
  expect(scheduledInstant("2026-03-16T12:00:00+01:00", "CET")).toBeUndefined();
  expect(scheduledInstant("2026-02-31T12:00:00Z", "UTC")).toBeUndefined();
  expect(scheduledInstant("2026-03-29T02:30:00+01:00", "Europe/Bratislava")).toBeUndefined();
  expect(scheduledInstant("2026-10-25T02:30:00+02:00", "Europe/Bratislava")).toBe(
    Date.parse("2026-10-25T00:30:00Z"),
  );
  expect(scheduledInstant("2026-10-25T02:30:00+01:00", "Europe/Bratislava")).toBe(
    Date.parse("2026-10-25T01:30:00Z"),
  );
});

it("checks actual publication times on both sides of a proposed slot, including a rolling day across midnight", () => {
  const at = "2027-01-02T00:00:00Z";
  const candidate = { ...proposal, run_at: at };
  const booked = (run_at: string, id = account_id) => ({
    ...proposal,
    run_at,
    account_id: id,
    state: "member_scheduled" as const,
    job_id: uuid(20),
  });
  expect(scheduleConflict(candidate, [booked("2027-01-01T23:01:00Z")])).toBe(true);
  expect(scheduleConflict(candidate, [booked("2027-01-02T01:00:00Z")])).toBe(false);
  expect(scheduleConflict(candidate, [booked("2027-01-02T00:04:59Z", uuid(9))])).toBe(true);
  expect(scheduleConflict(candidate, [booked("2027-01-02T00:05:00Z", uuid(9))])).toBe(false);
  const day = [
    booked("2027-01-01T10:00:00Z"),
    booked("2027-01-01T15:00:00Z"),
    booked("2027-01-02T09:00:00Z"),
  ];
  expect(scheduleConflict(candidate, day)).toBe(true);
  expect(scheduleConflict(candidate, [...day.slice(0, 2), booked("2027-01-02T10:00:00Z")])).toBe(
    false,
  );
  expect(scheduleConflict(candidate, [{ ...booked(at), state: "cancelled" }])).toBe(false);
  expect(scheduleConflict({ ...candidate, post: { ...candidate.post, mode: "draft" } }, day)).toBe(
    false,
  );
});

it.effect(
  "separates local content and projects, pins approval to the revision and distinguishes native scheduling from publication",
  () => {
    const { live, requests, harness } = fixture();
    return Effect.gen(function* () {
      const { publishing, manage, refresh, connect } = yield* harness;
      yield* connect();
      expect((yield* Effect.flip(publishing.manage(uuid(6), { action: "refresh" }))).message).toBe(
        "WORKSPACE_MISMATCH",
      );
      expect(
        (yield* Effect.flip(
          Effect.asVoid(publishing.tool({ ...actor, projectId: "other" }, proposal)),
        )).message,
      ).toBe("WORKSPACE_MISMATCH");
      const result = yield* publishing.tool(actor, proposal);
      expect(yield* publishing.tool(actor, proposal)).toEqual(result);
      expect(result).not.toHaveProperty("post");
      expect(
        (yield* Effect.flip(
          Effect.asVoid(publishing.tool(actor, { ...proposal, timezone: "Europe/London" })),
        )).message,
      ).toBe("REQUEST_CONFLICT");
      const before = (yield* refresh()).jobs[0]!;
      expect(before).not.toHaveProperty("profile_id");
      expect(
        (yield* Effect.flip(
          Effect.asVoid(
            publishing.tool(
              { ...actor, projectId: "sibling" },
              { action: "get", job_id: before.job_id },
            ),
          ),
        )).message,
      ).toBe("NOT_FOUND");
      yield* publishing.tool(actor, {
        action: "replace",
        request_id: uuid(7),
        ...target(before),
        ...time,
        delivery: "assisted",
        post: { ...proposal.post, title: "Updated title" },
      });
      expect((yield* Effect.flip(manage({ action: "approve", ...target(before) }))).message).toBe(
        "STALE_REVISION",
      );
      expect(requests.some((r) => r.path === "dispatch")).toBe(false);
      const updated = (yield* refresh()).jobs[0]!;
      const sent = (yield* manage({ action: "approve", ...target(updated) })).jobs[0]!;
      expect(sent).toMatchObject({ state: "awaiting_member", evidence: "none" });
      expect(Object.keys(requests.find((r) => r.path === "dispatch")!.data).sort()).toEqual([
        "device_id",
        "expected_revision",
        "identity_id",
        "job_id",
      ]);
      expect(JSON.stringify(requests)).not.toMatch(/Local only|Updated title|1970-01|Europe/);
      expect(requests.find((r) => r.path === "bind")?.data.display_name).toBe("Guillermo");
      expect(JSON.stringify(requests.filter((r) => r.path !== "bind"))).not.toContain("Guillermo");
      const reported = (yield* manage({
        action: "report",
        outcome: "member_scheduled",
        ...target(sent),
      })).jobs[0]!;
      expect(reported).toMatchObject({ state: "member_scheduled", evidence: "member" });
      expect((yield* Effect.flip(manage({ ...proposal, request_id: uuid(78) }))).message).toBe(
        "SCHEDULE_CONFLICT",
      );
      expect(
        (yield* Effect.flip(
          Effect.asVoid(
            publishing.tool(actor, { action: "cancel", request_id: uuid(8), ...target(reported) }),
          ),
        )).message,
      ).toBe("INVALID_STATE");
    }).pipe(Effect.provide(live));
  },
);

it.effect("erases a local grant after a confirmed Cloud removal even with no jobs due", () => {
  const { live, harness, controls } = fixture();
  return Effect.gen(function* () {
    const { publishing, connect } = yield* harness;
    yield* connect(true);
    expect(controls.commits).toBe(1);
    controls.confirmName("Guillermo Silva");
    expect(yield* publishing.tool(actor, { action: "list_accounts" })).toMatchObject({
      items: [{ local_label: "Guillermo Silva" }],
    });
    controls.offline = true;
    yield* publishing.reconcile;
    expect(controls.forgotten).toBe(0);
    controls.offline = false;
    controls.removed = true;
    yield* publishing.reconcile;
    expect(controls.forgotten).toBe(1);
    expect(yield* (yield* makeStore).profiles(scope)).toHaveLength(0);
  }).pipe(Effect.provide(live));
});

it.effect(
  "discards an unconfirmed authorization and never sends its name or photo to Cloud",
  () => {
    const { live, harness, controls, requests } = fixture();
    return Effect.gen(function* () {
      const { manage } = yield* harness;
      const prompt = (yield* manage({ action: "authorize", account_id, expected_revision: 1 }))
        .authorization!;
      expect(prompt.display_name).toBe("Guillermo");
      yield* TestClock.adjust("5 minutes");
      const error = yield* Effect.flip(
        manage({
          action: "connect",
          account_id,
          expected_revision: 1,
          authorization_id: prompt.authorization_id,
          label: prompt.display_name,
          connection_kind: "member_api",
        }),
      );
      expect(error.message).toBe("AUTHORIZATION_EXPIRED");
      expect(requests.some((r) => r.path === "bind")).toBe(false);
      expect(controls.commits).toBe(0);
    }).pipe(Effect.provide(live));
  },
);

it.effect(
  "discards an authorization when the binding check fails and locks an offboarded member",
  () => {
    const { live, harness, controls } = fixture();
    return Effect.gen(function* () {
      const { publishing, connect, manage, refresh } = yield* harness;
      controls.unavailableBinding = true;
      expect((yield* Effect.flip(connect(true))).message).toBe("CLOUD_UNAVAILABLE");
      expect((yield* refresh()).accounts[0]).toMatchObject({
        status: "unbound",
        connection_kind: "member_api",
      });
      controls.unavailableBinding = false;
      controls.disabled = true;
      expect((yield* Effect.flip(connect(true))).message).toBe("FORBIDDEN");
      expect(controls.commits).toBe(0);
      controls.disabled = false;
      const grant = (yield* manage({ action: "authorize", account_id, expected_revision: 2 }))
        .authorization!;
      expect((yield* refresh()).authorization).toBeUndefined();
      expect(
        (yield* Effect.flip(
          manage({
            action: "connect",
            account_id,
            expected_revision: 2,
            authorization_id: grant.authorization_id,
            label: "Another member",
            connection_kind: "member_api",
          }),
        )).message,
      ).toBe("AUTHORIZATION_EXPIRED");
      expect(controls.commits).toBe(0);
      yield* manage({
        action: "connect",
        authorization_id: grant.authorization_id,
        account_id,
        expected_revision: 2,
        label: "Guillermo",
        connection_kind: "member_api",
      });
      expect(controls.commits).toBe(1);
      expect(
        (yield* Effect.flip(
          manage({
            action: "connect",
            account_id,
            expected_revision: 2,
            authorization_id: grant.authorization_id,
            label: "Guillermo",
            connection_kind: "member_api",
          }),
        )).message,
      ).toBe("AUTHORIZATION_EXPIRED");
      controls.offboarded = true;
      expect(
        yield* publishing.tool(actor, {
          action: "preview",
          account_id,
          ...time,
          delivery: "automatic",
          post: { kind: "text", text: "A private proposal" },
        }),
      ).toMatchObject({ can_request: false, reason: "REMOVED" });
      controls.resume();
      controls.vaultLocked = true;
      expect((yield* Effect.flip(publishing.reconcile)).message).toBe("KEYRING_LOCKED");
      expect((yield* (yield* makeStore).profiles(scope))[0]!.consent).toBe(false);
      controls.vaultLocked = false;
      yield* publishing.reconcile;
      expect(controls.forgotten).toBe(1);
      expect((yield* refresh()).accounts[0]).toMatchObject({
        status: "needs_consent",
        automatic: [],
      });
    }).pipe(Effect.provide(live));
  },
);

it.effect(
  "keeps an opaque cooldown identity for the same assisted member with a fresh browser session",
  () => {
    const { live, harness, controls, requests } = fixture();
    return Effect.gen(function* () {
      const { connect, manage } = yield* harness;
      const before = (yield* connect()).accounts[0]!;
      yield* manage({ action: "forget", account_id, expected_revision: before.revision });
      controls.replaceSlot();
      const next = { account_id, expected_revision: 1, label: " GUILLERMO " };
      const abandoned = (yield* manage({ action: "prepare", ...next, label: "Different member" }))
        .accounts[0]!;
      const prepared = yield* manage({ action: "prepare", ...next });
      expect(prepared.accounts[0]!.profile_id).not.toBe(abandoned.profile_id);
      expect(prepared.retired_profiles).toContain(abandoned.profile_id);
      const after = (yield* manage({ action: "connect", connection_kind: "assisted", ...next }))
        .accounts[0]!;
      expect(after.profile_id).not.toBe(before.profile_id);
      const ids = requests.filter((r) => r.path === "bind").map((r) => r.data.identity_id);
      expect(ids[1]).toBe(ids[0]);
      expect(JSON.stringify(requests.filter((r) => r.path !== "bind")).toLowerCase()).not.toContain(
        "guillermo",
      );
    }).pipe(Effect.provide(live));
  },
);

it.effect(
  "offers forgotten member windows for erasure on reconnect until Desktop confirms cleanup",
  () => {
    const { live, harness, controls } = fixture();
    return Effect.gen(function* () {
      const { publishing, connect, manage } = yield* harness;
      const profile_id = (yield* connect()).accounts[0]!.profile_id!;
      controls.pause();
      yield* publishing.reconcile;
      const pending = () => Stream.runCollect(publishing.changes(workspace).pipe(Stream.take(1)));
      expect(yield* pending()).toEqual([{ retired: [], close: [profile_id] }]);
      const chatMembers = () =>
        Stream.runCollect(publishing.changes(workspace, true).pipe(Stream.take(1)));
      expect((yield* chatMembers())[0]?.members).toEqual([
        { account_id, display_name: "Guillermo", avatar_base64: null },
      ]);
      controls.removed = true;
      yield* publishing.reconcile;
      expect(yield* pending()).toEqual([{ retired: [profile_id], close: [] }]);
      expect((yield* chatMembers())[0]?.members).toEqual([]);
      yield* manage({ action: "cleared", profile_id });
      expect(yield* pending()).toEqual([{ retired: [], close: [] }]);
    }).pipe(Effect.provide(live));
  },
);

it.effect(
  "rejects truncated images, isolates image handles by requesting chat and preserves images in use",
  () => {
    const { live, harness, requests } = fixture();
    return Effect.gen(function* () {
      const { publishing, manage, connect } = yield* harness;
      yield* connect();
      const file = {
        action: "import",
        mime: "image/png",
        data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=",
      } as const;
      expect((yield* Effect.flip(manage({ ...file, data: "iVBORw0KGgo=" }))).message).toBe(
        "INVALID_IMAGE",
      );
      expect((yield* Effect.flip(manage({ ...file, thread_id: actor.threadId }))).message).toBe(
        "STALE_REVISION",
      );
      yield* publishing.tool(actor, {
        action: "session",
        request_id: uuid(72),
        account_id,
        operation: "reconnect",
      });
      const asset = (yield* manage({ ...file, thread_id: actor.threadId })).assets[0]!;
      const other = { ...actor, threadId: "another-chat" };
      expect(yield* publishing.tool(actor, { action: "list_assets" })).toEqual({
        items: [asset],
        total: 1,
      });
      expect(yield* publishing.tool(other, { action: "list_assets" })).toEqual({
        items: [],
        total: 0,
      });
      const job = { ...proposal, post: { ...proposal.post, cover_asset_id: asset.asset_id } };
      expect((yield* Effect.flip(Effect.asVoid(publishing.tool(other, job)))).message).toBe(
        "ASSET_UNAVAILABLE",
      );
      yield* publishing.tool(actor, job);
      expect(
        (yield* Effect.flip(manage({ action: "remove_asset", asset_id: asset.asset_id }))).message,
      ).toBe("ASSET_IN_USE");
      expect(yield* publishing.asset(workspace, asset.asset_id)).toBe(file.data);
      expect(JSON.stringify(requests)).not.toContain(asset.asset_id);
      expect(JSON.stringify(requests)).not.toContain(file.data);
    }).pipe(Effect.provide(live));
  },
);

it.effect(
  "honours Cloud cooldowns locally and invalidates queued work on pause, resume or removal",
  () => {
    const { live, requests, harness, controls } = fixture();
    return Effect.gen(function* () {
      const { manage, refresh, connect } = yield* harness;
      yield* connect();
      const before = (yield* manage(proposal)).jobs[0]!;
      controls.throttled = true;
      const rejected = yield* Effect.flip(manage({ action: "approve", ...target(before) }));
      expect(rejected).toMatchObject({ message: "RATE_LIMITED", retryAfter: 120 });
      const held = (yield* refresh()).jobs[0]!;
      expect((yield* Effect.flip(manage({ action: "approve", ...target(held) }))).message).toBe(
        "RATE_LIMITED",
      );
      const edited = (yield* manage({
        action: "replace",
        ...target(held),
        request_id: uuid(95),
        post: proposal.post,
        delivery: proposal.delivery,
        run_at: "1970-01-01T01:00:00Z",
        timezone: "UTC",
      })).jobs[0]!;
      expect(edited).toMatchObject({ reason: "RATE_LIMITED", retry_at: held.retry_at });
      expect((yield* Effect.flip(manage({ action: "approve", ...target(edited) }))).message).toBe(
        "RATE_LIMITED",
      );
      expect(requests.filter((r) => r.path === "dispatch")).toHaveLength(1);
      controls.pause();
      const paused = (yield* refresh()).jobs[0]!;
      expect(paused).toMatchObject({ state: "blocked", reason: "ACCOUNT_PAUSED" });
      controls.resume();
      expect((yield* refresh()).jobs[0]!.state).toBe("blocked");
      controls.removed = true;
      const removed = yield* refresh();
      expect(removed.accounts).toHaveLength(0);
      expect(removed.retired_profiles).toHaveLength(1);
      expect(
        (yield* manage({ action: "cancel", request_id: uuid(13), ...target(removed.jobs[0]!) }))
          .jobs[0]!.state,
      ).toBe("cancelled");
    }).pipe(Effect.provide(live));
  },
);

it.effect("runs one approved feed submission only after the timer and matching assignment", () => {
  const { live, harness, controls, requests } = fixture();
  return Effect.gen(function* () {
    const { auto, publishing, refresh } = yield* harness;
    expect((yield* auto).state).toBe("queued");
    yield* publishing.tick;
    expect(requests.some((r) => r.path === "dispatch")).toBe(false);
    yield* TestClock.adjust("1 minute");
    yield* Effect.all([publishing.tick, publishing.tick], { concurrency: 2 });
    expect((yield* refresh()).jobs[0]).toMatchObject({ state: "published", evidence: "provider" });
    expect(controls.attempts).toBe(1);
    expect(requests.filter((r) => r.path === "dispatch")).toHaveLength(1);
  }).pipe(Effect.provide(live));
});

it.effect.each([
  { flag: "offline", reason: "CLOUD_UNAVAILABLE" },
  { flag: "disabled", reason: "ROLE_REVOKED" },
  { flag: "denyOnSend", reason: "ROLE_REVOKED" },
  { flag: "mismatch", reason: "CLOUD_UNAVAILABLE" },
  { flag: "identityMismatch", reason: "IDENTITY_MISMATCH" },
  { flag: "expired", reason: "STALE_REVISION" },
] as const)("stops before submission on $flag", ({ flag, reason }) => {
  const { live, harness, controls } = fixture();
  return Effect.gen(function* () {
    const { auto, publishing, refresh } = yield* harness;
    yield* auto;
    controls[flag] = true;
    yield* TestClock.adjust("1 minute");
    yield* publishing.tick;
    controls[flag] = false;
    yield* publishing.tick;
    expect((yield* refresh()).jobs[0]).toMatchObject({ state: "blocked", reason });
    expect(controls.attempts).toBe(0);
  }).pipe(Effect.provide(live));
});

it.effect(
  "keeps unsigned work locked and marks an overdue schedule missed without catching up",
  () => {
    const { live, harness, controls } = fixture();
    return Effect.gen(function* () {
      const { auto, publishing, refresh } = yield* harness;
      yield* auto;
      controls.active = false;
      yield* TestClock.adjust("1 minute");
      yield* publishing.tick;
      expect((yield* Effect.flip(refresh())).message).toBe("SESSION_EXPIRED");
      controls.active = true;
      yield* TestClock.adjust("16 minutes");
      yield* publishing.tick;
      expect((yield* refresh()).jobs[0]!.state).toBe("missed");
      expect(controls.attempts).toBe(0);
    }).pipe(Effect.provide(live));
  },
);

it.effect.each(["unknown", "crash", "provider429"])(
  "never repeats a claimed submission on %s",
  (outcome) => {
    const { live, harness, controls } = fixture();
    return Effect.gen(function* () {
      const { auto, publishing, refresh, manage } = yield* harness;
      const approved = yield* auto;
      controls.outcome = outcome;
      if (outcome === "crash") {
        const store = yield* makeStore;
        yield* store.claim(scope, (yield* store.jobs(scope))[0]!, uuid(44));
      }
      yield* TestClock.adjust("1 minute");
      yield* publishing.tick;
      yield* publishing.tick;
      const job = (yield* refresh()).jobs[0]!;
      const limited = outcome === "provider429";
      expect(job).toMatchObject(
        limited
          ? { state: "failed", reason: "RATE_LIMITED" }
          : { state: "unverified", reason: "OUTCOME_UNKNOWN" },
      );
      expect(job.job_id).toBe(approved.job_id);
      const retry = {
        action: "retry",
        ...target(job),
        request_id: uuid(18),
        timezone: "UTC",
        run_at: "1970-01-01T02:00:00Z",
      } as const;
      expect((yield* Effect.flip(manage(retry))).message).toBe(
        limited ? "RATE_LIMITED" : "INVALID_STATE",
      );
      if (!limited) {
        const reconciled = (yield* manage({ action: "report", ...target(job), outcome: "absent" }))
          .jobs[0]!;
        expect((yield* manage({ ...retry, ...target(reconciled) })).jobs[0]).toMatchObject({
          state: "awaiting_approval",
          attempt: 2,
        });
      }
      expect(controls.attempts).toBe(outcome === "crash" ? 0 : 1);
    }).pipe(Effect.provide(live));
  },
);
