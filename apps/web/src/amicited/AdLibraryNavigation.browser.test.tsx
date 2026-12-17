import "~/index.css";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import { AppRoot } from "~/AppRoot";
import { getRouter } from "~/router";
import { __setClientSettingsForTests, getClientSettings } from "~/hooks/useSettings";
import { installFakeEnvironment, type FakeDriver } from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/env"), async (original) => ({ ...(await original()), isElectron: true }));

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it.each(["developer", "marketer"] as const)(
  "opens the Ad Library from the native %s sidebar exactly once",
  async (mode) => {
    using storage = new DisposableStack();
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
    using _environment = installFakeEnvironment([]);
    const router = getRouter(createMemoryHistory({ initialEntries: ["/visibility"] }));
    await router.load();
    // AppRoot owns the router.
    await using screen = await render(<AppRoot router={router} />, { router: false });

    const entry = screen.getByRole("link", { name: "Ad Library", exact: true });
    await expect.element(entry).toBeVisible();
    expect(entry.elements()).toHaveLength(1);
    await entry.click();
    expect(router.state.location.pathname).toBe("/ad-library");
    await expect
      .element(screen.getByRole("heading", { name: "Ad Library", exact: true }))
      .toBeVisible();
    await expect
      .element(screen.getByRole("textbox", { name: "Advertiser or website" }))
      .toBeVisible();
    expect(entry.elements()).toHaveLength(1);
  },
);
