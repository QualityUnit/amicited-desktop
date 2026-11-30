import { expect, it, vi } from "vite-plus/test";
import {
  engineConnection,
  supportedEngines,
  type TrackingConfig,
} from "@amicited/cloud-client/tracking";
import { render } from "../../test/render";
import { AiVisibilityPage } from "./AiVisibility";

const state = vi.hoisted(() => ({
  appsPassed: false,
  configs: [] as TrackingConfig[],
  runs: [] as { projectId: string; status: string; answers: unknown[] }[],
}));
const config = (projectId: string, prompts: number): TrackingConfig => ({
  projectId,
  country: "CZ",
  time: "09:00",
  engines: ["chatgpt"],
  prompts: Array.from({ length: prompts }, (_, i) => ({
    id: `${projectId}-${i}`,
    text: `prompt ${i}`,
    enabled: true,
    created: "2026-11-01T00:00:00.000Z",
  })),
});
function setup(
  appsPassed: boolean,
  configs: TrackingConfig[],
  runs: { projectId: string; status: string; answers: unknown[] }[] = [],
) {
  localStorage.removeItem("amicited.ai-apps-skipped");
  state.appsPassed = appsPassed;
  state.configs = configs;
  state.runs = runs;
}

vi.mock("./amicitedConnections", () => ({
  ConnectionBrowserPage: () => null,
  useConnections: () => ({
    snapshot: {
      connections: [...new Set(supportedEngines.map(engineConnection))].map((id) => ({
        id,
        status: "connected",
        verifications: state.appsPassed
          ? Object.fromEntries(
              supportedEngines
                .filter((engine) => engineConnection(engine) === id)
                .map((engine) => [engine, { status: "passed" }]),
            )
          : {},
      })),
      requests: [],
      usage: null,
    },
  }),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({ account: { state: "signed_in" } }),
}));
vi.mock("./CloudDashboard", () => ({
  CloudDashboard: ({ url }: { url: string }) => <a href={url}>AmICited dashboard</a>,
}));
vi.mock("../components/preview/usePreviewSession", () => ({ usePreviewSession: () => {} }));
vi.mock("../state/environments", () => ({ usePrimaryEnvironmentId: () => "fixture" }));
vi.mock("../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => async () => null }));
vi.mock("../state/use-atom-command", () => ({
  useAtomCommand: () => async () => ({ _tag: "Success", value: [] }),
}));
vi.mock("../marketingDomains", () => ({
  NewDomainDialog: () => null,
  useDomains: () => ({
    loaded: true,
    readFailed: false,
    refresh: async () => {},
    rows: [
      { projectId: "a", hostname: "northwind.io", brand: "Northwind" },
      { projectId: "b", hostname: "contoso.com", brand: "Contoso" },
    ],
  }),
}));
vi.mock("./amicitedTracking", () => ({
  SyncStatus: () => null,
  useTracking: () => ({
    loaded: true,
    failed: false,
    retry: () => {},
    snapshot: { country: "CZ", configs: state.configs, runs: state.runs, sync: [] },
    canSave: true,
    canRun: true,
  }),
}));
vi.mock("./AiVisibilityPrompts", () => ({
  AiVisibilityPrompts: (props: {
    domain: { hostname: string };
    adding: boolean;
    onOpenPrompt(id: string): void;
  }) => (
    <>
      <p data-testid="prompts-tab">
        {props.domain.hostname}
        {props.adding ? " adding" : ""}
      </p>
      <button type="button" onClick={() => props.onOpenPrompt("a-1")}>
        Open prompt
      </button>
    </>
  ),
}));
vi.mock("./AiVisibilityPromptDetail", () => ({
  PromptDetailView: (props: { prompt: { text: string }; days: number; onBack(): void }) => (
    <p data-testid="prompt-detail">
      {props.prompt.text} · {props.days}
      <button type="button" onClick={props.onBack}>
        All prompts
      </button>
    </p>
  ),
}));
vi.mock("./RunCheckDialog", () => ({
  RunCheckButton: ({ idleLabel = "Run and watch" }: { idleLabel?: string }) => (
    <button type="button">{idleLabel}</button>
  ),
}));

const tab = (screen: Awaited<ReturnType<typeof render>>, name: string) =>
  screen.getByRole("tab", { name: new RegExp(`^${name}`) });

it("opens on the tab the website's setup needs next", async () => {
  const cases = [
    { appsPassed: false, configs: [], tab: "AI apps" },
    { appsPassed: true, configs: [], tab: "Prompts" },
    { appsPassed: false, configs: [config("a", 2)], tab: "Dashboard" },
  ];
  for (const c of cases) {
    setup(c.appsPassed, c.configs);
    await using screen = await render(<AiVisibilityPage />, { router: "/visibility" });
    await expect.element(tab(screen, c.tab)).toHaveAttribute("aria-selected", "true");
  }
});

it("keeps the website and tab in the URL, and opens old Prompts links on the Prompts tab", async () => {
  setup(true, [config("a", 2), config("b", 3)]);
  {
    await using screen = await render(<AiVisibilityPage />, {
      router: "/visibility?site=b&tab=apps",
    });
    await expect.element(tab(screen, "AI apps")).toHaveAttribute("aria-selected", "true");
    await tab(screen, "Prompts").click();
    await expect.element(screen.getByTestId("prompts-tab")).toHaveTextContent("contoso.com");
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/visibility",
      search: { site: "b", tab: "prompts" },
    });
  }
  {
    await using screen = await render(<AiVisibilityPage />, { router: "/prompts?site=b&run=r1" });
    await expect.element(tab(screen, "Prompts")).toHaveAttribute("aria-selected", "true");
    await expect.element(screen.getByTestId("prompts-tab")).toHaveTextContent("contoso.com");
  }
});

it("opens Add prompts from the Dashboard's empty state", async () => {
  setup(true, [config("a", 0)]);
  await using screen = await render(<AiVisibilityPage />, {
    router: "/visibility?site=a&tab=dashboard",
  });
  await screen.getByRole("button", { name: "Add prompts" }).click();
  await expect.element(screen.getByTestId("prompts-tab")).toHaveTextContent("northwind.io adding");
  expect(screen.router?.state.location.search).toMatchObject({
    site: "a",
    tab: "prompts",
    add: true,
  });
});

it("labels the run button for the first check until the website has a run", async () => {
  for (const c of [
    { runs: [{ projectId: "a", status: "missed", answers: [] }], label: "Run first check" },
    { runs: [{ projectId: "a", status: "complete", answers: [] }], label: "Run and watch" },
  ]) {
    setup(true, [config("a", 2)], c.runs);
    await using screen = await render(<AiVisibilityPage />, {
      router: "/visibility?site=a&tab=prompts",
    });
    await expect.element(screen.getByRole("button", { name: c.label }).first()).toBeVisible();
  }
});

it("opens a prompt's detail in the URL, back to the table, and the table for an unknown prompt", async () => {
  setup(true, [config("a", 2)]);
  {
    await using screen = await render(<AiVisibilityPage />, {
      router: "/visibility?site=a&tab=prompts",
    });
    await screen.getByRole("button", { name: "Open prompt" }).click();
    await expect.element(screen.getByTestId("prompt-detail")).toMatchTextContent(/^prompt 1 · 30/);
    expect(screen.router?.state.location.search).toMatchObject({
      site: "a",
      tab: "prompts",
      prompt: "a-1",
    });
    await screen.getByRole("button", { name: "All prompts" }).click();
    await expect.element(screen.getByTestId("prompts-tab")).toBeVisible();
    expect(screen.router?.state.location.search).not.toHaveProperty("prompt");
  }
  {
    await using screen = await render(<AiVisibilityPage />, {
      router: "/visibility?site=a&tab=prompts&prompt=gone",
    });
    await expect.element(screen.getByTestId("prompts-tab")).toBeVisible();
    await expect.element(screen.getByTestId("prompt-detail")).not.toBeInTheDocument();
  }
});
