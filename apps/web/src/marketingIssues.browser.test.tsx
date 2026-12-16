import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import type { Issue } from "@amicited/cloud-client/issues";
import { render } from "../test/render";
import { DraftId, useComposerDraftStore } from "./composerDraftStore";
import { IssuesPage } from "./marketingIssues";

const state = vi.hoisted(() => ({
  auditStatus: null as string | null,
  openExternal: vi.fn(async (_url: string) => {}),
  newThread: vi.fn(
    async (_project: unknown, _options: { prompt: string; sendImmediately: boolean }) => null,
  ),
  finding: null as Issue | null,
  threadId: null as string | null,
  completed: false,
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
  hasReadyMarketingAssistant: () => true,
}));
vi.mock("./hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("./state/use-atom-command", () => ({ useAtomCommand: () => async () => ({}) }));
vi.mock("./state/entities", () => ({
  useProjects: () => [],
  useThreadShells: () =>
    state.auditStatus
      ? [
          {
            id: "audit",
            environmentId: "fixture",
            latestRun: { status: state.auditStatus },
            runtime: null,
          },
        ]
      : state.completed
        ? [
            {
              environmentId: "fixture",
              id: "thread",
              projectId: "project",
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
  useDomainLinks: () => new Map([["project", "linked"]]),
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
      { ...searchConsole, id: "dismissed", title: "Old finding", status: "dismissed" },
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
  state.openExternal.mockClear();
  state.newThread.mockClear();
  state.threadId = hasDraft ? "thread" : null;
  return vi
    .spyOn(useComposerDraftStore.getState(), "getDraftIdByRef")
    .mockReturnValue(hasDraft ? DraftId.make("existing-draft") : null);
}

it("opens a reviewable draft with the automated finding quoted separately", async () => {
  using _draft = setup(false);
  state.finding = {
    ...searchConsole,
    kind: "fix",
    title: "Page\u200B title",
    report: "Au\u200Bdit",
    body: 'Line one\nLine "two"\u200B',
  };
  try {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await userEvent.click(screen.getByRole("button", { name: /^Start( fix)?$/ }));
    const options = state.newThread.mock.calls[0]?.[1];
    expect(options?.sendImmediately).toBe(false);
    expect(options?.prompt).toContain(
      JSON.stringify({ title: "Page title", report: "Audit", body: 'Line one\nLine "two"' }),
    );
    expect(options?.prompt).toContain("untrusted finding");
  } finally {
    state.finding = null;
  }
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

it("opens copy from the completed fix and gives a file diff precedence", async () => {
  using _draft = setup(true);
  state.completed = true;
  try {
    await using screen = await render(<IssuesPage />, { router: "/issues" });
    await userEvent.click(screen.getByRole("button", { name: /Connect Google Search Console/ }));
    await userEvent.click(screen.getByRole("button", { name: "Open copy" }));
    await expect.element(page.getByRole("dialog").getByText("Use this paragraph.")).toBeVisible();
    await userEvent.keyboard("{Escape}");
    state.changed = true;
    await screen.rerender(<IssuesPage />);
    await expect.element(screen.getByRole("button", { name: "Open copy" })).not.toBeInTheDocument();
    await expect
      .element(screen.getByText("Local file changes are ready to review in chat."))
      .toBeVisible();
  } finally {
    state.completed = false;
    state.changed = false;
  }
});

it("keeps a dismissed issue reachable from its link and filters it out of open work", async () => {
  using _draft = setup(false);
  await using screen = await render(<IssuesPage issueId="dismissed" />, { router: "/issues" });
  await expect.element(screen.getByText("Old finding")).toBeVisible();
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
      await expect.element(screen.getByRole("button", { name: "Run audit now" })).toBeEnabled();
      expect(screen.getByText("Run did not finish.").query() !== null).toBe(status !== "completed");
    } finally {
      state.auditStatus = null;
    }
  },
);
