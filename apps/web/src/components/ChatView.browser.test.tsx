import "~/index.css";
import { publish, publishLocalProjects } from "~/marketingDomainStore";
import { createMemoryHistory } from "@tanstack/react-router";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { T3_PROJECT_FILE_NAME, ThreadId, type OrchestrationV2Command } from "@t3tools/contracts";
import { DEFAULT_CLIENT_SETTINGS } from "@t3tools/contracts/settings";
import type * as Context from "effect/Context";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { appAtomRegistry } from "~/rpc/atomRegistry";
import { getProjectFileQueryAtom } from "./files/projectFilesQueryState";
import { AppRoot } from "~/AppRoot";
// The route loads ChatView lazily, and its first transform (React Compiler over ~4k lines)
// takes 6-11s; importing it here keeps that out of the test's timeout.
import "~/components/ChatView";
import { DraftId, useComposerDraftStore } from "~/composerDraftStore";
import { __setClientSettingsForTests } from "~/hooks/useSettings";
import { getRouter } from "~/router";
import {
  ENVIRONMENT_ID,
  PROJECT_ID,
  installFakeEnvironment,
  emitVcsStatus,
  refreshFakeShell,
  threadWithHistory,
  assistantItem,
  type FakeDriver,
  withFakeDomains,
  withFakeLocalProjects,
} from "../../test/fakeEnvironment";
import { act, render } from "../../test/render";
import { threadEnvironment } from "~/state/threads";

// The socket is the only fake layer; see test/appScenarios.renders.tsx.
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

it.each(["developer", "marketer"] as const)(
  "a new %s draft does not load its reserved thread before the server lists it",
  async (mode) => {
    await page.viewport(1344, 900);
    using _mode = (() => {
      const previous = localStorage.getItem("amicited.developer-surface");
      const tourSeen = localStorage.getItem("amicited:spotlight-seen");
      localStorage.setItem("amicited.developer-surface", mode);
      localStorage.setItem("amicited:spotlight-seen", "1");
      return {
        [Symbol.dispose]() {
          if (previous === null) localStorage.removeItem("amicited.developer-surface");
          else localStorage.setItem("amicited.developer-surface", previous);
          if (tourSeen === null) localStorage.removeItem("amicited:spotlight-seen");
          else localStorage.setItem("amicited:spotlight-seen", tourSeen);
        },
      };
    })();
    using _environment = installFakeEnvironment([]);

    using fetchSpy = vi.spyOn(globalThis, "fetch");
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const draftId = DraftId.make("draft-27443");
    const threadId = ThreadId.make("thread-27443");
    useComposerDraftStore
      .getState()
      .setProjectDraftThreadId(scopeProjectRef(ENVIRONMENT_ID, PROJECT_ID), draftId, { threadId });

    const router = getRouter(createMemoryHistory({ initialEntries: [`/draft/${draftId}`] }));
    await router.load();
    await using _app = await render(<AppRoot router={router} />, {
      // AppRoot brings its own router.
      router: false,
    });
    await expect.element(page.getByTestId("composer-editor")).toBeVisible();
    // The shell snapshot has arrived once the sidebar lists the project, so the connection is up.
    if (mode === "developer")
      await expect.element(page.getByText("render", { exact: true }).first()).toBeVisible();
    else {
      await expect
        .element(page.getByRole("heading", { name: "What should we work on?" }))
        .toBeVisible();
      await expect
        .element(page.getByText("Initialize Git", { exact: true }))
        .not.toBeInTheDocument();
      await expect
        .element(page.getByRole("button", { name: "Toggle thread details panel" }))
        .not.toBeInTheDocument();
      await expect.element(page.getByText(/Open in/)).not.toBeInTheDocument();
      await expect.element(page.getByText(/Publish repository/)).not.toBeInTheDocument();
      await act(() =>
        emitVcsStatus({
          _tag: "snapshot",
          local: {
            isRepo: true,
            hasPrimaryRemote: true,
            isDefaultRef: true,
            refName: "main",
            hasWorkingTreeChanges: false,
            workingTree: { files: [], insertions: 0, deletions: 0 },
          },
          remote: null,
        }),
      );
      const checkout = page.getByText("Current checkout", { exact: true }).first();
      await expect.element(checkout).not.toBeInTheDocument();
      const domain = {
        projectId: PROJECT_ID,
        hostname: "example.com",
        brand: "Example",
        connectionRef: PROJECT_ID,
      };
      await act(() =>
        publish(ENVIRONMENT_ID, [{ ...domain, cms: "git", siteFiles: "/workspace/render" }]),
      );
      await expect.element(checkout).toBeInTheDocument();
      await act(() => publish(ENVIRONMENT_ID, [{ ...domain, cms: "unknown", siteFiles: null }]));
      await expect.element(checkout).not.toBeInTheDocument();
      await page.getByRole("button", { name: "Run an audit" }).click();
      const brief = page.getByRole("dialog", { name: "Edit brief" });
      await brief.getByRole("button", { name: "Use brief in chat" }).click();
      await vi.waitFor(() =>
        expect(page.getByTestId("composer-editor").element().textContent).toContain(
          "Audit my website for AI search",
        ),
      );
    }

    const threadRequests = fetchSpy.mock.calls
      .map(([input]) => String(input instanceof Request ? input.url : input))
      .filter((url) => url.includes(`/api/orchestration/threads/${threadId}/`));
    // A 404 here marks the thread deleted, and the view never loads it once the send creates it.
    expect(threadRequests).toEqual([]);
  },
);

it.each([false, true])("shows marketer thread location with site files=%s", async (siteFiles) => {
  await page.viewport(1344, 1016);
  const previous = localStorage.getItem("amicited.developer-surface");
  localStorage.setItem("amicited.developer-surface", "marketer");
  using _mode = {
    [Symbol.dispose]() {
      if (previous === null) localStorage.removeItem("amicited.developer-surface");
      else localStorage.setItem("amicited.developer-surface", previous);
      publish(ENVIRONMENT_ID, []);
    },
  };
  const base = threadWithHistory(`location-${siteFiles}`, 0);
  const fixture = {
    ...base,
    shell: {
      branch: "website",
      worktreePath: siteFiles ? "/workspace/site-worktree" : null,
      pullRequests: siteFiles
        ? [
            {
              host: "github.com",
              repository: "example/site",
              number: 46,
              url: "https://github.com/example/site/pull/46",
              source: "manual" as const,
              linkedAt: "2026-11-08T00:00:00Z",
              stack: null,
              snapshot: null,
            },
          ]
        : [],
    },
  };
  using _environment = installFakeEnvironment([fixture]);
  using _domains = withFakeDomains([
    {
      projectId: PROJECT_ID,
      hostname: "example.com",
      brand: "Example",
      connectionRef: PROJECT_ID,
      cms: siteFiles ? "git" : "unknown",
      siteFiles: siteFiles ? "/workspace/render" : null,
    },
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${fixture.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    router: false /* AppRoot owns the router */,
  });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  const toggle = page.getByRole("button", { name: "Toggle right panel", exact: true });
  await expect.element(toggle).toBeVisible();
  await expect
    .element(page.getByRole("button", { name: "Toggle terminal drawer" }))
    .not.toBeInTheDocument();
  await toggle.click();
  await expect.element(page.getByText("Browser", { exact: true })).toBeVisible();
  await expect.element(page.getByText("Device", { exact: true })).not.toBeInTheDocument();
  await toggle.click();
  await expect.element(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect.element(page.getByText("Browser", { exact: true })).toBeVisible();
  await toggle.click();
  if (siteFiles) {
    const details = page.getByRole("button", { name: "Toggle thread details panel" });
    await expect.element(details).toBeVisible();
    if (details.element().getAttribute("aria-pressed") !== "true") await details.click();
    await expect
      .element(page.getByRole("link", { name: "Open pull request #46", exact: true }))
      .toBeVisible();
    await expect.element(page.getByText("website", { exact: true }).last()).toBeVisible();
    await expect
      .element(page.getByText("/workspace/site-worktree", { exact: false }).last())
      .toBeVisible();
  } else {
    await expect.element(page.getByText("Initialize Git", { exact: true })).not.toBeInTheDocument();
    await expect.element(page.getByText(/Publish repository/)).not.toBeInTheDocument();
    await expect.element(page.getByText(/Open in/)).not.toBeInTheDocument();
  }
  await expect
    .element(page.getByRole("button", { name: "Add project script" }))
    .not.toBeInTheDocument();
});

it("starts a task in a hidden domain from the sidebar picker", async () => {
  await page.viewport(1344, 900);
  using stack = new DisposableStack();
  for (const [key, value] of [
    ["amicited.developer-surface", "marketer"],
    ["amicited:spotlight-seen", "1"],
  ] as const) {
    const previous = localStorage.getItem(key);
    stack.defer(() =>
      previous === null ? localStorage.removeItem(key) : localStorage.setItem(key, previous),
    );
    localStorage.setItem(key, value);
  }
  const fixture = {
    ...threadWithHistory("finished", 1),
    shell: { settledOverride: "settled" as const },
  };
  using _environment = installFakeEnvironment([fixture], undefined, {
    missingProjectDefaults: true,
  });
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${fixture.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, { router: false });
  await expect.element(page.getByTestId("composer-editor")).toBeVisible();
  appAtomRegistry.refresh(
    getProjectFileQueryAtom(ENVIRONMENT_ID, "/workspace/render", T3_PROJECT_FILE_NAME),
  );
  await expect
    .element(page.getByRole("button", { name: "New chat", exact: true }))
    .not.toBeInTheDocument();
  await page.getByRole("button", { name: "Archived", exact: true }).click();
  await expect.element(page.getByText("No archived chats")).toBeVisible();
  await page.getByRole("button", { name: "New task", exact: true }).click();
  const picker = page.getByRole("dialog", { name: "New task" });
  const search = picker.getByPlaceholder("Search domains");
  await search.fill("missing");
  await expect.element(picker.getByText("No matching domains")).toBeVisible();
  await search.fill("exam");
  await expect.element(picker.getByText("example.com")).toBeVisible();
  await userEvent.keyboard("{Enter}");
  await expect.element(picker).not.toBeInTheDocument();
  await vi.waitFor(() => expect(router.state.location.pathname).toMatch(/^\/draft\//));
  await expect
    .element(page.getByRole("heading", { name: "What should we work on?" }))
    .toBeVisible();
});

it("lists a marketer project without a domain and names it in the chat", async () => {
  await page.viewport(1344, 1016);
  const previous = localStorage.getItem("amicited.developer-surface");
  localStorage.setItem("amicited.developer-surface", "marketer");
  using _mode = {
    [Symbol.dispose]() {
      if (previous === null) localStorage.removeItem("amicited.developer-surface");
      else localStorage.setItem("amicited.developer-surface", previous);
      publish(ENVIRONMENT_ID, []);
      publishLocalProjects(ENVIRONMENT_ID, []);
    },
  };
  const fixture = threadWithHistory("domainless", 0);
  using _environment = installFakeEnvironment([fixture]);
  using _domains = withFakeDomains([]);
  using _projects = withFakeLocalProjects([
    { projectId: PROJECT_ID, folder: "/workspace/render", workspaceId: "workspace" },
  ]);
  __setClientSettingsForTests({
    ...DEFAULT_CLIENT_SETTINGS,
    onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
  });
  const router = getRouter(
    createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${fixture.id}`] }),
  );
  await router.load();
  await using _app = await render(<AppRoot router={router} />, {
    router: false /* AppRoot owns the router */,
  });
  await expect
    .element(page.getByRole("button", { name: "Project actions for render", exact: true }))
    .toBeInTheDocument();
  const breadcrumb = page.getByRole("navigation", { name: "Task breadcrumb" });
  await expect.element(breadcrumb.getByText("render", { exact: true })).toBeVisible();
  await expect.element(breadcrumb.getByText("No domain", { exact: true })).not.toBeInTheDocument();
  await expect
    .element(page.getByRole("button", { name: "Toggle thread details panel" }))
    .toBeVisible();
});

it.each([
  ["marketer", "send"],
  ["marketer", "resume"],
  ["marketer", "retry"],
  ["marketer", "queue"],
  ["developer", "send"],
  ["developer", "resume"],
  ["developer", "queue"],
] as const)("dispatches the effective saved access mode in %s mode via %s", async (mode, path) => {
  const previous = localStorage.getItem("amicited.developer-surface");
  const tourSeen = localStorage.getItem("amicited:spotlight-seen");
  localStorage.setItem("amicited.developer-surface", mode);
  localStorage.setItem("amicited:spotlight-seen", "1");
  using _mode = {
    [Symbol.dispose]() {
      if (previous === null) localStorage.removeItem("amicited.developer-surface");
      else localStorage.setItem("amicited.developer-surface", previous);
      if (tourSeen === null) localStorage.removeItem("amicited:spotlight-seen");
      else localStorage.setItem("amicited:spotlight-seen", tourSeen);
    },
  };
  for (const savedMode of [
    "auto",
    "auto-accept-edits",
    "approval-required",
    "full-access",
  ] as const) {
    const fixture = {
      ...threadWithHistory(`saved-${mode}-${savedMode}-${path}`, path === "send" ? 0 : 1),
      shell: { runtimeMode: savedMode },
    };
    if (path !== "send") {
      fixture.runs = fixture.runs.map((run) => ({
        ...run,
        status: path === "resume" ? "interrupted" : path === "queue" ? "queued" : "failed",
        ...(path === "queue" ? { queueHeld: true } : {}),
      }));
      if (path === "retry")
        fixture.items = [
          ...fixture.items.filter((item) => item.type === "user_message"),
          {
            ...assistantItem(fixture.id, fixture.runs[0]!.id, `${fixture.id}-sign-in-error`, 3, ""),
            type: "error",
            ordinal: 3,
            status: "failed",
            failure: {
              class: "provider_error",
              message: "Not logged in. Please sign in to continue.",
              code: null,
              retryable: null,
            },
          },
        ];
    }
    using startTurn = vi.spyOn(threadEnvironment.startTurn, "run");
    const onCommand = vi.fn<(command: OrchestrationV2Command) => void>();
    using _environment = installFakeEnvironment([fixture], onCommand);
    __setClientSettingsForTests({
      ...DEFAULT_CLIENT_SETTINGS,
      onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
    });
    const router = getRouter(
      createMemoryHistory({ initialEntries: [`/${ENVIRONMENT_ID}/${fixture.id}`] }),
    );
    await router.load();
    await using _app = await render(<AppRoot router={router} />, { router: false }); // AppRoot owns the router.
    const editor = page.getByTestId("composer-editor");
    await expect.element(editor).toBeVisible();
    await refreshFakeShell();
    if (path === "send") await userEvent.type(editor, "Check my website{Enter}");
    else
      await page
        .getByRole("button", {
          name: path === "retry" ? "Try again" : "Resume thread",
          exact: true,
        })
        .click();
    const effective =
      mode === "marketer" && savedMode !== "full-access" ? "approval-required" : savedMode;
    const commandType = path === "queue" ? "queue.resume" : "message.dispatch";
    await vi.waitFor(() =>
      expect(onCommand).toHaveBeenCalledWith(expect.objectContaining({ type: commandType })),
    );
    if (commandType === "message.dispatch")
      expect(startTurn).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ input: expect.objectContaining({ runtimeMode: effective }) }),
      );
    const policies = onCommand.mock.calls
      .map(([command]) => command)
      .filter((command) => command.type === "thread.runtime-mode.set");
    expect(policies.map((command) => command.runtimeMode)).toEqual(
      effective !== savedMode ? [effective] : [],
    );
    if (policies.length)
      expect(onCommand.mock.calls.findIndex(([command]) => command === policies[0])).toBeLessThan(
        onCommand.mock.calls.findIndex(([command]) => command.type === commandType),
      );
  }
});
