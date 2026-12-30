import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  threadWithHistory,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer, Effect, Stream] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
    import("effect/Effect"),
    import("effect/Stream"),
  ]);
  const driver: FakeDriver = {
    ...fakeDriver,
    connect: (entry) =>
      fakeDriver.connect(entry).pipe(
        Effect.map((connection) => ({
          ...connection,
          session: {
            ...connection.session,
            client: new Proxy(connection.session.client, {
              get(target, property, receiver) {
                if (property === "amicited.cloud.subscribeApprovals")
                  return () =>
                    Stream.succeed(
                      ["audit", "other"].map((threadId) => ({
                        requestId: threadId,
                        threadId,
                        title: "Check usage for " + threadId,
                        tool: "get_subscription_usage",
                        free: false,
                        readOnly: true,
                        family: "checks",
                        arguments: {},
                        summaryArguments: {},
                        message: "Check usage?",
                        consequence: "Uses workspace credits.",
                      })),
                    );
                return Reflect.get(target, property, receiver);
              },
            }),
          },
        })),
      ),
  };
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, driver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

function temporaryStorage(entries: readonly (readonly [string, string | null])[]): Disposable {
  const saved = entries.map(([key]) => [key, localStorage.getItem(key)] as const);
  for (const [key, value] of entries)
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  return {
    [Symbol.dispose]() {
      for (const [key, value] of saved)
        if (value === null) localStorage.removeItem(key);
        else localStorage.setItem(key, value);
    },
  };
}

it("tours visibility, website audits and starting a new chat after setup", async () => {
  using _mode = temporaryStorage([
    ["amicited.developer-surface", "marketer"],
    ["amicited:spotlight-seen", null],
    ["amicited:visibility-intro:environment-render:project-render", null],
  ]);
  await page.viewport(1344, 900);
  using _environment = installFakeEnvironment([]);
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  const router = getRouter(createMemoryHistory({ initialEntries: ["/visibility"] }));
  await router.load();
  // AppRoot owns the router.
  await using _app = await render(<AppRoot router={router} />, { router: false });
  // The tour is portaled outside the rendered tree.
  const tour = page.getByRole("dialog");
  await expect.element(tour.getByText("1 of 3")).toBeVisible();
  await tour.getByRole("button", { name: "Maybe later" }).click();
  await expect.element(tour.getByText("2 of 3")).toBeVisible();
  await tour.getByRole("button", { name: "Open Issues" }).click();
  await vi.waitFor(() =>
    expect(router.state.location).toMatchObject({
      pathname: "/issues",
      search: { site: "project-render" },
    }),
  );
  await tour.getByRole("button", { name: "Next" }).click();
  await expect.element(tour.getByText("3 of 3")).toBeVisible();
  await page.getByRole("button", { name: /^New chat in / }).click();
  await expect.element(tour.getByText("3 of 3")).not.toBeInTheDocument();
  expect(localStorage.getItem("amicited:spotlight-seen")).toBe("1");
});

it("keeps the active audit’s cloud decision above the composer independently of timeline rows", async () => {
  using _mode = temporaryStorage([
    ["amicited.developer-surface", "marketer"],
    ["amicited:spotlight-seen", "1"],
    ["amicited:visibility-intro:environment-render:project-render", "issues"],
  ]);
  await page.viewport(1050, 670);
  const audit = threadWithHistory("audit", 12);
  using _environment = installFakeEnvironment([audit]);
  using _registry = { [Symbol.dispose]: () => appAtomRegistry.reset() };
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${audit.id}`] }),
  );
  await router.load();
  // AppRoot owns the router.
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const approval = page.getByRole("region", { name: "Approval for Check usage for audit" });
  await expect.element(approval.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await expect.element(approval.getByRole("button", { name: "Don’t allow" })).toBeVisible();
  expect(approval.element().closest("[data-chat-composer-overlay]")).not.toBeNull();
  await expect.element(page.getByText("2 of 3")).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("region", { name: "Approval for Check usage for other" }))
    .not.toBeInTheDocument();
  await router.navigate({ to: "/visibility" });
  await expect.element(page.getByText("2 of 3")).toBeVisible();
});
