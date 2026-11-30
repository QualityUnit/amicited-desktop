import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import type { TrackingAnswer, TrackingConfig } from "@amicited/cloud-client/tracking";
import type { PromptDetail } from "@amicited/cloud-client/visibility";
import { render } from "../../test/render";
import { PromptDetailView } from "./AiVisibilityPromptDetail";

type Result = { _tag: "Success"; value: unknown };
const state = vi.hoisted(() => ({
  config: null as TrackingConfig | null,
  read: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
  save: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
  detail: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
  openExternal: (async () => true) as (url: string) => Promise<boolean>,
}));
vi.mock("../hooks/useHandleNewThread", () => ({ useNewThreadHandler: () => async () => null }));
vi.mock("../state/use-atom-command", () => ({ useAtomCommand: () => state.read }));
vi.mock("../localApi", () => ({
  createLocalApi: () => ({ shell: { openExternal: state.openExternal } }),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({ account: null, current: undefined }),
}));
vi.mock("./amicitedTracking", () => ({
  BudgetBar: () => null,
  countryName: () => "Czechia",
  AnswerDialog: ({ answer }: { answer: TrackingAnswer | null }) =>
    answer ? <p data-testid="answer">{answer.excerpt}</p> : null,
  useTracking: () => ({
    loaded: true,
    canSave: true,
    snapshot: {
      country: "CZ",
      configs: state.config ? [state.config] : [],
      runs: [],
      usage: { used: 2, limit: 20, domains: [] },
    },
    save: state.save,
    detail: state.detail,
  }),
}));
vi.mock("./amicitedConnections", () => ({
  useConnections: () => ({ snapshot: { connections: [] } }),
}));

const environmentId = EnvironmentId.make("fixture");
const domain = {
  projectId: "project",
  hostname: "northwind.io",
  brand: "Northwind",
  connectionRef: "workspace",
};
const config: TrackingConfig = {
  projectId: "project",
  country: "CZ",
  time: "09:00",
  engines: ["chatgpt", "perplexity"],
  prompts: [
    { id: "p1", text: "Best CRM for startups", enabled: true, created: "2026-11-01" },
    { id: "p2", text: "CRM pricing", enabled: true, created: "2026-11-01" },
  ],
};
const answered = { status: "answered", reason: null } as const;
const result = (overrides: Partial<PromptDetail> = {}): PromptDetail => ({
  projectId: "project",
  promptId: "p1",
  from: "2026-11-23",
  to: "2026-11-29",
  answers: 3,
  lastDay: "2026-11-29",
  lastCheckedAt: "2026-11-29T09:03:00Z",
  shareOfVoice: 50,
  position: 2,
  citations: 2,
  citedAnswers: 2,
  appsAnswered: 2,
  appsCited: 2,
  days: [
    {
      day: "2026-11-28",
      checks: [
        { engine: "chatgpt", ...answered, named: true, position: 2, citations: 1 },
        { engine: "perplexity", ...answered, named: false, position: null, citations: 0 },
      ],
    },
    {
      day: "2026-11-29",
      checks: [
        { engine: "chatgpt", status: "needs_sign_in", named: false, position: null, citations: 0 },
        { engine: "perplexity", ...answered, named: true, position: null, citations: 1 },
      ],
    },
  ],
  brands: [
    {
      name: "Northwind",
      share: 50,
      you: true,
      days: [{ day: "2026-11-28", share: 33.3 }],
      engines: [
        { engine: "chatgpt", days: [{ day: "2026-11-28", share: 50 }] },
        { engine: "perplexity", days: [{ day: "2026-11-28", share: 0 }] },
      ],
    },
    {
      name: "HubSpot",
      share: 25,
      you: false,
      days: [{ day: "2026-11-28", share: 33.3 }],
      engines: [
        { engine: "chatgpt", days: [{ day: "2026-11-28", share: 50 }] },
        { engine: "perplexity", days: [{ day: "2026-11-28", share: 0 }] },
      ],
    },
  ],
  domains: [
    { domain: "northwind.io", count: 2, you: true },
    { domain: "g2.com", count: 1, you: false },
  ],
  latest: [
    {
      engine: "chatgpt",
      ...answered,
      named: true,
      position: 2,
      citations: 1,
      runId: "run-28",
      day: "2026-11-28",
      capturedAt: "2026-11-28T09:00:00Z",
      excerpt: "1. HubSpot 2. Northwind",
      sources: [{ url: "https://g2.com/crm", domain: "g2.com" }],
    },
    {
      engine: "perplexity",
      status: "blocked",
      named: false,
      position: null,
      citations: 0,
      runId: "run-29",
      day: "2026-11-29",
      capturedAt: "2026-11-29T09:03:00Z",
      reason: "locator.click: Timeout 30000ms exceeded",
      excerpt: "",
      sources: [],
    },
  ],
  ...overrides,
});

function setup(detail: PromptDetail | null = result()) {
  state.config = config;
  const read = vi.fn(async () => ({ _tag: "Success" as const, value: detail as unknown }));
  const save = vi.fn(async () => ({ _tag: "Success" as const, value: { status: "saved" } }));
  const answer = vi.fn(async () => ({
    _tag: "Success" as const,
    value: {
      answers: [{ promptId: "p1", engine: "chatgpt", excerpt: "The full ChatGPT answer." }],
    } as unknown,
  }));
  const openExternal = vi.fn(async () => true);
  Object.assign(state, { read, save, detail: answer, openExternal });
  return { read, save, answer, openExternal, onBack: vi.fn() };
}

const renderDetail = (onBack: () => void, days = 7) =>
  render(
    <PromptDetailView
      environmentId={environmentId}
      domain={domain}
      prompt={config.prompts[0]!}
      days={days}
      refreshKey=""
      onBack={onBack}
    />,
  );

it("shows the prompt's totals, each app per day, brands, domains and latest answers", async () => {
  const { read, answer, openExternal } = setup();
  await using screen = await renderDetail(() => {});
  await expect
    .element(screen.getByRole("heading", { name: "Best CRM for startups" }))
    .toBeVisible();
  await expect.element(screen.getByText("Cited", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByText(/^3 answers · cited by 2 of 2 apps · last checked /))
    .toBeVisible();
  expect(read).toHaveBeenCalledWith({
    environmentId,
    input: { projectId: "project", promptId: "p1", days: 7 },
  });
  await expect
    .element(screen.getByRole("region", { name: "Totals" }))
    .toHaveTextContent("Share of voice50.0%Avg position#2Citations2in 2 answersApps cited2 of 2");

  const grid = screen.getByRole("group", { name: "Results by day" });
  await expect.element(grid.getByRole("img", { name: /^ChatGPT, .+: #2$/ })).toBeVisible();
  await expect.element(grid.getByRole("img", { name: /^ChatGPT, .+: Signed out$/ })).toBeVisible();
  await expect.element(grid.getByRole("img", { name: /^Perplexity, .+: Named$/ })).toBeVisible();
  // Seven days in the period, two of them checked.
  await expect.element(grid.getByRole("img", { name: /^ChatGPT, / }).nth(6)).toBeVisible();
  await expect.element(grid.getByRole("img", { name: /: No check$/ }).nth(9)).toBeVisible();

  await expect
    .element(screen.getByRole("heading", { name: "Brand mentions", exact: true }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Perplexity", exact: true }))
    .toBeVisible();

  const chatgpt = screen.getByRole("listitem", { name: "ChatGPT", exact: true });
  await expect.element(chatgpt).toMatchTextContent(/#2.*1\. HubSpot 2\. Northwind/);
  await chatgpt.getByRole("link", { name: "g2.com" }).click();
  expect(openExternal).toHaveBeenCalledWith("https://g2.com/crm");
  await chatgpt.getByRole("button", { name: "Full answer" }).click();
  await expect.element(screen.getByTestId("answer")).toHaveTextContent("The full ChatGPT answer.");
  expect(answer).toHaveBeenCalledWith({ environmentId, input: { runId: "run-28" } });

  const perplexity = screen.getByRole("listitem", { name: "Perplexity", exact: true });
  await expect.element(perplexity).toMatchTextContent(/Blocked/);
  await expect.element(perplexity).toMatchTextContent(/The page did not respond in time\.$/);
  await expect
    .element(perplexity.getByRole("button", { name: "Full answer" }))
    .not.toBeInTheDocument();
});

it("leaves out brands without brand data, and says when the period has no answers", async () => {
  setup(result({ brands: result().brands.filter((b) => b.you), shareOfVoice: 100 }));
  {
    await using screen = await renderDetail(() => {});
    await expect.element(screen.getByRole("heading", { name: "By day" })).toBeVisible();
    await expect
      .element(screen.getByRole("heading", { name: "Brand mentions", exact: true }))
      .not.toBeInTheDocument();
  }
  setup(
    result({
      answers: 0,
      days: [],
      latest: [],
      brands: [],
      appsAnswered: 0,
      appsCited: 0,
      lastCheckedAt: null,
      lastDay: null,
    }),
  );
  {
    await using screen = await renderDetail(() => {});
    await expect.element(screen.getByText("No answers in this period")).toBeVisible();
    await expect.element(screen.getByText("Cited", { exact: true })).not.toBeInTheDocument();
    await expect.element(screen.getByRole("region", { name: "Totals" })).not.toBeInTheDocument();
  }
});

it("edits and deletes through the save path, then goes back after a delete", async () => {
  const { save, onBack } = setup();
  await using screen = await renderDetail(onBack);
  await screen.getByRole("button", { name: "Edit Best CRM for startups" }).click();
  const input = screen.getByRole("textbox", { name: "Prompt" });
  await input.fill("CRM pricing");
  await userEvent.keyboard("{Enter}");
  await expect
    .element(screen.getByRole("alert"))
    .toHaveTextContent("This prompt is already tracked.");
  expect(save).not.toHaveBeenCalled();
  await input.fill("Best CRM for a startup");
  await userEvent.keyboard("{Enter}");
  await expect.element(input).not.toBeInTheDocument();
  const saved = () =>
    (save.mock.lastCall as unknown as [{ input: { config: TrackingConfig } }])[0].input.config
      .prompts;
  expect(saved().map((p) => p.text)).toEqual(["Best CRM for a startup", "CRM pricing"]);

  await screen.getByRole("button", { name: "Delete Best CRM for startups" }).click();
  await vi.waitFor(() => expect(onBack).toHaveBeenCalledOnce());
  expect(saved().map((p) => p.id)).toEqual(["p2"]);
});
