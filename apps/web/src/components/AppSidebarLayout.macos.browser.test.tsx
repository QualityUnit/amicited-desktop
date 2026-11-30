import "../index.css";
import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { AppSidebarLayout } from "./AppSidebarLayout";

vi.mock("../env", async (original) => ({
  ...(await original<typeof import("../env")>()),
  isElectron: true,
}));

it("keeps the collapsed marketer toggle clear of macOS traffic lights in full screen", async () => {
  using _platform = vi.spyOn(navigator, "platform", "get").mockReturnValue("MacIntel");
  const previous = window.desktopBridge;
  using _bridge = {
    [Symbol.dispose]: () => void Object.assign(window, { desktopBridge: previous }),
  };
  // Listeners unsubscribe with a function; other bridge calls resolve to nothing.
  const bridge = new Proxy(
    { getWindowFullscreenState: () => true },
    {
      get: (target, name) =>
        name in target
          ? target[name as keyof typeof target]
          : String(name).startsWith("on")
            ? () => () => {}
            : async () => null,
    },
  );
  Object.assign(window, { desktopBridge: bridge });
  await using _screen = await render(
    <AppSidebarLayout marketer sidebarContent={<p>Domains</p>}>
      <main>Chat</main>
    </AppSidebarLayout>,
  );
  const control = document.querySelector("[data-sidebar-control]")!;
  // Traffic lights slide over the top-left on hover in full screen; 0.75rem would sit under them.
  await expect.poll(() => control.getBoundingClientRect().left).toBeGreaterThanOrEqual(90);
});
