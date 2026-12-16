import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId, ThreadId, RunId } from "@t3tools/contracts";
import type { Issue } from "@amicited/cloud-client/issues";
import { render } from "../test/render";
import { DraftId, useComposerDraftStore } from "./composerDraftStore";
import * as entities from "./state/entities";
import { makeThreadFixture } from "./test-fixtures";
import { IssuesPage } from "./marketingIssues";

const state = vi.hoisted(() => ({
  auditActive: false,
  openExternal: vi.fn(async (_url: string) => {}),
  newThread: vi.fn(async () => null),
  threadId: null as string | null,
}));
vi.mock("./localApi", () => ({
  createLocalApi: () => ({ shell: { openExternal: state.openExternal } }),
}));
vi.mock("./hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => state.newThread }));
vi.mock("./hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("./state/use-atom-command", () => ({ useAtomCommand: () => async () => ({}) }));
vi.mock("./state/entities", () => ({ useThreadShells: () => [], useProjects: () => [] }));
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
      { ...searchConsole, threadId: state.threadId },
      { ...searchConsole, id: "dismissed", title: "Old finding", status: "dismissed" },
    ],
    audits: state.auditActive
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
    using _threads = vi.spyOn(entities, "useThreadShells").mockReturnValue([
      makeThreadFixture({
        id: ThreadId.make("audit"),
        environmentId: EnvironmentId.make("fixture"),
        latestRun: {
          runId: RunId.make("audit-run"),
          status,
          startedAt: null,
          requestedAt: null,
          completedAt: null,
          assistantMessageId: null,
        },
      }),
    ]);
    state.auditActive = true;
    try {
      using _draft = setup(false);
      await using screen = await render(<IssuesPage />, { router: "/issues" });
      await expect.element(screen.getByRole("button", { name: "Run audit now" })).toBeEnabled();
      expect(screen.getByText("Run did not finish.").query() !== null).toBe(status !== "completed");
    } finally {
      state.auditActive = false;
    }
  },
);
