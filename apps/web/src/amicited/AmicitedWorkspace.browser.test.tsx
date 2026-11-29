import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  type FakeDriver,
} from "../../test/fakeEnvironment";
import { render } from "../../test/render";

vi.mock("../../../../packages/client-runtime/src/connection/driver.ts", async (importOriginal) => {
  const [actual, { fakeDriver }, Layer] = await Promise.all([
    importOriginal<{ readonly ConnectionDriver: Context.Key<unknown, FakeDriver> }>(),
    import("../../test/fakeEnvironment"),
    import("effect/Layer"),
  ]);
  return { ...actual, layer: Layer.succeed(actual.ConnectionDriver, fakeDriver) };
});

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("opens the developer workspace when switching from marketer settings", async () => {
  const key = "amicited.workspace-mode";
  const previous = localStorage.getItem(key);
  localStorage.setItem(key, "marketer");
  using _mode = {
    [Symbol.dispose]() {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    },
  };
  using _environment = installFakeEnvironment([], undefined, { missingProjectDefaults: true });
  using _draft = {
    [Symbol.dispose]() {
      useComposerDraftStore
        .getState()
        .clearProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID));
    },
  };
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(createMemoryHistory({ initialEntries: ["/settings/general"] }));
  await router.load();
  // AppRoot owns the router.
  await using app = await render(<AppRoot router={router} />, { router: false });
  await app.getByRole("switch", { name: "Developer features" }).click();
  await expect.element(app.getByTestId("composer-editor")).toBeVisible();
  expect(router.state.location.pathname).toMatch(/^\/draft\//);
});

it("runs a website audit in Issues on a free workspace without a cloud connection", async () => {
  const key = "amicited.workspace-mode";
  const previous = localStorage.getItem(key);
  localStorage.setItem(key, "marketer");
  using _mode = {
    [Symbol.dispose]() {
      if (previous === null) localStorage.removeItem(key);
      else localStorage.setItem(key, previous);
    },
  };
  using _environment = installFakeEnvironment([]);
  const router = getRouter(createMemoryHistory({ initialEntries: ["/issues"] }));
  await router.load();
  // AppRoot owns the router.
  await using app = await render(<AppRoot router={router} />, { router: false });
  await app.getByRole("button", { name: "Run local audit" }).click();
  await expect.element(app.getByText("78/100")).toBeVisible();
});
