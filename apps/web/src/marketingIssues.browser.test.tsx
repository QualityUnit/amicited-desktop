import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import type { Issue } from "@amicited/cloud-client/issues";
import { render } from "../test/render";
import { IssuesPage } from "./marketingIssues";

const state = vi.hoisted(() => ({
  openExternal: vi.fn(async (_url: string) => {}),
  newThread: vi.fn(async () => null),
}));
vi.mock("./localApi", () => ({
  createLocalApi: () => ({ shell: { openExternal: state.openExternal } }),
}));
vi.mock("./hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => state.newThread }));
vi.mock("./hooks/useMediaQuery", () => ({ useMediaQuery: () => false }));
vi.mock("./state/use-atom-command", () => ({ useAtomCommand: () => async () => ({}) }));
vi.mock("./state/entities", () => ({ useThreadShells: () => [] }));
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
  useIssues: () => ({ issues: [searchConsole], audits: [] }),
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

it("opens the website's AmICited domain settings for a cloud connect issue", async () => {
  await using screen = await render(<IssuesPage />);
  await userEvent.click(screen.getByRole("button", { name: "Domain settings" }));
  expect(state.openExternal).toHaveBeenCalledWith(
    "https://app.flowhunt.io/amicited/data-sources?ws=workspace&domainId=domain",
  );
  expect(state.newThread).not.toHaveBeenCalled();
});
