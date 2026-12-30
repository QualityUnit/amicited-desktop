import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import type { Issue } from "@amicited/cloud-client/issues";
import { render } from "../test/render";
import { DraftId, useComposerDraftStore } from "./composerDraftStore";
import { setActiveDomain, setFixAllThread } from "./marketingDomainStore";
import { IssuesPage } from "./marketingIssues";

const state = vi.hoisted(() => ({
  auditStatus: null as string | null,
  openExternal: vi.fn(async (_url: string) => {}),
  update: vi.fn(async (_request: unknown) => ({ _tag: "Success" })),
  ready: true,
  newThread: vi.fn(
    async (
      _project: unknown,
      _options: { prompt: string; sendImmediately: boolean; envMode?: string },
    ) => ({
      threadId: "new-fix",
    }),
  ),
  finding: null as Issue | null,
  more: [] as Issue[],
  threadId: null as string | null,
  completed: false,
  awaitingApproval: false,
  changed: false,
}));
vi.mock("./components/ChatMarkdown", () => ({
  default: ({ text }: { text: string }) => <p>{text}</p>,
}));
vi.mock("./localApi", () => ({
  createLocalApi: () => ({ shell: { openExternal: state.openExternal } }),
}));
vi.mock("./hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => state.newThread }));
vi.mock("./marketingContext", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./marketingContext")>()),
  hasReadyMarketingAssistant: () => state.ready,
}));
vi.mock("./state/use-atom-command", () => ({ useAtomCommand: () => state.update }));
vi.mock("./state/entities", () => ({
  useProjects: () => [],
  useThreadShells: () =>
    state.auditStatus
      ? [
          {
            id: "audit",
            environmentId: "fixture",
            latestRun: { status: state.auditStatus },
            runtime: state.auditStatus === "running" ? { status: "running" } : null,
          },
        ]
      : state.completed
        ? [
            {
              environmentId: "fixture",
              id: "thread",
              projectId: "project",
              hasPendingApprovals: state.awaitingApproval,
              runtime: null,
              latestRun: { runId: "current", status: "completed" },
            },
          ]
        : [],
  useThreadProjection: () => ({
    projection: {
      messages: [
        { role: "assistant", runId: "current", text: "## Copy-ready content\nUse this paragraph." },
        { role: "assistant", runId: "older", text: "## Copy-ready content\nOutdated copy." },
      ],
    },
  }),
  useThreadCheckpointSummaries: () =>
    state.changed ? [{ runId: "current", status: "ready", files: ["page"] }] : [],
}));
vi.mock("./state/environments", () => ({
  usePrimaryEnvironmentId: () => EnvironmentId.make("fixture"),
  useEnvironmentProviders: () => new Map(),
}));
vi.mock("./marketingDomains", () => ({
  DomainConnection: () => null,
  NewDomainDialog: () => null,
  useDomainConnection: () => ({ connection: undefined }),
  useDomainLinks: () =>
    new Map([
      ["project", "linked"],
      ["second", "linked"],
    ]),
  useDomains: () => ({
    loaded: true,
    rows: [
      {
        projectId: "project",
        hostname: "northwind.io",
        brand: "Northwind",
        connectionRef: "workspace",
        workspaceId: "workspace",
        domainId: "domain",
      },
      { projectId: "second", hostname: "second.example", siteFiles: "/sites/second" },
    ],
  }),
}));
vi.mock("./amicited/siteAuditState", () => ({
  useIssues: () => ({
    issues: [
      state.finding ?? {
        ...searchConsole,
        kind: state.completed ? "fix" : "connect",
        threadId: state.threadId,
      },
      ...state.more,
      { ...searchConsole, id: "dismissed", title: "Old finding", status: "dismissed" },
      ...(state.completed
        ? [{ ...searchConsole, id: "next", projectId: "second", title: "Connect Analytics" }]
        : []),
    ],
    audits: state.auditStatus
      ? [
          {
            projectId: "project",
            enabled: true,
            threadId: "audit",
            timeOfDay: "09:00",
            lastRunStatus: "success",
          },
        ]
      : [],
  }),
}));

const searchConsole: Issue = {
  id: "issue",
  projectId: "project",
  fingerprint: "search-console:connect",
  kind: "connect",
  title: "Connect Google Search Console",
  body: "Connecting shows which searches bring visitors.",
  report: "Search Console",
  priority: "high",
  effort: "small",
  status: "open",
  resolution: null,
  threadId: null,
  firstSeenAt: "2026-12-01T00:00:00.000Z",
  lastSeenAt: "2026-12-01T00:00:00.000Z",
  resolvedAt: null,
  updatedAt: "2026-12-01T00:00:00.000Z",
};

function setup(hasDraft: boolean) {
  setActiveDomain("fixture", null);
  state.more = [];
  state.openExternal.mockClear();
  state.newThread.mockClear();
  state.update.mockClear();
  state.threadId = hasDraft ? "thread" : null;
  return vi
    .spyOn(useComposerDraftStore.getState(), "getDraftIdByRef")
    .mockReturnValue(hasDraft ? DraftId.make("existing-draft") : null);
}

it.each([true, false])(
  "starts a fix in the selected domain with quoted evidence (assistant ready: %s)",
  async (ready) => {
    using _draft = setup(false);
    state.ready = ready;
    state.finding = {
      ...searchConsole,
      projectId: "second",
      kind: "fix",
      title: "Page\u200B title",
      report: "Au\u200Bdit",
      body: 'Line one\nLine "two"\u200B',
    };
    try {
      await using screen = await render(<IssuesPage />, { router: "/issues" });
      await userEvent.click(screen.getByRole("button", { name: /Switch domain/ }));
      await expect
        .element(page.getByRole("menuitemradio", { name: "All domains 1" }))
        .toBeVisible();
      await expect
        .element(page.getByRole("menuitemradio", { name: "northwind.io 0" }))
        .toBeVisible();
      await userEvent.click(page.getByRole("menuitemradio", { name: "second.example 1" }));
      await expect
        .element(screen.getByRole("button", { name: /second.example.*Switch domain/ }))
        .toBeVisible();
      await userEvent.click(screen.getByRole("button", { name: "Fix it" }));
      const options = state.newThread.mock.calls[0]?.[1];
      expect(state.newThread.mock.calls[0]?.[0]).toEqual({
        environmentId: "fixture",
        projectId: "second",
      });
      expect(options?.sendImmediately).toBe(ready);
      expect(state.update).toHaveBeenCalledWith({
        environmentId: "fixture",
        input: { id: "issue", threadId: "new-fix" },
      });
      expect(options?.prompt).toContain(
        JSON.stringify({ title: "Page title", report: "Audit", body: 'Line one\nLine "two"' }),
      );
      expect(options?.prompt).toContain("untrusted finding");
    } finally {
      state.finding = null;
      state.ready = true;
    }
  },
);

it("fixes every open issue of the website picked under Fix all, and leaves connections out", async () => {
  using _draft = setup(false);
  const fix = { ...searchConsole, kind: "fix" as const };
  state.more = [
    { ...fix, id: "title", projectId: "second" },
    { ...fix, id: "schema", projectId: "second" },
    { ...fix, id: "solved", projectId: "second", status: "done" },
    { ...searchConsole, id: "analytics", projectId: "second" },
    { ...fix, id: "other", projectId: "project" },
  ];
  await using screen = await render(<IssuesPage />, { router: "/issues" });
  await userEvent.click(screen.getByRole("button", { name: "Fix all" }));
  await expect.element(page.getByRole("menuitem", { name: "northwind.io 1" })).toBeVisible();
  await userEvent.click(page.getByRole("menuitem", { name: "second.example 2" }));
  const [project, options] = state.newThread.mock.calls[0]!;
  expect(project).toEqual({ environmentId: "fixture", projectId: "second" });
  expect(options).toMatchObject({ sendImmediately: true, envMode: "local" });
  expect(options.prompt).toMatch(/Issue IDs: title, schema$/);
  expect(options.prompt).toContain("workspaceStrategy type worktree");
  // The threads that fix the issues are linked by the assistant, never this one.
  expect(state.update).not.toHaveBeenCalled();
});

it.each([
  { status: "running", offered: false },
  { status: "completed", offered: true },
])("offers Fix all again only once its chat is $status", async ({ status, offered }) => {
  using _draft = setup(false);
  state.more = [{ ...searchConsole, kind: "fix", id: "title", projectId: "second" }];
  // The mocked thread list names its only thread "audit".
  state.auditStatus = status;
  setFixAllThread("fixture", "second", "audit");
  try {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await expect.element(screen.getByRole("button", { name: /Switch domain/ })).toBeVisible();
    expect(screen.getByRole("button", { name: /^Fix all/ }).query() !== null).toBe(offered);
  } finally {
    state.auditStatus = null;
  }
});

it("keeps the picked website after leaving Issues, until a link names another", async () => {
  using _draft = setup(false);
  {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await userEvent.click(screen.getByRole("button", { name: /Switch domain/ }));
    await userEvent.click(page.getByRole("menuitemradio", { name: /second.example/ }));
  }
  {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await expect
      .element(screen.getByRole("button", { name: /second.example.*Switch domain/ }))
      .toBeVisible();
  }
  await using screen = await render(<IssuesPage site="project" />, { router: "/issues" });
  await userEvent.click(screen.getByRole("button", { name: /northwind.io.*Switch domain/ }));
  await userEvent.click(page.getByRole("menuitemradio", { name: /All domains/ }));
  await expect
    .element(screen.getByRole("button", { name: /All domains.*Switch domain/ }))
    .toBeVisible();
});

it.each([
  { hasDraft: false, action: "Domain settings" },
  { hasDraft: true, action: "Open chat" },
])("routes a cloud connect issue via $action", async ({ hasDraft, action }) => {
  using _draft = setup(hasDraft);
  await using screen = await render(<IssuesPage />, { router: "/issues" });
  await userEvent.click(screen.getByRole("button", { name: action }));
  if (hasDraft) {
    expect(screen.router?.state.location.pathname).toBe("/draft/existing-draft");
    expect(state.openExternal).not.toHaveBeenCalled();
  } else {
    expect(state.openExternal).toHaveBeenCalledWith(
      "https://app.flowhunt.io/amicited/data-sources?ws=workspace&domainId=domain",
    );
  }
  expect(state.newThread).not.toHaveBeenCalled();
});

it("opens a pending approval in its existing chat without starting another fix", async () => {
  using _draft = setup(true);
  state.completed = true;
  state.awaitingApproval = true;
  try {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await userEvent.click(screen.getByRole("button", { name: "Review approval" }));
    expect(screen.router?.state.location.pathname).toBe("/fixture/thread");
    expect(state.newThread).not.toHaveBeenCalled();
  } finally {
    state.completed = false;
    state.awaitingApproval = false;
  }
});

it("opens copy from the completed fix and gives a file diff precedence", async () => {
  using _draft = setup(true);
  state.completed = true;
  try {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await userEvent.click(screen.getByRole("button", { name: /Connect Google Search Console/ }));
    const drawer = page.getByRole("dialog", { name: searchConsole.title });
    await userEvent.click(drawer.getByRole("button", { name: "Open copy" }));
    await expect.element(page.getByRole("dialog").getByText("Use this paragraph.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    state.changed = true;
    await screen.rerender(<IssuesPage />);
    await expect.element(drawer.getByRole("button", { name: "Open copy" })).not.toBeInTheDocument();
    await expect
      .element(drawer.getByText("Local file changes are ready to review in chat."))
      .toBeVisible();
    await userEvent.click(drawer.getByRole("button", { name: "Next issue" }));
    const next = page.getByRole("dialog", { name: "Connect Analytics" });
    await expect.element(next.getByText("second.example")).toBeVisible();
    await expect.element(next.getByRole("button", { name: "Next issue" })).toBeDisabled();
    await userEvent.click(next.getByRole("button", { name: "Previous issue" }));
    await userEvent.click(drawer.getByRole("button", { name: "Open chat" }));
    expect(screen.router?.state.location.pathname).toBe("/fixture/thread");
    expect(state.newThread).not.toHaveBeenCalled();
  } finally {
    state.completed = false;
    state.changed = false;
  }
});

it("keeps a dismissed issue reachable from its link and filters it out of open work", async () => {
  using _draft = setup(false);
  await using screen = await render(<IssuesPage issueId="dismissed" />, { router: "/issues" });
  const drawer = page.getByRole("dialog", { name: "Old finding" });
  await expect.element(drawer.getByRole("button", { name: "Restore" })).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await expect.element(drawer).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "All open 1" }));
  await expect.element(screen.getByText("Old finding")).not.toBeInTheDocument();
  await expect.element(screen.getByText(searchConsole.title)).toBeVisible();
  await userEvent.click(screen.getByRole("button", { name: "Dismissed 1" }));
  await expect.element(screen.getByRole("button", { name: "Restore" })).toBeVisible();
});

it.each(["interrupted", "failed", "cancelled", "completed"] as const)(
  "shows the audit outcome after successful dispatch (%s)",
  async (status) => {
    state.auditStatus = status;
    try {
      using _draft = setup(false);
      await using screen = await render(<IssuesPage />, { router: "/issues" });
      await userEvent.click(screen.getByRole("button", { name: /Audits/ }));
      await expect.element(page.getByRole("button", { name: "Run audit now" })).toBeEnabled();
      expect(page.getByText("Run did not finish.").query() !== null).toBe(status !== "completed");
    } finally {
      state.auditStatus = null;
    }
  },
);
