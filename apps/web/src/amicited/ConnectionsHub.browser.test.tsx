import { StrictMode } from "react";
import { expect, it, vi } from "vite-plus/test";
import { act, render } from "../../test/render";
import { ConnectionsHub } from "./ConnectionsHub";

const fixture = vi.hoisted(() => ({
  act: vi.fn(),
  current: { id: "", email: "", sessionEnded: false },
  allowed: true,
}));

function setup() {
  fixture.act.mockReset();
  fixture.current = { id: "team", email: "editor@example.test", sessionEnded: false };
  fixture.allowed = true;
}

vi.mock("./amicitedConnections", () => ({
  useConnections: () => ({
    allowed: true,
    loaded: true,
    act: fixture.act,
    snapshot: {
      connections: [{ id: "chatgpt", status: "connected", usedBy: [], signingIn: false }],
      requests: [],
      usage: null,
    },
  }),
  ConnectionSignIn: () => null,
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({ current: fixture.current, environmentId: "desktop" }),
}));
vi.mock("./amicitedPlan", () => ({
  useWorkspacePlan: () => ({ offersHidden: true, tier: "trial" }),
}));
vi.mock("./amicitedTracking", () => ({ BudgetBar: () => null }));
vi.mock("./linkedin/usePublishing", () => ({
  useCanManageLinkedIn: () => fixture.allowed,
  useMemberPhotos: (_environmentId: string, workspaceId: string) =>
    workspaceId === "team"
      ? [{ account_id: "private-profile-id", display_name: "Lee Chen", avatar_base64: null }]
      : [],
  usePublishing: () => ({ allowed: true, busy: false }),
}));

it("keeps app details in browser history without requesting sign-in", async () => {
  setup();
  await using screen = await render(<ConnectionsHub />, { router: "/marketing-settings" });
  await screen.getByRole("link", { name: "AI Visibility settings" }).click();
  await screen.getByRole("link", { name: "ChatGPT connection details" }).click();
  await expect.element(screen.getByRole("heading", { name: "ChatGPT" })).toBeVisible();
  expect(screen.router?.state.location.search).toEqual({
    connect: "ai-visibility",
    app: "chatgpt",
  });
  await act(() => screen.router?.history.back());
  await expect
    .element(screen.getByRole("heading", { name: "AI Visibility settings" }))
    .toBeVisible();
  await screen.getByRole("link", { name: "Connections" }).click();
  await expect.element(screen.getByRole("link", { name: "LinkedIn" })).toBeVisible();
  expect(screen.router?.state.location.search).toEqual({});
  expect(fixture.act).not.toHaveBeenCalled();
});

it("consumes a reconnect link once, leaving a safe link to revisit", async () => {
  setup();
  await using screen = await render(
    <StrictMode>
      <ConnectionsHub />
    </StrictMode>,
    { router: "/marketing-settings?connect=chatgpt" },
  );
  await vi.waitFor(() =>
    expect(screen.router?.state.location.search).toEqual({
      connect: "ai-visibility",
      app: "chatgpt",
    }),
  );
  expect(screen.router?.history.canGoBack()).toBe(false);
  expect(fixture.act).toHaveBeenCalledExactlyOnceWith("connect", "chatgpt");
});

it("returns from publishing to the active workspace’s members and removes them on a switch or sign-out", async () => {
  setup();
  await using screen = await render(<ConnectionsHub />, {
    router: "/marketing-settings?connect=linkedin",
  });
  await screen.getByRole("button", { name: "Connections" }).click();
  const member = screen.getByRole("img", { name: "Lee Chen" });
  await expect.element(member).toBeVisible();
  expect(screen.container.textContent).not.toContain("private-profile-id");
  fixture.current = { ...fixture.current, id: "other" };
  await screen.rerender(<ConnectionsHub />);
  await expect.element(member).not.toBeInTheDocument();
  fixture.current = { ...fixture.current, id: "team" };
  fixture.allowed = false;
  await screen.rerender(<ConnectionsHub />);
  await expect.element(member).not.toBeInTheDocument();
  fixture.allowed = true;
  fixture.current = { ...fixture.current, sessionEnded: true };
  await screen.rerender(<ConnectionsHub />);
  await expect.element(member).not.toBeInTheDocument();
  await screen.getByRole("link", { name: "LinkedIn" }).click();
  await expect.element(screen.getByRole("link", { name: "Open account settings" })).toBeVisible();
  expect(fixture.act).not.toHaveBeenCalled();
});
