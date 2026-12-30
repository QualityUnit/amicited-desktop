import { expect, it, vi } from "vite-plus/test";
import { page } from "vite-plus/test/browser";
import {
  engineConnection,
  supportedEngines,
  type TrackingConfig,
} from "@amicited/cloud-client/tracking";
import { render } from "../../test/render";
import { readActiveDomain, setActiveDomain } from "../marketingDomainStore";
import { AiVisibilityPage, AiVisibilitySidebarRow } from "./AiVisibility";

const state = vi.hoisted(() => ({
  appsPassed: false,
  act: vi.fn(),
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
  setActiveDomain("fixture", null);
  state.act.mockReset();
  state.appsPassed = appsPassed;
  state.configs = configs;
  state.runs = runs;
}

vi.mock("../components/ui/sidebar", () => ({
  SidebarMenuButton: ({ children }: { children: React.ReactNode }) => (
    <button type="button">{children}</button>
  ),
}));
vi.mock("../hooks/useThreadRouteTarget", () => ({
  useThreadRouteRef: () => null,
  useThreadRouteTarget: () => null,
}));
vi.mock("./amicitedConnections", () => ({
  ConnectionBrowserPage: () => null,
  ConnectionSignIn: () => null,
  useConnections: () => ({
    allowed: true,
    act: state.act,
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
    snapshot: {
      usage: { used: 2, limit: 20 },
      country: "CZ",
      configs: state.configs,
      runs: state.runs,
      sync: [],
    },
    canSave: true,
    canRun: true,
  }),
}));
vi.mock("./AiVisibilityPrompts", () => ({
  AiVisibilityPrompts: (props: {
    domain: { hostname: string };
    adding: boolean;
    evidenceRunId?: string;
    evidenceIssueId?: string;
  }) => (
    <p data-testid="prompts-tab">
      {props.domain.hostname}
      {props.adding ? " adding" : ""}
      {props.evidenceIssueId && ` ${props.evidenceRunId}/${props.evidenceIssueId}`}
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

it("starts on Dashboard with or without local monitoring and opens provider checks inline", async () => {
  for (const configs of [[], [config("a", 2)]]) {
    setup(false, configs);
    await using screen = await render(<AiVisibilityPage />, { router: "/visibility" });
    await expect.element(tab(screen, "Dashboard")).toHaveAttribute("aria-selected", "true");
    await expect.element(tab(screen, "AI apps")).not.toBeInTheDocument();
    await screen.getByRole("button", { name: "Manage AI apps" }).click();
    await expect.element(screen.getByRole("button", { name: /^Perplexity/ })).toBeVisible();
  }
});

it("offers sign-in for a failed daily check even after an earlier successful verification", async () => {
  setup(
    true,
    [config("a", 2)],
    [
      {
        projectId: "a",
        status: "complete",
        answers: [
          { engine: "chatgpt", status: "needs_sign_in", promptId: "a-0", prompt: "prompt 0" },
        ],
      },
    ],
  );
  await using screen = await render(
    <>
      <AiVisibilitySidebarRow active onOpen={() => {}} />
      <AiVisibilityPage />
    </>,
    { router: "/visibility" },
  );
  expect(screen.getByRole("button", { name: /AI Visibility/ }).element().textContent).toContain(
    "Needs you",
  );
  await screen.getByRole("button", { name: "Sign in to ChatGPT" }).click();
  expect(state.act).toHaveBeenCalledWith("connect", "chatgpt");
});

it("keeps the website and tab in the URL, and opens old Prompts links on the Prompts tab", async () => {
  setup(true, [config("a", 2), config("b", 3)]);
  {
    await using screen = await render(<AiVisibilityPage />, {
      router: "/visibility?site=b&tab=apps&engine=perplexity",
    });
    await expect.element(tab(screen, "Dashboard")).toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByRole("button", { name: /^Perplexity/ }))
      .toHaveAttribute("aria-current", "step");
    await tab(screen, "Local prompts").click();
    await expect.element(screen.getByTestId("prompts-tab")).toHaveTextContent("contoso.com");
    expect(screen.router?.state.location).toMatchObject({
      pathname: "/visibility",
      search: { site: "b", tab: "prompts" },
    });
  }
  {
    await using screen = await render(<AiVisibilityPage />, {
      router: "/prompts?site=b&run=r1&issue=finding",
    });
    await expect.element(tab(screen, "Local prompts")).toHaveAttribute("aria-selected", "true");
    await expect
      .element(screen.getByTestId("prompts-tab"))
      .toHaveTextContent("contoso.com r1/finding");
  }
});

it("opens on the website picked in Issues and shares its own pick back", async () => {
  setup(true, [config("a", 2), config("b", 3)]);
  setActiveDomain("fixture", "b");
  await using screen = await render(<AiVisibilityPage />, { router: "/visibility" });
  await screen.getByRole("button", { name: "contoso.com" }).click();
  await page.getByRole("menuitem", { name: "northwind.io" }).click();
  await expect.element(screen.getByRole("button", { name: "northwind.io" })).toBeVisible();
  expect(readActiveDomain("fixture")).toBe("a");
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
