import "~/index.css";
import type { AccountStatus } from "@amicited/cloud-client/rpc";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { getRouter } from "~/router";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { installFakeEnvironment, type FakeDriver } from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";

type Account = typeof AccountStatus.Type;
const controls = vi.hoisted(() => ({
  account: undefined as { current: Account | null; events: EventTarget } | undefined,
  start: vi.fn(),
  poll: vi.fn(),
}));

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer, Effect, Stream] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
    import("effect/Effect"),
    import("effect/Stream"),
  ]);
  return {
    ...actual,
    layer: Layer.succeed(actual.ConnectionDriver, {
      ...fakeDriver,
      connect: (entry) =>
        fakeDriver.connect(entry).pipe(
          Effect.map((connection) => {
            const account = controls.account;
            if (!account) return connection;
            return {
              ...connection,
              session: {
                ...connection.session,
                client: new Proxy(connection.session.client, {
                  get(target, property, receiver) {
                    if (property === "amicited.account.subscribe") {
                      return () =>
                        Stream.concat(
                          account.current ? Stream.succeed(account.current) : Stream.empty,
                          Stream.fromEventListener<CustomEvent<Account>>(
                            account.events,
                            "account",
                          ).pipe(Stream.map(({ detail }) => detail)),
                        );
                    }
                    if (property === "amicited.domains.listCloud") {
                      return ({ workspaceId }: { workspaceId: string }) =>
                        Effect.succeed({
                          total: 2,
                          websites: [
                            { workspaceId, domainId, hostname: "first.example" },
                            { workspaceId, domainId: otherDomainId, hostname: "other.example" },
                          ],
                        });
                    }
                    if (property === "amicited.adLibrary.poll") {
                      return (input: { searchId: string }) => {
                        controls.poll(input);
                        return Effect.succeed({
                          search_id: input.searchId,
                          state: "complete",
                          query: "Linked",
                          ads: [],
                          sources: [],
                        });
                      };
                    }
                    if (property === "amicited.adLibrary.start") {
                      return (input: unknown) => {
                        controls.start(input);
                        return Effect.succeed({
                          search_id: "2376140c-09f5-4fad-9178-16a9e3959997",
                          state: "complete",
                          query: "Airbnb",
                          ads: [],
                          sources: [],
                        });
                      };
                    }
                    return Reflect.get(target, property, receiver);
                  },
                }),
              },
            };
          }),
        ),
    }),
  };
});

vi.mock(import("~/env"), async (original) => ({ ...(await original()), isElectron: true }));

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

const domainId = "8c139160-4881-4c0f-b7a1-59ac9d3ca0c9";
const otherDomainId = "f8132501-1db2-4595-87fa-196811a93538";
const workspace = {
  id: "e631337e-5d91-4ff4-ae94-0276abba7c65",
  name: "Acme",
  email: "test@acme.com",
  userName: "Test",
  plan: "free",
  access: "free",
  sessionEnded: false,
  attentionCount: 0,
  websites: [],
} satisfies Account["workspaces"][number];
const signedIn: Account = {
  state: "signed_in",
  currentWorkspaceId: workspace.id,
  signingIn: false,
  workspaces: [workspace],
};
const signedOut: Account = { state: "signed_out", signingIn: false, workspaces: [] };

async function installSession(mode: "developer" | "marketer", initial: Account | null) {
  const storage = new DisposableStack();
  try {
    for (const [key, value] of [
      ["amicited.developer-surface", mode],
      ["amicited:spotlight-seen", "1"],
    ] as const) {
      const previous = localStorage.getItem(key);
      localStorage.setItem(key, value);
      storage.defer(() =>
        previous === null ? localStorage.removeItem(key) : localStorage.setItem(key, previous),
      );
    }
    const previousSettings = getClientSettings();
    storage.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    await page.viewport(1344, 900);
    const account = { current: initial, events: new EventTarget() };
    controls.account = account;
    controls.start.mockClear();
    controls.poll.mockClear();
    storage.defer(() => {
      controls.account = undefined;
    });
    storage.use(installFakeEnvironment([]));
    storage.defer(() => appAtomRegistry.reset());
    return {
      setAccount: (next: Account) =>
        act(() => {
          account.current = next;
          account.events.dispatchEvent(new CustomEvent("account", { detail: next }));
        }),
      [Symbol.dispose]: () => storage.dispose(),
    };
  } catch (error) {
    storage.dispose();
    throw error;
  }
}

it.each(["developer", "marketer"] as const)(
  "opens Ad Library from the signed-in %s sidebar and clears results on workspace switch and logout",
  async (mode) => {
    using session = await installSession(mode, signedIn);
    const router = getRouter(createMemoryHistory({ initialEntries: ["/visibility"] }));
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });

    const entry = screen.getByRole("link", { name: "Ad Library", exact: true });
    await expect.element(entry).toBeVisible();
    expect(entry.elements()).toHaveLength(1);
    await entry.click();
    expect(router.state.location.pathname).toBe("/ad-library");
    await expect
      .element(screen.getByRole("heading", { name: "Ad Library", exact: true }))
      .toBeVisible();
    const query = screen.getByRole("textbox", { name: "Advertiser or website" });
    await query.fill("Airbnb");
    await screen.getByRole("button", { name: "Search ads" }).click();
    const results = screen.getByRole("heading", { name: "Results for Airbnb" });
    await expect.element(results).toBeVisible();
    expect(controls.start).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      domainId,
      query: "Airbnb",
      requestId: expect.any(String),
    });

    await screen.getByRole("combobox", { name: "Website", exact: true }).click();
    await page.getByRole("option", { name: "other.example" }).click();
    await expect.element(query).toHaveValue("");
    await expect.element(results).not.toBeInTheDocument();
    await query.fill("Airbnb");
    await screen.getByRole("button", { name: "Search ads" }).click();
    await expect.element(results).toBeVisible();
    expect(controls.start).toHaveBeenLastCalledWith(
      expect.objectContaining({ domainId: otherDomainId }),
    );

    const otherWorkspace = {
      ...workspace,
      id: "9ac8ef19-a57d-421f-8302-aa814eff80af",
      name: "Contoso",
    };
    await session.setAccount({
      ...signedIn,
      currentWorkspaceId: otherWorkspace.id,
      workspaces: [workspace, otherWorkspace],
    });
    await expect.element(query).toHaveValue("");
    await expect.element(results).not.toBeInTheDocument();
    await query.fill("Airbnb");
    await screen.getByRole("button", { name: "Search ads" }).click();
    await expect.element(results).toBeVisible();
    expect(controls.start).toHaveBeenLastCalledWith({
      workspaceId: otherWorkspace.id,
      domainId,
      query: "Airbnb",
      requestId: expect.any(String),
    });

    await session.setAccount(signedOut);
    await expect
      .element(screen.getByRole("heading", { name: "Welcome to AmICited" }))
      .toBeVisible();
    await expect.element(entry).not.toBeInTheDocument();
    await expect.element(results).not.toBeInTheDocument();

    await session.setAccount(signedIn);
    await expect.element(query).toHaveValue("");
    await expect.element(results).not.toBeInTheDocument();
  },
);

const blockedStates: ReadonlyArray<{ label: string; account: Account | null; heading: string }> = [
  { label: "loading", account: null, heading: "Connecting to your AmICited account…" },
  { label: "signed out", account: signedOut, heading: "Welcome to AmICited" },
  {
    label: "expired login",
    account: { ...signedIn, state: "session_ended" },
    heading: "Sign in again",
  },
  {
    label: "expired workspace",
    account: { ...signedIn, workspaces: [{ ...workspace, sessionEnded: true }] },
    heading: "Sign in again",
  },
  {
    label: "missing workspace",
    account: { ...signedIn, workspaces: [] },
    heading: "Welcome to AmICited",
  },
  {
    label: "no workspace selected",
    account: { ...signedOut, state: "signed_in" },
    heading: "Welcome to AmICited",
  },
];

it.each(
  blockedStates.flatMap((state) =>
    (["developer", "marketer"] as const).map((mode) => ({ ...state, mode })),
  ),
)(
  "shows account entry and hides Ad Library from the $mode route and menu when $label",
  async ({ mode, account, heading }) => {
    using _session = await installSession(mode, account);
    const router = getRouter(createMemoryHistory({ initialEntries: ["/ad-library"] }));
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });
    if (account) {
      await expect.element(screen.getByRole("heading", { name: heading })).toBeVisible();
      await expect
        .element(screen.getByRole("button", { name: "Continue with AmICited" }))
        .toBeVisible();
    } else {
      await expect.element(screen.getByText(heading)).toBeVisible();
    }
    await expect.element(screen.getByText("Ad Library", { exact: true })).not.toBeInTheDocument();
    await expect
      .element(screen.getByRole("button", { name: "Search ads" }))
      .not.toBeInTheDocument();
    const entry = screen.getByRole("link", { name: "Ad Library", exact: true });
    await expect.element(entry).not.toBeInTheDocument();
    expect(router.state.location.pathname).toBe("/ad-library");
    await act(() => router.navigate({ to: "/visibility" }));
    await expect.element(entry).not.toBeInTheDocument();
    expect(controls.start).not.toHaveBeenCalled();
  },
);

it.each(["developer", "marketer"] as const)(
  "opens a worker result under the linked website in %s mode",
  async (mode) => {
    using _session = await installSession(mode, signedIn);
    const searchId = "2376140c-09f5-4fad-9178-16a9e3959997";
    const router = getRouter(
      createMemoryHistory({
        initialEntries: [`/ad-library?search=${searchId}&domainId=${otherDomainId}`],
      }),
    );
    await router.load();
    await using screen = await render(<AppRoot router={router} />, { router: false });
    await expect.element(screen.getByRole("heading", { name: "Results for Linked" })).toBeVisible();
    expect(controls.poll).toHaveBeenCalledExactlyOnceWith({
      workspaceId: workspace.id,
      domainId: otherDomainId,
      searchId,
    });
    expect(controls.start).not.toHaveBeenCalled();
  },
);
