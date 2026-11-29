import "~/index.css";
import { createMemoryHistory } from "@tanstack/react-router";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { AppRoot } from "~/AppRoot";
import "~/components/ChatView";
import { getRouter } from "~/router";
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

vi.mock(import("~/rpc/requestLatencyState"), async (original) => ({
  ...(await original()),
  trackRpcRequestSent: () => {},
}));

it("runs a website audit in Issues on a free workspace without a cloud connection", async () => {
  const key = "amicited.developer-surface";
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
