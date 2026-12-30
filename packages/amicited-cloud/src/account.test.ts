import { formatPlanLabel, pluralize } from "./formatting.ts";
import { expect, it, vi } from "vite-plus/test";
import {
  AccountConnections,
  accountSignInEnabled,
  createAccountDomain,
  readAccountDomains,
  readAccountUserinfo,
  readAccountWorkspacePlan,
  readAccountWorkspaces,
} from "./account.ts";
import { detectCountry } from "./tracking.ts";
import type { CloudClient } from "./index.ts";
import type { DomainConnections } from "./domains.ts";
import * as Schema from "effect/Schema";
import { AccountStatus, cloudRpcs } from "./rpc.ts";

const workspaceSearchRpc = cloudRpcs.find(
  (rpc) => rpc._tag === "amicited.account.searchWorkspaces",
)!;
const encodeWorkspaceSearch = Schema.encodeSync(
  Schema.toCodecJson(workspaceSearchRpc.successSchema),
);
const encodeAccountStatus = Schema.encodeSync(Schema.toCodecJson(AccountStatus));

const workspace = (id: string) => ({
  id,
  name: "Personal workspace",
  email: "a@gmail.com",
  userName: "A",
  access: "full" as const,
  plan: "Pro",
  sessionEnded: false,
  attentionCount: 0,
  websites: [],
});
it("keeps the active, linked and known workspaces from a large legacy account", async () => {
  const workspaces = Array.from({ length: 59168 }, (_, i) => ({
    ...workspace(String(i)),
    access: i >= 59146 ? ("full" as const) : ("unknown" as const),
    plan: i >= 59146 ? "Pro" : "Unknown",
  }));
  const read = vi.fn(async () => "connected");
  const workspacePlan = vi.fn(async () => undefined);
  const account = new AccountConnections({
    read: async () => ({ workspaces, currentWorkspaceId: "501" }),
    linkedWorkspaceIds: async () => new Set(["502", "503"]),
    secrets: () => ({ read }),
    domains: () => ({
      metadata: async () => [{ workspaceId: "502", hostname: "site.example", projectId: "site" }],
    }),
    client: () => ({
      call: async () => ({ structuredContent: { workspaces: [] } }),
      status: async () => ({ state: "connected" }),
      accountAccessToken: async () => "fixture",
    }),
    userinfo: async () => ({}),
    accountSignIn: { mcpUrl: "https://flowhunt.test/mcp/amicited", workspacePlan },
  } as unknown as ConstructorParameters<typeof AccountConnections>[0]);
  const status = await account.status();
  expect(status.currentWorkspaceId).toBe("501");
  expect(status.workspaces).toHaveLength(35);
  expect(status.workspaces.slice(0, 2).map((w) => w.name)).toEqual([
    "Personal workspace",
    "Personal workspace (2)",
  ]);
  expect(status.workspaces.find((w) => w.id === "502")).toMatchObject({
    websites: ["site.example"],
    projectIds: ["site"],
  });
  expect(account.workspaceIds()).toContain("503");
  expect(account.workspaceIds()).toContain("59167");
  expect(read).toHaveBeenCalledTimes(1);
  await vi.waitFor(() => expect(workspacePlan).toHaveBeenCalledTimes(35));
});

it("formats confirmed plans", () => {
  expect(formatPlanLabel("unknown", "Pro")).toBe("Pro");
  expect(formatPlanLabel("full", "Paid")).toBe("Unknown");
  expect(formatPlanLabel("full", "Pro")).toBe("Pro");
  expect(formatPlanLabel("full", "Agency")).toBe("Premium");
  expect(pluralize(1, "website")).toBe("1 website");
  expect(pluralize(2, "website")).toBe("2 websites");
  expect(detectCountry("en", "Asia/Calcutta")).toBe("IN");
  expect(detectCountry("en", "Australia/Sydney")).toBe("AU");
});
it.each([
  [undefined, true],
  ["1", true],
  ["0", false],
])("defaults to account-wide sign-in with configuration %j", (value, enabled) => {
  expect(accountSignInEnabled(value)).toBe(enabled);
});

it("reads each workspace's REST websites with the account Bearer token", async () => {
  const fetchDomains = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const workspaceId = new URL(String(url)).searchParams.get("workspace_id");
    return Response.json([
      {
        workspace_id: workspaceId,
        domain_id: `domain-${workspaceId}`,
        domain_name: "www.ACME.example",
        homepage_url: "https://www.acme.example",
        brand_name: workspaceId === "one" ? "Acme" : null,
        crawl_headers: "redacted from picker",
      },
    ]);
  });
  const list = (id: string) =>
    readAccountDomains("token", "https://flowhunt.test", id, fetchDomains);
  expect(await Promise.all([list("one"), list("two")])).toEqual([
    [{ workspaceId: "one", domainId: "domain-one", hostname: "acme.example", brand: "Acme" }],
    [{ workspaceId: "two", domainId: "domain-two", hostname: "acme.example" }],
  ]);
  expect(fetchDomains.mock.calls.map(([url, options]) => [String(url), options?.headers])).toEqual([
    [
      "https://flowhunt.test/v2/amicited/domains?workspace_id=one",
      { Authorization: "Bearer token" },
    ],
    [
      "https://flowhunt.test/v2/amicited/domains?workspace_id=two",
      { Authorization: "Bearer token" },
    ],
  ]);
  fetchDomains.mockResolvedValueOnce(new Response(null, { status: 403 }));
  await expect(list("one")).rejects.toThrow("Could not read");
  fetchDomains.mockResolvedValueOnce(Response.json({ domains: [] }));
  await expect(list("one")).rejects.toThrow();
  fetchDomains.mockResolvedValueOnce(
    Response.json([{ workspace_id: "two", domain_id: "domain-two", domain_name: "acme.example" }]),
  );
  await expect(list("one")).rejects.toThrow("different workspace");
  fetchDomains.mockResolvedValueOnce(Response.json([]));
  await expect(list("one")).resolves.toEqual([]);
});

it("pages saved workspaces when each workspace signs in on its own", async () => {
  const saved = Array.from({ length: 12 }, (_, i) => ({
    ...workspace(`w${i}`),
    name: `Client ${i}`,
  }));
  const account = new AccountConnections({
    read: async () => ({ workspaces: saved, currentWorkspaceId: "w0" }),
  } as unknown as ConstructorParameters<typeof AccountConnections>[0]);
  const first = await account.searchWorkspaces("");
  expect(first.workspaces.map((w) => w.id)).toEqual(saved.slice(0, 10).map((w) => w.id));
  expect(await account.searchWorkspaces("", first.nextCursor)).toEqual({
    workspaces: [
      { id: "w10", name: "Client 10" },
      { id: "w11", name: "Client 11" },
    ],
  });
  expect(await account.searchWorkspaces(" client 1")).toMatchObject({
    workspaces: [{ id: "w1" }, { id: "w10" }, { id: "w11" }],
  });
});

it("reads valid owner email metadata only and preserves it over the workspace search RPC", async () => {
  const rows = [
    { workspace_id: "one", workspace_name: "Acme", owner_email: " owner@example.com " },
    { workspace_id: "two", workspace_name: "Missing" },
    { workspace_id: "three", workspace_name: "Blank", owner_email: " \t" },
    { workspace_id: "four", workspace_name: "Malformed", owner_email: 42 },
    { workspace_id: "five", workspace_name: "Invalid address", owner_email: "unknown" },
  ];
  const workspaces = await readAccountWorkspaces("token", "https://flowhunt.test", {}, async () =>
    Response.json(rows),
  );
  expect(encodeWorkspaceSearch({ workspaces })).toEqual({
    workspaces: [
      { id: "one", name: "Acme", ownerEmail: "owner@example.com" },
      { id: "two", name: "Missing" },
      { id: "three", name: "Blank" },
      { id: "four", name: "Malformed" },
      { id: "five", name: "Invalid address" },
    ],
  });
});

it("selects an authorized worker workspace without a website and rejects stale lookups after sign-out", async () => {
  const initial = workspace("one");
  let saved: import("./account.ts").SavedAccount = {
    workspaces: [initial],
    currentWorkspaceId: initial.id,
  };
  const pending = Promise.withResolvers<Array<{ id: string; name: string }>>();
  const lookup = Promise.withResolvers<void>();
  const catalog = vi.fn(async (_token: string, filter?: { workspaceId?: string }) => {
    if (filter?.workspaceId === "pending") {
      lookup.resolve();
      return pending.promise;
    }
    return filter?.workspaceId === "two" ? [{ id: "two", name: "Team" }] : [];
  });
  let secret: string | undefined = "credential";
  const account = new AccountConnections({
    read: async () => saved,
    write: async (value) => {
      saved = value;
    },
    secrets: () => ({
      read: async () => secret,
      write: async (value) => {
        secret = value;
      },
      clear: async () => {
        secret = undefined;
      },
    }),
    client: (storage) =>
      ({
        status: async () => ({ state: "connected" }),
        accountAccessToken: async () => "account-token",
        call: async () => ({ content: [] }),
        disconnect: async () => {
          await storage.clear();
          return { state: "disconnected" };
        },
        close: async () => {},
      }) as unknown as CloudClient,
    openExternal: async () => {},
    userinfo: async () => ({ email: initial.email, name: initial.userName }),
    domains: () => undefined,
    accountSignIn: {
      mcpUrl: "https://flowhunt.test/mcp/amicited",
      workspaces: catalog,
      listDomains: async () => [],
      workspacePlan: async () => undefined,
    },
  });
  const updated = vi.fn();
  const unsubscribe = account.subscribe(updated);
  try {
    await expect(account.selectWorkspace("missing")).rejects.toThrow("Workspace not available");
    expect(saved.currentWorkspaceId).toBe("one");
    await expect(account.listCloudDomains("two")).resolves.toEqual([]);
    await expect(account.workerWorkspace()).resolves.toEqual({ id: "one", email: initial.email });
    updated.mockClear();
    await expect(account.selectWorkspace("two")).resolves.toMatchObject({
      currentWorkspaceId: "two",
    });
    expect(catalog).toHaveBeenLastCalledWith("account-token", { workspaceId: "two" });
    expect(saved.currentWorkspaceId).toBe("two");
    expect(updated).toHaveBeenCalled();
    await expect(account.workerWorkspace()).resolves.toEqual({ id: "two", email: initial.email });

    const switching = expect(account.selectWorkspace("pending")).rejects.toThrow(
      "Workspace not available",
    );
    await lookup.promise;
    await expect(account.signOut()).resolves.toMatchObject({ state: "signed_out" });
    pending.resolve([{ id: "pending", name: "Old account" }]);
    await switching;
    expect(saved.workspaces).toEqual([]);
    await expect(account.workerWorkspace()).resolves.toBeUndefined();
  } finally {
    unsubscribe();
  }
});

it("reads scoped paid cloud evidence and rejects write tools and free domains", async () => {
  let paid = true;
  let destructive = false;
  const calls: unknown[] = [];
  const options: ConstructorParameters<typeof AccountConnections>[0] = {
    read: async () => ({ workspaces: [{ ...workspace("one"), access: paid ? "full" : "free" }] }),
    write: async () => {},
    secrets: () => ({
      read: async () => "credential",
      write: async () => {},
      clear: async () => {},
    }),
    client: () =>
      ({
        status: async () => ({ state: "connected" }),
        toolPolicy: async () => ({ needsApproval: destructive, destructive }),
        call: async (tool: string, args: unknown) => {
          if (tool === "list_domains")
            return {
              structuredContent: {
                domains: [{ domain_id: "domain", prompt_count: 24, countries: ["DE"] }],
              },
            };
          calls.push({ tool, args });
          return { structuredContent: { answers: ["Cloud answer"] } };
        },
      }) as unknown as CloudClient,
    openExternal: async () => {},
    userinfo: async () => ({ email: "a@gmail.com", name: "A" }),
    domains: () =>
      ({
        metadata: async () => [{ projectId: "project", domainId: "domain", workspaceId: "one" }],
      }) as unknown as DomainConnections,
  };
  const account = new AccountConnections(options);
  const result = await account.cloudEvidence("project", "discovered_results", {
    domain_id: "other",
  });
  expect(result.structuredContent).toEqual({ answers: ["Cloud answer"] });
  expect(calls).toEqual([{ tool: "discovered_results", args: { domain_id: "domain" } }]);
  destructive = true;
  await expect(account.cloudEvidence("project", "write_tool", {})).rejects.toThrow("read-only");
  paid = false;
  const free = new AccountConnections({
    ...options,
    read: async () => ({ workspaces: [{ ...workspace("one"), access: "free" }] }),
  });
  await expect(free.cloudEvidence("project", "discovered_results", {})).rejects.toThrow(
    "paid domain",
  );
  const accountWide = new AccountConnections({
    ...options,
    read: async () => ({ workspaces: [workspace("one")], currentWorkspaceId: "one" }),
    accountSignIn: {
      mcpUrl: "https://flowhunt.test/mcp/amicited",
      workspaces: async () => [],
      listDomains: async () => [],
      workspacePlan: async () => undefined,
    },
  });
  await expect(accountWide.cloudSummary("project")).resolves.toMatchObject({
    domainId: "domain",
    promptCount: 24,
    countries: ["DE"],
  });
});
it("signs in once for every workspace and keeps that sign-in until sign-out", async () => {
  const catalog = [
    { workspace_id: "one", workspace_name: "Acme", role: "O", owner_email: "owner@acme.com" },
    { workspace_id: "two", workspace_name: "Side project", role: "G" },
    { workspace_id: "three", workspace_name: "Far client", role: "A" },
    { workspace_id: "four", workspace_name: "Far away", role: "A", owner_email: "owner@far.test" },
    { workspace_id: "five", workspace_name: "Another member workspace", role: "M" },
    ...Array.from({ length: 9 }, (_, i) => ({
      workspace_id: `far-${i}`,
      workspace_name: `Far team ${i}`,
      role: "M",
    })),
  ];
  const requests: unknown[] = [];
  let adminPlan = "E";
  let secondWorkspaceRole = "guest";
  const listWorkspaces = vi.fn();
  const stored = new Map<string, string>();
  const targets: Array<{ endpoint?: string; account?: boolean }> = [];
  const first = { ...workspace("one"), name: "Acme" };
  stored.set("one", "old workspace credential");
  let saved: import("./account.ts").SavedAccount = {
    workspaces: [first],
    currentWorkspaceId: "one",
  };
  const localWebsite = {
    projectId: "local-project",
    hostname: "acme.example",
    brand: "Acme",
    connectionRef: "local-project",
    workspaceId: "one",
  };
  const fartherWebsite = { ...localWebsite, projectId: "far", workspaceId: "three" };
  const delayedSearch = Promise.withResolvers<Response>();
  const searchStarted = Promise.withResolvers<void>();
  let finished!: () => void;
  const signedIn = new Promise<void>((resolve) => (finished = resolve));
  const options: ConstructorParameters<typeof AccountConnections>[0] = {
    read: async () => saved,
    write: async (value) => {
      saved = value;
      if (value.workspaces.some((w) => w.id === "one" && w.plan === "Trial")) finished();
    },
    secrets: (id) => ({
      read: async () => stored.get(id),
      write: async (value) => void stored.set(id, value),
      clear: async () => void stored.delete(id),
    }),
    client: (secrets, _open, _rejected, target) => {
      targets.push(target);
      return {
        connectOAuth: async () => {
          await secrets.write(JSON.stringify({ tokens: { access_token: "token" } }));
          return { state: "connected" };
        },
        connectionSnapshot: () => ({ state: "connected", access: "full" }),
        status: async () => ({ state: "connected" }),
        accountAccessToken: async () => JSON.parse((await secrets.read())!).tokens.access_token,
        call: async (tool: string) => {
          if (!(await secrets.read())) throw new Error("Authentication required");
          if (tool === "list_workspaces") listWorkspaces(target.endpoint);
          return {
            structuredContent: {
              workspaces: [
                { workspace_id: "one", plan: "trial", access: "full" },
                { workspace_id: "two", plan: "starter", access: "free", role: secondWorkspaceRole },
                { workspace_id: "three", plan: null, access: "free" },
                { workspace_id: "five", plan: "pro", access: "full" },
              ],
            },
          };
        },
        close: async () => {},
        disconnect: async () => {
          await secrets.clear();
          return { state: "disconnected" };
        },
      } as unknown as CloudClient;
    },
    openExternal: async () => {},
    userinfo: async () => ({
      email: "a@acme.com",
      name: "A",
      avatarUrl: "https://cdn.test/a.png",
    }),
    domains: () =>
      ({ metadata: async () => [localWebsite, fartherWebsite] }) as unknown as DomainConnections,
    accountSignIn: {
      mcpUrl: "https://flowhunt.test/mcp/amicited",
      workspaces: (token, filter) =>
        readAccountWorkspaces(token, "https://flowhunt.test", filter, async (_url, options) => {
          expect(options?.headers).toMatchObject({ Authorization: "Bearer token" });
          const body = JSON.parse(String(options?.body)) as {
            name?: string;
            workspace_id?: string;
            limit: number;
            pagination?: { sorting_key_value: string; scroll_id: string };
          };
          requests.push(body);
          if (body.name === "Delayed") {
            searchStarted.resolve();
            return delayedSearch.promise;
          }
          // The first page stops at two here, so "three" and "four" need a lookup or search.
          if (!body.name && !body.workspace_id) return Response.json(catalog.slice(0, 2));
          const key = (w: (typeof catalog)[number]) => `${w.workspace_name}\0${w.workspace_id}`;
          const after = body.pagination
            ? `${body.pagination.sorting_key_value}\0${body.pagination.scroll_id}`
            : "";
          return Response.json(
            catalog
              .filter(
                (w) =>
                  (!body.name || w.workspace_name.includes(body.name)) &&
                  (!body.workspace_id || w.workspace_id === body.workspace_id) &&
                  key(w) > after,
              )
              .toSorted((a, b) => key(a).localeCompare(key(b)))
              .slice(0, body.limit),
          );
        }),
      listDomains: async (token, workspaceId) => {
        expect(token).toBe("token");
        return [{ workspaceId, hostname: "cloud.example" }];
      },
      workspacePlan: (token, id) =>
        readAccountWorkspacePlan(token, "https://flowhunt.test", id, async (url, init) => {
          expect(String(url)).toBe(
            "https://flowhunt.test/v2/billing/plans/me?workspace_id=four&product=M",
          );
          expect(init?.headers).toEqual({ Authorization: "Bearer token" });
          return Response.json({ subscription_plans: { M: adminPlan, A: "S" } });
        }),
    },
  };
  const account = new AccountConnections(options);
  expect((await account.status()).state).toBe("session_ended");
  await account.addWorkspace();
  await signedIn;
  const status = await account.status();
  expect(status.state).toBe("signed_in");
  expect(status.workspaces.map((w) => [w.id, w.name])).toEqual([
    ["one", "Acme"],
    ["two", "Side project"],
    ["three", "Far client"],
  ]);
  expect(status.workspaces.map((w) => w.canCreateDomains)).toEqual([true, false, true]);
  expect(status.workspaces.map((w) => w.plan)).toEqual(["Trial", "Starter", "Free"]);
  expect(status.workspaces[0]).toMatchObject({
    id: "one",
    email: "a@acme.com",
    ownerEmail: "owner@acme.com",
    websites: ["acme.example"],
    avatarUrl: "https://cdn.test/a.png",
  });
  expect(encodeAccountStatus(status)).toMatchObject({
    workspaces: [{ ownerEmail: "owner@acme.com" }, {}, {}],
  });
  expect(localWebsite.workspaceId).toBe("one");
  expect(await account.listCloudDomains("two")).toEqual([
    { workspaceId: "two", hostname: "cloud.example" },
  ]);
  secondWorkspaceRole = "admin";
  await account.listCloudDomains("two", true);
  expect((await account.status()).workspaces.find((w) => w.id === "two")?.canCreateDomains).toBe(
    true,
  );
  listWorkspaces.mockClear();
  const unchanged = saved;
  await Promise.all([
    account.listCloudDomains("two", true),
    account.listCloudDomains("one", true),
    account.listCloudDomains("two", true),
  ]);
  expect(listWorkspaces.mock.calls).toEqual([["https://flowhunt.test/mcp/amicited/one"]]);
  expect(saved).toBe(unchanged);
  expect((await account.status()).currentWorkspaceId).toBe("one");
  expect([...stored.keys()]).toEqual(["one", "account"]);
  // Only the current workspace gets a live MCP check; the others share its account token.
  expect(targets).toEqual([
    { endpoint: "https://flowhunt.test/mcp/amicited/one", account: true },
    { endpoint: "https://flowhunt.test/mcp/amicited", account: true },
    { endpoint: "https://flowhunt.test/mcp/amicited/one", account: true },
  ]);
  const farPage = await account.searchWorkspaces(" Far ");
  expect(farPage.workspaces).toHaveLength(10);
  expect(farPage.workspaces.slice(0, 3)).toEqual([
    { id: "four", name: "Far away", canCreateDomains: true, ownerEmail: "owner@far.test" },
    { id: "three", name: "Far client", canCreateDomains: true },
    { id: "far-0", name: "Far team 0", canCreateDomains: false },
  ]);
  expect(await account.searchWorkspaces(" Far ", farPage.nextCursor)).toEqual({
    workspaces: [{ id: "far-8", name: "Far team 8", canCreateDomains: false }],
  });
  // A workspace found by search joins the account without changing the default one.
  expect(await account.listCloudDomains("four")).toEqual([
    { workspaceId: "four", hostname: "cloud.example" },
  ]);
  const opened = await account.status();
  expect(opened.currentWorkspaceId).toBe("one");
  expect(opened.workspaces.map((w) => w.id)).toEqual(["one", "two", "three", "four"]);
  expect(opened.workspaces.at(-1)).toMatchObject({
    email: "a@acme.com",
    ownerEmail: "owner@far.test",
    plan: "Enterprise",
    access: "full",
    avatarUrl: "https://cdn.test/a.png",
  });
  await expect(account.listCloudDomains("missing")).rejects.toThrow("Workspace not available");
  expect(requests).toEqual([
    { limit: 10 },
    { limit: 10, workspace_id: "three" },
    { limit: 11, name: "Far" },
    {
      limit: 11,
      name: "Far",
      pagination: { sorting_key_value: "Far team 7", scroll_id: "far-7" },
    },
    { limit: 10, workspace_id: "four" },
    { limit: 10, workspace_id: "missing" },
  ]);
  const beforeSearch = saved;
  catalog[0] = { ...catalog[0]!, owner_email: "new-owner@acme.com" };
  await expect(account.searchWorkspaces("Acme")).resolves.toEqual({
    workspaces: [
      { id: "one", name: "Acme", canCreateDomains: true, ownerEmail: "new-owner@acme.com" },
    ],
  });
  expect(saved).toBe(beforeSearch);
  const reopened = new AccountConnections({
    ...options,
    read: async () => ({
      ...saved,
      workspaces: saved.workspaces.map((w) =>
        w.id === "four" ? { ...w, plan: "Paid", access: "full" } : w,
      ),
    }),
    write: async () => {},
  });
  const refreshed = new Promise<void>((resolve) => {
    const unsubscribe = reopened.subscribe(() => {
      unsubscribe();
      resolve();
    });
  });
  await reopened.status();
  await refreshed;
  expect((await reopened.status()).workspaces.at(-1)?.plan).toBe("Enterprise");
  expect((await reopened.status()).workspaces.at(-1)?.ownerEmail).toBe("owner@far.test");
  adminPlan = "S";
  await account.listCloudDomains("four", true);
  await account.listCloudDomains("five");
  expect((await account.status()).workspaces.slice(-2)).toMatchObject([
    { id: "four", plan: "Starter", access: "free" },
    { id: "five", plan: "Pro", access: "full" },
  ]);
  account.client("two");
  const changed = Promise.withResolvers<void>();
  const off = account.subscribe(() => changed.resolve());
  account.changed();
  await changed.promise;
  off();
  expect((await account.status()).workspaces.find((w) => w.id === "two")).toMatchObject({
    plan: "Starter",
    access: "free",
  });
  await account.removeWorkspace("one");
  expect(stored.has("account")).toBe(true);
  expect((await account.status()).currentWorkspaceId).toBe("two");
  await account.removeWorkspace("three");
  await account.removeWorkspace("four");
  await account.removeWorkspace("five");
  expect(stored.has("account")).toBe(true);
  const previousAccountSearch = account.searchWorkspaces("Delayed");
  await searchStarted.promise;
  expect((await account.removeWorkspace("two")).state).toBe("signed_out");
  delayedSearch.resolve(Response.json([{ ...catalog[0], workspace_name: "Delayed" }]));
  await expect(previousAccountSearch).resolves.toEqual({ workspaces: [] });
  expect(stored.has("account")).toBe(false);
  expect(targets.at(-1)).toEqual({ endpoint: "https://flowhunt.test/mcp/amicited", account: true });
});

it("uses the active cloud catalog to link by ID and rejects creation at plan capacity", async () => {
  const ws = { ...workspace("one"), plan: "Trial" };
  const listDomains = vi.fn(async () => [
    { workspaceId: "one", hostname: "existing.example", domainId: "existing-id" },
  ]);
  const createDomain = vi.fn(async () => ({
    workspace_id: "one",
    domain_name: "new.example",
    domain_id: "new-id",
  }));
  const opts: ConstructorParameters<typeof AccountConnections>[0] = {
    read: async () => ({ workspaces: [ws], currentWorkspaceId: ws.id }),
    write: async () => {},
    secrets: () => ({
      read: async () => "connected",
      write: async () => {},
      clear: async () => {},
    }),
    client: () =>
      ({
        status: async () => ({ state: "connected" }),
        accountAccessToken: async () => "token",
        call: async () => ({ content: [] }),
      }) as unknown as CloudClient,
    openExternal: async () => {},
    userinfo: async () => ({ email: "a@example.com", name: "A" }),
    domains: () => undefined,
    accountSignIn: {
      mcpUrl: "https://flowhunt.test/mcp/amicited",
      workspaces: async () => [],
      listDomains,
      createDomain,
      workspacePlan: async () => undefined,
    },
  };
  const account = new AccountConnections(opts);
  await account.status();
  await expect(
    account.resolveCloudDomain("one", "existing.example", "Brand", "existing-id"),
  ).resolves.toBe("existing-id");
  await expect(
    account.resolveCloudDomain("one", "existing.example", "Brand", "other-id"),
  ).rejects.toThrow("no longer available");
  await expect(account.resolveCloudDomain("one", "new.example", "Brand")).rejects.toThrow(
    "plan has no room",
  );
  expect(createDomain).not.toHaveBeenCalled();
  listDomains.mockResolvedValueOnce([]);
  await expect(account.resolveCloudDomain("one", "new.example", "Brand")).resolves.toBe("new-id");
  expect(createDomain).toHaveBeenCalledExactlyOnceWith(
    "token",
    "one",
    "new.example",
    "Brand",
    false,
  );
  const free = new AccountConnections({
    ...opts,
    read: async () => ({
      workspaces: [{ ...ws, plan: "Free", access: "free" }],
      currentWorkspaceId: ws.id,
    }),
  });
  await free.status();
  listDomains.mockResolvedValueOnce([]);
  await expect(
    free.resolveCloudDomain("one", "first.example", "First", undefined, "desktop"),
  ).resolves.toBeUndefined();
  await expect(
    free.resolveCloudDomain("one", "second.example", "Second", undefined, "desktop"),
  ).rejects.toThrow("plan has no room");
  expect(createDomain).toHaveBeenCalledTimes(1);
});

it("posts a new domain to the workspace and translates an authoritative quota rejection", async () => {
  const fetchDomains = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 402 }));
  await expect(
    createAccountDomain(
      "token",
      "https://flowhunt.test",
      "one",
      "new.example",
      "Brand",
      true,
      fetchDomains,
    ),
  ).rejects.toThrow("plan has no room");
  const [url, options] = fetchDomains.mock.calls[0]!;
  expect(String(url)).toBe("https://flowhunt.test/v2/amicited/domains?workspace_id=one");
  expect(options).toMatchObject({ method: "POST", headers: { Authorization: "Bearer token" } });
  expect(JSON.parse(String(options?.body))).toEqual({
    homepage_url: "https://new.example",
    brand_name: "Brand",
    visibility_only: true,
  });
});

it("reads the avatar from /me and signs in without it when /me refuses the token", async () => {
  const user = { email: "a@acme.com", name: "A" };
  const respond =
    (me: Response): typeof fetch =>
    async (url) =>
      String(url).endsWith("/v2/auth/me") ? me : Response.json(user);
  const endpoint = "https://flowhunt.test/v2/auth/oauth/userinfo";
  expect(
    await readAccountUserinfo(
      "token",
      endpoint,
      respond(Response.json({ avatar_url: "https://cdn.test/a.png" })),
    ),
  ).toEqual({ ...user, avatarUrl: "https://cdn.test/a.png" });
  expect(
    await readAccountUserinfo("token", endpoint, respond(new Response(null, { status: 401 }))),
  ).toEqual(user);
  expect(
    await readAccountUserinfo(
      "token",
      endpoint,
      respond(Response.json({ avatar_url: "javascript:alert(1)" })),
    ),
  ).toEqual(user);
});
it("keeps a new sign-in when the ended session fails late, and checks an ended session once", async () => {
  const stored = new Map([["account", JSON.stringify({ tokens: { access_token: "dead" } })]]);
  let saved: import("./account.ts").SavedAccount = {
    workspaces: [workspace("one")],
    currentWorkspaceId: "one",
  };
  const rejections: Array<() => void> = [];
  let deadChecks = 0;
  const account = new AccountConnections({
    read: async () => saved,
    write: async (value) => void (saved = value),
    secrets: (id) => ({
      read: async () => stored.get(id),
      write: async (value) => void stored.set(id, value),
      clear: async () => void stored.delete(id),
    }),
    client: (secrets, _open, rejected) => {
      rejections.push(rejected);
      return {
        connectOAuth: async () => {
          await secrets.write(JSON.stringify({ tokens: { access_token: "fresh" } }));
          return { state: "connected" };
        },
        status: async () => {
          if (!(await secrets.read())?.includes("dead")) return { state: "connected" };
          // The cap ends the loop this test guards against, so a regression fails instead of hanging.
          if (++deadChecks < 20) rejected();
          return { state: "error" };
        },
        accountAccessToken: async () => "fresh",
        call: async () => ({ structuredContent: { workspaces: [] } }),
        close: async () => {},
      } as unknown as CloudClient;
    },
    openExternal: async () => {},
    userinfo: async () => ({ email: "a@acme.com", name: "A" }),
    domains: () => undefined,
    accountSignIn: {
      mcpUrl: "https://flowhunt.test/mcp/amicited",
      workspaces: async () => [{ id: "one", name: "Acme" }],
      listDomains: async () => [],
      workspacePlan: async () => undefined,
    },
  });
  // The app re-reads status on every change, as the account RPC stream does.
  const reads = new Set<Promise<unknown>>();
  const settle = async () => {
    for (const read of reads) await read;
  };
  account.subscribe(() => void reads.add(account.status()));
  expect((await account.status()).state).toBe("session_ended");
  await settle();
  expect(deadChecks).toBe(1);

  const old = [...rejections];
  const signedIn = new Promise<void>((resolve) => {
    account.subscribe(() => {
      if (stored.get("account")?.includes("fresh")) resolve();
    });
  });
  await account.addWorkspace();
  await signedIn;
  await settle();
  expect((await account.status()).state).toBe("signed_in");

  for (const reject of old) reject();
  await settle();
  expect((await account.status()).state).toBe("signed_in");
});
