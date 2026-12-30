import { useSyncExternalStore } from "react";
import { expect, it, vi } from "vite-plus/test";
import { render, stubGlobal } from "../../test/render";
import { VisibilityNotifications } from "./VisibilityNotifications";

const state = vi.hoisted(() => ({ resolved: false, listeners: new Set<() => void>() }));
vi.mock("../hooks/useSettings", () => ({
  useClientSettings: (select: (settings: object) => unknown) =>
    select({ notificationMode: "notifications", inAppNotificationsEnabled: false }),
}));
vi.mock("./amicitedConnections", () => ({
  useConnections: () => ({ loaded: true, snapshot: { connections: [] } }),
}));
vi.mock("./amicitedTracking", () => ({
  useTracking: () => {
    const resolved = useSyncExternalStore(
      (listener) => {
        state.listeners.add(listener);
        return () => state.listeners.delete(listener);
      },
      () => state.resolved,
    );
    const domains = [{ projectId: "one" }, { projectId: "two" }];
    return {
      loaded: true,
      snapshot: {
        usage: { domains },
        sync: resolved ? [{ projectId: "one", visibleAnswerAt: "2026-12-29T10:00:00Z" }] : [],
        configs: domains.map((d) => ({
          ...d,
          engines: ["chatgpt"],
          prompts: [{ id: "p", text: "private prompt", enabled: true }],
        })),
        runs: domains.map((d) => ({
          ...d,
          status: "running",
          answers: [
            {
              engine: "chatgpt",
              prompt: "private prompt",
              promptId: "p",
              status: resolved ? "answered" : "needs_sign_in",
            },
          ],
        })),
      },
    };
  },
}));

it("sends a single private notification per sign-in, opens the right app and clears it on recovery", async () => {
  state.listeners.clear();
  state.resolved = false;
  const sent: TestNotice[] = [];
  class TestNotice {
    static permission = "granted";
    readonly close = vi.fn();
    onclick?: () => void;
    constructor(
      readonly title: string,
      readonly options: NotificationOptions,
    ) {
      sent.push(this);
    }
  }
  using _notifications = stubGlobal("Notification", TestNotice);
  using _background = vi.spyOn(document, "hasFocus").mockReturnValue(false);
  using _focus = vi.spyOn(window, "focus").mockImplementation(() => undefined);
  await using screen = await render(<VisibilityNotifications />, { router: "/" });
  await screen.rerender(<VisibilityNotifications />);
  expect(sent).toHaveLength(1);
  expect(sent[0]!.title).toContain("ChatGPT");
  expect(sent[0]!.options.body).not.toContain("private prompt");
  state.resolved = true;
  for (const notify of state.listeners) notify();
  await vi.waitFor(() => expect(sent[0]!.close).toHaveBeenCalledOnce());
  await vi.waitFor(() => expect(sent).toHaveLength(2));
  expect(sent[1]!.title).toContain("results");
  sent[1]!.onclick?.();
  await vi.waitFor(() =>
    expect(screen.router?.state.location.search).toMatchObject({ site: "one", tab: "dashboard" }),
  );
  state.resolved = false;
  for (const notify of state.listeners) notify();
  await vi.waitFor(() => expect(sent).toHaveLength(3));
  sent[2]!.onclick?.();
  await vi.waitFor(() =>
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/visibility",
      search: { site: "one", tab: "dashboard", engine: "chatgpt" },
    }),
  );
  expect(sent).toHaveLength(3);
});
