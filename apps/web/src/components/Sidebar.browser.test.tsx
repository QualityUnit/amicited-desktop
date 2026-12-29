import { AsyncResult } from "effect/reactivity";
import { useThreadActions } from "../hooks/useThreadActions";
import "../index.css";
import { readEnvironmentScope, useEnvironmentScope } from "../state/session";
import { makeThreadFixture } from "../test-fixtures";
import {
  DEFAULT_CLIENT_SETTINGS,
  EnvironmentId,
  ProjectId,
  RunId,
  ThreadId,
} from "@t3tools/contracts";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { openCommandPalette } from "../commandPaletteBus";
import { useHandleNewThread } from "../hooks/useHandleNewThread";
import { __setClientSettingsForTests, getClientSettings } from "../hooks/useSettings";
import { useProjects, useQuietThreadShells, useServerConfigs } from "../state/entities";
import type { Project } from "../types";
import { useCloudApprovals } from "../rpc/amicitedApprovals";
import { resolveThreadRouteTarget } from "../threadRoutes";
import { useUiStateStore } from "../uiStateStore";
import Sidebar from "./Sidebar";
import { Sidebar as SidebarPanel, SidebarProvider } from "./ui/sidebar";

vi.mock("../rpc/amicitedApprovals", { spy: true });
vi.mock("../threadRoutes", { spy: true });
vi.mock("../state/entities", { spy: true });
vi.mock("../hooks/useThreadActions", { spy: true });
vi.mock("../state/session", { spy: true });
vi.mock("../hooks/useHandleNewThread", { spy: true });
vi.mock("../commandPaletteBus", () => ({
  openCommandPalette: vi.fn(),
  isCommandPaletteOpen: () => false,
}));
vi.mock("./sidebar/SidebarChrome", () => ({
  SidebarChromeHeader: () => null,
  SidebarChromeFooter: () => null,
}));

function project(id: string): Project {
  return {
    id: ProjectId.make(id),
    environmentId: EnvironmentId.make("local"),
    title: id,
    workspaceRoot: `/projects/${id}`,
    repositoryIdentity: null,
    defaultModelSelection: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
    scripts: [],
  };
}

describe("sidebar header new thread", () => {
  it.each([
    { mode: "normal", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: false, picker: true },
    { mode: "boring", count: 2, shift: true, picker: false },
    { mode: "boring", count: 1, shift: false, picker: false },
    { mode: "legacy", count: 2, shift: false, picker: false },
  ] as const)("$mode sidebar, $count projects, shift=$shift: picker=$picker", async (scenario) => {
    using stack = new DisposableStack();
    const mode = localStorage.getItem("amicited.developer-surface");
    localStorage.setItem("amicited.developer-surface", "developer");
    stack.defer(() =>
      mode === null
        ? localStorage.removeItem("amicited.developer-surface")
        : localStorage.setItem("amicited.developer-surface", mode),
    );
    const previousSettings = getClientSettings();
    stack.defer(() => __setClientSettingsForTests(previousSettings));
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      boringSidebarEnabled: scenario.mode === "boring",
      legacySidebarEnabled: scenario.mode === "legacy",
    });
    const projects = [project("active"), project("idle")].slice(0, scenario.count);
    const currentProjectRef = {
      environmentId: projects[0]!.environmentId,
      projectId: projects[0]!.id,
    };
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useProjects).mockReturnValue(projects);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: currentProjectRef,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    vi.mocked(openCommandPalette).mockClear();
    await using screen = await render(
      <SidebarProvider>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarProvider>,
    );

    await userEvent.click(screen.getByRole("button", { name: "New thread", exact: true }), {
      modifiers: scenario.shift ? ["Shift"] : [],
    });

    if (scenario.picker) {
      expect(openCommandPalette).toHaveBeenCalledExactlyOnceWith({ open: "new-thread-in" });
      expect(startThread).not.toHaveBeenCalled();
    } else {
      expect(openCommandPalette).not.toHaveBeenCalled();
      expect(startThread).toHaveBeenCalledExactlyOnceWith(currentProjectRef);
    }
  });
});

it("offers to add a website when the marketer workspace only has an unlisted project", async () => {
  using stack = new DisposableStack();
  const previousMode = localStorage.getItem("amicited.developer-surface");
  localStorage.setItem("amicited.developer-surface", "marketer");
  stack.defer(() =>
    previousMode === null
      ? localStorage.removeItem("amicited.developer-surface")
      : localStorage.setItem("amicited.developer-surface", previousMode),
  );
  vi.mocked(useProjects).mockReturnValue([project("scratch")]);
  vi.mocked(useQuietThreadShells).mockReturnValue([]);

  await using screen = await render(
    <SidebarProvider>
      <Sidebar
        routeReveal={{ observedKey: null, pendingKey: null }}
        allowedProjectKeys={new Set<string>()}
      />
    </SidebarProvider>,
  );
  await expect
    .element(screen.getByRole("button", { name: "Add a domain or project", exact: true }))
    .toBeVisible();
});

it.each([
  "PR",
  "lifecycle",
  "woke",
  "tool-failure",
  "auth-failure",
  "working",
  "working-attention",
  "active-tool-failure",
  "active-auth-failure",
  "active-approval",
])("keeps %s controls in the marketer domain sidebar", async (scenario) => {
  await page.viewport(1280, 800);
  using stack = new DisposableStack();
  const previousSettings = getClientSettings();
  stack.defer(() => __setClientSettingsForTests(previousSettings));
  __setClientSettingsForTests({ ...DEFAULT_CLIENT_SETTINGS, sidebarWorkingShelfEnabled: true });
  const previousMode = localStorage.getItem("amicited.developer-surface");
  localStorage.setItem("amicited.developer-surface", "marketer");
  stack.defer(() =>
    previousMode === null
      ? localStorage.removeItem("amicited.developer-surface")
      : localStorage.setItem("amicited.developer-surface", previousMode),
  );
  vi.mocked(readEnvironmentScope).mockReturnValue(true);
  vi.mocked(useEnvironmentScope).mockReturnValue(true);
  const domain = project("example.com");
  vi.mocked(useProjects).mockReturnValue(
    scenario === "lifecycle" ? [project("empty.test"), domain] : [domain],
  );
  const thread = makeThreadFixture({
    id: ThreadId.make(`marketer-${scenario}`),
    environmentId: domain.environmentId,
    projectId: domain.id,
    title: "Website update",
    settledOverride: "active",
    pullRequests: [
      {
        host: "github.com",
        repository: "example/site",
        number: 45,
        url: "https://github.com/example/site/pull/45",
        source: "manual",
        linkedAt: "2026-11-08T00:00:00Z",
        stack: null,
        snapshot: {
          state: "merged",
          title: "Update website",
          headBranch: "website",
          baseBranch: "main",
          isDraft: false,
          updatedAt: null,
          syncedAt: "2026-11-08T00:00:00Z",
        },
      },
    ],
  });
  vi.mocked(resolveThreadRouteTarget).mockReturnValue(
    scenario.startsWith("active-")
      ? { kind: "server", threadRef: { environmentId: thread.environmentId, threadId: thread.id } }
      : null,
  );
  stack.defer(() => vi.mocked(resolveThreadRouteTarget).mockRestore());
  vi.mocked(useCloudApprovals).mockReturnValue(
    scenario === "active-approval" ? ([{ threadId: thread.id }] as never) : [],
  );
  stack.defer(() => vi.mocked(useCloudApprovals).mockRestore());
  vi.mocked(useQuietThreadShells).mockReturnValue([thread]);
  vi.mocked(useServerConfigs).mockReturnValue(
    new Map([
      [domain.environmentId, { environment: { capabilities: { threadPullRequests: true } } }],
    ]) as never,
  );
  const actualActions = await vi.importActual<typeof import("../hooks/useThreadActions")>(
    "../hooks/useThreadActions",
  );
  let refresh = async () => {};
  let current = thread;
  const change = async (patch: Partial<typeof thread>) => {
    current = { ...current, ...patch };
    vi.mocked(useQuietThreadShells).mockReturnValue([current]);
    await refresh();
    return AsyncResult.success({ sequence: 1 });
  };
  vi.mocked(useThreadActions).mockImplementation(() => ({
    ...actualActions.useThreadActions(),
    settleThread: (() => change({ settledOverride: "settled" })) as ReturnType<
      typeof useThreadActions
    >["settleThread"],
    unsettleThread: (() => change({ settledOverride: "active" })) as ReturnType<
      typeof useThreadActions
    >["unsettleThread"],
    snoozeThread: ((_ref, until) => change({ snoozedUntil: until })) as ReturnType<
      typeof useThreadActions
    >["snoozeThread"],
    unsnoozeThread: (() => change({ snoozedUntil: null })) as ReturnType<
      typeof useThreadActions
    >["unsnoozeThread"],
  }));
  const ui = () => (
    <SidebarProvider style={{ height: 800 }}>
      <SidebarPanel>
        <Sidebar routeReveal={{ observedKey: null, pendingKey: null }} />
      </SidebarPanel>
    </SidebarProvider>
  );
  await using screen = await render(ui());
  refresh = () => screen.rerender(ui());
  const openMenu = async () => {
    screen
      .getByTestId("sidebar-row-folder")
      .element()
      .dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          composed: true,
          button: 2,
        }),
      );
  };
  const expectPersistentStatus = async (label: string) => {
    const status = screen.getByText(label, { exact: true }).last();
    await expect.element(status).toBeVisible();
    const row = status.element().closest<HTMLElement>("[data-sidebar-row]");
    expect(row).not.toBeNull();
    const icon = status.element().parentElement!.querySelector<SVGElement>("svg")!;
    await openMenu();
    await expect
      .element(screen.getByRole("menuitem", { name: "Rename chat", exact: true }))
      .toBeVisible();
    await userEvent.keyboard("{Escape}");
    row!.focus();
    // The row's buttons take the label's place, never the icon's.
    await expect.element(icon).toBeVisible();
    expect(icon.getBoundingClientRect().left).toBeGreaterThanOrEqual(
      row!.querySelector("[dir]")!.getBoundingClientRect().right,
    );
  };
  if (scenario === "woke") {
    await change({ snoozedUntil: "2000-01-01T00:00:00Z" });
    const location = screen.router!.state.location.href;
    await expect
      .element(screen.getByRole("button", { name: "Dismiss Woke notification" }))
      .toBeVisible();
    await userEvent.click(screen.getByRole("button", { name: "Dismiss Woke notification" }));
    await expect
      .element(screen.getByRole("button", { name: "Dismiss Woke notification" }))
      .not.toBeInTheDocument();
    expect(screen.router!.state.location.href).toBe(location);
    return;
  }
  if (scenario === "active-approval") {
    await expectPersistentStatus("Needs your OK");
    return;
  }
  if (scenario.endsWith("tool-failure") || scenario.endsWith("auth-failure")) {
    await change({
      latestRun: {
        runId: RunId.make("completed-check"),
        status: "completed",
        requestedAt: null,
        startedAt: null,
        completedAt: thread.updatedAt,
        assistantMessageId: null,
      },
      source: {
        ...thread.source,
        latestMarketingCheckFailed: true,
        lastError: scenario.endsWith("auth-failure")
          ? "Authentication required. Please sign in."
          : null,
      },
      runtime: scenario.endsWith("auth-failure")
        ? {
            status: "failed",
            activeRunId: null,
            providerInstanceId: thread.providerInstanceId,
            providerName: "Claude",
            lastError: "Authentication required. Please sign in.",
            updatedAt: thread.updatedAt,
          }
        : null,
    });
    await expectPersistentStatus(
      scenario.endsWith("auth-failure") ? "Sign in needed" : "Couldn't check",
    );
    return;
  }
  if (scenario === "working" || scenario === "working-attention") {
    await change({
      runtime: {
        status: "running",
        activeRunId: null,
        providerInstanceId: thread.providerInstanceId,
        providerName: "Claude",
        lastError: null,
        updatedAt: thread.updatedAt,
      },
    });
    // A running chat stays under its domain, even with the Working shelf turned on.
    await expectPersistentStatus("Working");
    await expect
      .element(screen.getByRole("button", { name: "Working 1", exact: true }))
      .not.toBeInTheDocument();
    await change({
      runtime:
        scenario === "working-attention"
          ? {
              status: "failed",
              activeRunId: null,
              providerInstanceId: thread.providerInstanceId,
              providerName: "Claude",
              lastError: "Check failed",
              updatedAt: thread.updatedAt,
            }
          : null,
    });
    await expect.element(screen.getByTestId("sidebar-row-folder")).toBeVisible();
    return;
  }
  if (scenario === "PR") {
    await expect
      .element(screen.getByRole("link", { name: "PR #45 - Merged: Update website" }))
      .toBeVisible();
    await openMenu();
    await expect
      .element(page.getByRole("menuitem", { name: "Open pull request", exact: true }))
      .toBeVisible();
    await expect
      .element(page.getByRole("menuitem", { name: "Settle chat", exact: true }))
      .toBeVisible();
    await expect.element(page.getByRole("menuitem", { name: "Snooze", exact: true })).toBeVisible();
    await userEvent.keyboard("{Escape}");
    vi.mocked(useQuietThreadShells).mockReturnValue([{ ...thread, pullRequests: [] }]);
    await screen.rerender(ui());
    await expect
      .element(screen.getByRole("link", { name: "PR #45 - Merged: Update website" }))
      .not.toBeInTheDocument();
    await openMenu();
    await expect
      .element(page.getByRole("menuitem", { name: "Open pull request", exact: true }))
      .not.toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    return;
  }
  await expect.element(screen.getByText("empty.test")).toBeVisible();
  await expect.element(screen.getByText("example.com")).toBeVisible();
  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "Settle chat", exact: true }));
  await expect
    .element(screen.getByRole("button", { name: "Settled 1", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("example.com")).toBeVisible();
  const settled = screen.getByRole("button", { name: "Settled 1", exact: true });
  if (settled.element().getAttribute("aria-expanded") === "false") await userEvent.click(settled);
  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "Un-settle chat", exact: true }));
  await expect
    .element(screen.getByRole("button", { name: "Settled 0", exact: true }))
    .toBeVisible();
  await expect.element(screen.getByText("example.com")).toBeVisible();
  await openMenu();
  await page.getByRole("menuitem", { name: "Snooze", exact: true }).hover();
  await userEvent.click(page.getByRole("menuitem", { name: /In 1 hour/ }));
  await expect.element(screen.getByRole("button", { name: /Snoozed 1/ })).toBeVisible();
  await expect.element(screen.getByTestId("sidebar-row-folder")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: /Snoozed 1/ }));
  await openMenu();
  await userEvent.click(page.getByRole("menuitem", { name: "Wake chat", exact: true }));
  await expect.element(screen.getByTestId("sidebar-row-folder")).toBeVisible();
  vi.mocked(useQuietThreadShells).mockReturnValue([
    { ...thread, settledOverride: "active", snoozedUntil: "2000-01-01T00:00:00Z" },
  ]);
  await screen.rerender(ui());
  await expect.element(screen.getByTestId("sidebar-row-folder")).toBeVisible();
});

describe("marketer sidebar with many domains", () => {
  const setup = async (
    chats: ReadonlyArray<{ title: string; domain: string; needsOk?: boolean }>,
  ) => {
    await page.viewport(1280, 800);
    const stack = new DisposableStack();
    const previousMode = localStorage.getItem("amicited.developer-surface");
    localStorage.setItem("amicited.developer-surface", "marketer");
    localStorage.removeItem("t3code:sidebar:more-domains-expanded");
    useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
    stack.defer(() => {
      useUiStateStore.setState({ sidebarProjectScopeKeys: [] });
      localStorage.removeItem("t3code:sidebar:more-domains-expanded");
      if (previousMode === null) localStorage.removeItem("amicited.developer-surface");
      else localStorage.setItem("amicited.developer-surface", previousMode);
    });
    vi.mocked(readEnvironmentScope).mockReturnValue(true);
    vi.mocked(useEnvironmentScope).mockReturnValue(true);
    const domains = Array.from({ length: 12 }, (_, index) =>
      project(`site-${String(index).padStart(2, "0")}.test`),
    );
    const threads = chats.map((chat, index) =>
      makeThreadFixture({
        id: ThreadId.make(`chat-${index}`),
        environmentId: domains[0]!.environmentId,
        projectId: ProjectId.make(chat.domain),
        title: chat.title,
        settledOverride: "active",
        updatedAt: `2026-02-0${index + 1}T00:00:00.000Z`,
      }),
    );
    vi.mocked(useProjects).mockReturnValue(domains);
    vi.mocked(useQuietThreadShells).mockReturnValue(threads);
    vi.mocked(useCloudApprovals).mockReturnValue(
      chats.flatMap((chat, index) =>
        chat.needsOk ? [{ threadId: `chat-${index}` }] : [],
      ) as never,
    );
    stack.defer(() => vi.mocked(useCloudApprovals).mockRestore());
    const startThread = vi.fn().mockResolvedValue(null);
    vi.mocked(useHandleNewThread).mockReturnValue({
      activeDraftThread: null,
      activeThread: null,
      defaultProjectRef: null,
      handleNewThread: startThread,
      routeDraftId: null,
      routeThreadRef: null,
    });
    const onNewDomain = vi.fn();
    const ui = () => (
      <SidebarProvider style={{ height: 800 }}>
        <SidebarPanel>
          <Sidebar
            routeReveal={{ observedKey: null, pendingKey: null }}
            allowedProjectKeys={new Set(domains.map((d) => `${d.environmentId}:${d.id}`))}
            onNewDomain={onNewDomain}
          />
        </SidebarPanel>
      </SidebarProvider>
    );
    return { stack, ui, startThread, onNewDomain };
  };

  it("keeps quiet domains behind More domains and finds them in search", async () => {
    const { stack, ui, startThread } = await setup([
      { title: "Fix titles", domain: "site-11.test" },
    ]);
    using _stack = stack;
    await using screen = await render(ui());

    await expect.element(screen.getByText("site-11.test", { exact: true })).toBeVisible();
    await expect.element(screen.getByText("site-09.test")).not.toBeInTheDocument();
    const more = screen.getByRole("button", { name: "More domains 6", exact: true });
    await userEvent.click(more);
    await expect.element(screen.getByText("site-09.test", { exact: true })).toBeInTheDocument();
    await userEvent.click(more);
    await expect.element(screen.getByText("site-09.test")).not.toBeInTheDocument();

    const search = screen.getByRole("combobox", { name: "Search chats" });
    await userEvent.fill(search, "site-11");
    // A chat is found by its domain's name too.
    await expect.element(screen.getByRole("option", { name: /Fix titles/ })).toBeVisible();
    await userEvent.fill(search, "site-09");
    await expect
      .element(screen.getByRole("option", { name: "New chat in site-09.test" }))
      .toBeVisible();
    await userEvent.keyboard("{Enter}");
    expect(startThread).toHaveBeenCalledExactlyOnceWith({
      environmentId: "local",
      projectId: "site-09.test",
    });
  });

  it("filters to one domain, still says when another needs you, and adds it on open", async () => {
    const { stack, ui, onNewDomain } = await setup([
      { title: "Fix titles", domain: "site-01.test" },
      { title: "Publish post", domain: "site-02.test", needsOk: true },
    ]);
    using _stack = stack;
    await using screen = await render(ui());

    const filter = screen.getByRole("combobox", { name: "Filter by domain" });
    await userEvent.click(filter);
    await userEvent.click(page.getByRole("option", { name: "Add domain or project" }));
    expect(onNewDomain).toHaveBeenCalledOnce();

    await userEvent.click(filter);
    await userEvent.click(page.getByRole("option", { name: "site-01.test" }));
    await expect.element(screen.getByText("Fix titles").last()).toBeVisible();
    await expect.element(screen.getByText("Publish post")).not.toBeInTheDocument();

    await userEvent.click(screen.getByRole("button", { name: "site-02.test needs you" }));
    expect(screen.router!.state.location.pathname).toBe("/local/chat-1");
    vi.mocked(resolveThreadRouteTarget).mockReturnValue({
      kind: "server",
      threadRef: { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("chat-1") },
    });
    stack.defer(() => vi.mocked(resolveThreadRouteTarget).mockRestore());
    // The test router has no thread route, so the sidebar reads the opened chat on a new mount.
    await screen.unmount();
    await using opened = await render(ui());
    await expect.element(opened.getByText("Publish post").last()).toBeVisible();
    await expect.element(opened.getByText("Fix titles").last()).toBeVisible();
    await expect.element(opened.getByText(/needs you/)).not.toBeInTheDocument();
    await userEvent.click(opened.getByRole("button", { name: /Show all domains/ }));
    await expect.element(opened.getByText("site-03.test", { exact: true })).toBeVisible();
  });
});
