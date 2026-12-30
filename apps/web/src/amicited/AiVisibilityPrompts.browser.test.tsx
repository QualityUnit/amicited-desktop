import "~/index.css";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import type { TrackingAnswer, TrackingConfig, TrackingRun } from "@amicited/cloud-client/tracking";
import { createUpsellGate } from "@amicited/cloud-client/upsell";
import { act, render } from "../../test/render";
import { AiVisibilityPrompts } from "./AiVisibilityPrompts";

type Result = { _tag: "Success"; value: unknown };
const state = vi.hoisted(() => ({
  configs: [] as TrackingConfig[],
  runs: [] as TrackingRun[],
  plan: "Free",
  used: 3,
  save: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
}));
vi.mock("./siteAuditState", () => ({
  useIssues: () => ({
    issues: [
      {
        id: "finding",
        projectId: "project",
        fingerprint: "tracking:chatgpt:competitor",
        evidence: {
          questions: ["Best CRM for startups", "CRM pricing"],
          destination: "/prompts?site=project&run=run-1",
        },
      },
    ],
  }),
}));
vi.mock("./amicitedTracking", () => ({
  BudgetBar: () => null,
  countryName: () => "Czechia",
  AnswerDialog: ({ answer, cloudUrl }: { answer: TrackingAnswer | null; cloudUrl?: string }) =>
    answer ? (
      <p data-testid="answer">
        {answer.engine} #{answer.position} {cloudUrl}
      </p>
    ) : null,
  useTracking: () => ({
    loaded: true,
    canSave: true,
    snapshot: {
      country: "CZ",
      configs: state.configs,
      runs: state.runs,
      usage: { used: state.used, limit: 20, domains: [] },
    },
    detail: async () => ({ _tag: "Success", value: state.runs[0] }),
    save: state.save,
    suggest: async () => ({ _tag: "Success", value: [] }),
  }),
}));
vi.mock("./amicitedConnections", () => ({
  useConnections: () => ({ snapshot: { connections: [] } }),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => {
    const current = { id: "current", access: "free", plan: "Free" };
    const workspace = {
      id: "workspace",
      access: ["Enterprise", "Pro", "Trial"].includes(state.plan) ? "full" : "free",
      plan: state.plan,
    };
    return { account: { state: "signed_in", workspaces: [current, workspace] }, current };
  },
}));

const environmentId = EnvironmentId.make("fixture");
const domain = {
  projectId: "project",
  hostname: "northwind.io",
  brand: "Northwind",
  connectionRef: "workspace",
  workspaceId: "workspace",
  domainId: "domain",
};
const config: TrackingConfig = {
  projectId: "project",
  country: "CZ",
  time: "09:00",
  engines: ["chatgpt", "perplexity"],
  prompts: [
    {
      id: "p1",
      text: "Best CRM for startups",
      enabled: true,
      created: "2026-11-01",
      cloudId: "cloud-p1",
    },
    { id: "p2", text: "CRM pricing", enabled: true, created: "2026-11-01" },
    { id: "p3", text: "CRM with an API", enabled: false, created: "2026-11-01" },
  ],
};
const asked = (engine: TrackingAnswer["engine"], named: boolean): TrackingAnswer => ({
  promptId: "p1",
  prompt: "Best CRM for startups",
  engine,
  status: "answered",
  mentioned: named,
  position: named ? 1 : null,
  competitorsMentioned: [],
});
const checked: TrackingRun = {
  id: "run-1",
  projectId: "project",
  day: "2026-11-28",
  status: "complete",
  total: 4,
  answers: [asked("chatgpt", true), asked("perplexity", false)],
};

function setup({ configs = [config], runs = [checked], plan = "Free" } = {}) {
  state.configs = configs;
  state.runs = runs;
  state.plan = plan;
  state.used = 3;
  const save = vi.fn(async () => ({
    _tag: "Success" as const,
    value: { status: "saved" } as unknown,
  }));
  state.save = save;
  return { save, onAddingChange: vi.fn() };
}

const renderTab = (onAddingChange: (open: boolean) => void) =>
  render(
    <AiVisibilityPrompts
      environmentId={environmentId}
      domain={domain}
      adding={false}
      onAddingChange={onAddingChange}
      onCloseEvidence={() => {}}
    />,
  );

const savedPrompts = (save: ReturnType<typeof setup>["save"]) =>
  (save.mock.lastCall as unknown as [{ input: { config: TrackingConfig } }])[0].input.config
    .prompts;

it("shows each prompt's latest check, its asks, and links a synced prompt to AmICited", async () => {
  setup();
  using open = vi.spyOn(window, "open").mockReturnValue(null);
  await using screen = await renderTab(() => {});
  const measured = screen.getByRole("row", { name: /Best CRM for startups/ });
  await expect.element(measured).toMatchTextContent(/Named in 1 of 2#1$/);
  await expect
    .element(measured.getByRole("button", { name: "Perplexity: not named" }))
    .toBeEnabled();
  const unmeasured = screen.getByRole("row", { name: /CRM pricing/ });
  await expect.element(unmeasured).toMatchTextContent(/CRM pricing–$/);
  await expect
    .element(unmeasured.getByRole("button", { name: "ChatGPT: no answer yet" }))
    .toBeDisabled();
  // Only a prompt the cloud already knows has a page to open.
  await expect
    .element(unmeasured.getByRole("button", { name: "Open CRM pricing in AmICited" }))
    .not.toBeInTheDocument();

  const cloudUrl =
    "https://app.flowhunt.io/amicited/prompts?ws=workspace&domainId=domain&prompt=cloud-p1";
  await measured.getByRole("button", { name: "ChatGPT: named" }).click();
  await expect.element(screen.getByTestId("answer")).toHaveTextContent(`chatgpt #1 ${cloudUrl}`);
  await measured.getByRole("button", { name: "Open Best CRM for startups in AmICited" }).click();
  expect(open).toHaveBeenCalledWith(cloudUrl, "_blank", "noopener,noreferrer");

  await screen.getByRole("textbox", { name: "Search prompts" }).fill("pricing");
  await expect.element(screen.getByRole("row", { name: /Best CRM/ })).not.toBeInTheDocument();
  await expect.element(screen.getByRole("row", { name: /CRM pricing/ })).toBeVisible();
});

it("edits inline and deletes through the save path", async () => {
  const { save } = setup();
  await using screen = await renderTab(() => {});
  await screen.getByRole("button", { name: "Edit CRM pricing" }).click();
  const input = screen.getByRole("textbox", { name: "Prompt" });
  await input.fill("CRM prices");
  await userEvent.keyboard("{Escape}");
  await expect.element(input).not.toBeInTheDocument();

  await screen.getByRole("button", { name: "Edit CRM pricing" }).click();
  await input.fill("  ");
  await userEvent.keyboard("{Enter}");
  expect(save).not.toHaveBeenCalled();
  await input.fill("CRM prices in 2026");
  await userEvent.keyboard("{Enter}");
  await expect.element(input).not.toBeInTheDocument();
  expect(savedPrompts(save).map((p) => p.text)).toEqual([
    "Best CRM for startups",
    "CRM prices in 2026",
    "CRM with an API",
  ]);

  await screen.getByRole("button", { name: "Delete Best CRM for startups" }).click();
  await vi.waitFor(() => expect(save).toHaveBeenCalledTimes(2));
  expect(savedPrompts(save).map((p) => p.id)).toEqual(["p2", "p3"]);
});

it.each([
  {
    plan: "Free",
    link: "Start 7-day trial",
    url: "https://app.flowhunt.io/amicited/subscription?ws=workspace",
  },
  {
    plan: "Starter",
    link: "Upgrade plan",
    url: "https://app.flowhunt.io/amicited/subscription?ws=workspace",
  },
  {
    plan: "Enterprise",
    link: "Open AmICited",
    url: "https://app.flowhunt.io/amicited/prompts?ws=workspace&domainId=domain",
  },
])("links to $link only after the computer reaches its limit", async ({ plan, link, url }) => {
  const { save } = setup({ plan });
  save.mockResolvedValueOnce({
    _tag: "Success",
    value: { status: "limit_reached", usage: { used: 20, limit: 20, domains: [] } },
  });
  await using screen = await renderTab(() => {});
  await expect.element(screen.getByRole("link", { name: link })).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Paused, resume CRM with an API" }).click();
  const notice = screen.getByRole("alert");
  await expect.element(notice).toMatchTextContent(/^No free prompts left today/);
  await expect.element(notice.getByRole("link", { name: link })).toHaveAttribute("href", url);
  const gate = createUpsellGate(localStorage, sessionStorage);
  try {
    await act(() => {
      gate.dismiss();
    });
    await expect.element(notice).toMatchTextContent(/^No free prompts left today/);
    if (plan === "Enterprise") {
      await expect.element(notice.getByRole("link", { name: link })).toBeVisible();
    } else {
      await expect.element(screen.getByRole("link", { name: link })).not.toBeInTheDocument();
    }
  } finally {
    await act(() => gate.restore());
  }
  await expect.element(notice.getByRole("link", { name: link })).toBeVisible();
  if (plan !== "Free")
    await expect
      .element(screen.getByRole("link", { name: /Start 7-day trial/ }))
      .not.toBeInTheDocument();
  expect(savedPrompts(save).find((p) => p.id === "p3")?.enabled).toBe(true);
});

it("keeps trial offers hidden until the shared local limit is reached", async () => {
  const prompt = (id: string) => ({ id, text: id, enabled: true, created: "2026-11-01" });
  setup({
    plan: "Trial",
    configs: [{ ...config, prompts: [...config.prompts, prompt("p4"), prompt("p5")] }],
  });
  await using screen = await renderTab(() => {});
  await expect.element(screen.getByRole("link", { name: /Upgrade/ })).not.toBeInTheDocument();
  state.used = 20;
  await screen.rerender(
    <AiVisibilityPrompts
      environmentId={environmentId}
      domain={domain}
      adding={false}
      onAddingChange={() => {}}
      onCloseEvidence={() => {}}
    />,
  );
  await expect
    .element(screen.getByRole("link", { name: "Upgrade to Pro" }))
    .toHaveAttribute("href", "https://app.flowhunt.io/amicited/subscription?ws=workspace");
});

it("offers adding prompts on an empty website", async () => {
  const { onAddingChange } = setup({ configs: [], runs: [] });
  await using screen = await renderTab(onAddingChange);
  await expect.element(screen.getByText("No local prompts yet")).toBeVisible();
  await screen.getByRole("button", { name: "Add prompts" }).click();
  expect(onAddingChange).toHaveBeenCalledWith(true);
});

it("limits issue answers to the affected app and prompts and keeps full checks accessible", async () => {
  setup({
    runs: [
      {
        ...checked,
        answers: [
          ...checked.answers,
          { ...asked("chatgpt", false), promptId: "p2", prompt: "CRM pricing" },
          { ...asked("chatgpt", false), promptId: "p3", prompt: "CRM with an API" },
        ],
      },
    ],
  });
  const tab = (issue?: string) => (
    <AiVisibilityPrompts
      environmentId={environmentId}
      domain={domain}
      adding={false}
      onAddingChange={() => {}}
      onCloseEvidence={() => {}}
      evidenceRunId="run-1"
      evidenceIssueId={issue}
    />
  );
  await using screen = await render(tab("finding"));
  const check = screen.getByRole("region", { name: "Saved check" });
  await expect.element(check.getByText("2 affected answers")).toBeVisible();
  await expect.element(check.getByText(/Perplexity/)).not.toBeInTheDocument();
  await expect.element(check.getByText(/CRM with an API/)).not.toBeInTheDocument();
  await check.getByRole("button", { name: /Best CRM for startups/ }).click();
  await expect
    .element(screen.getByTestId("answer"))
    .toMatchTextContent(/^chatgpt #1 .*prompt=cloud-p1$/);
  await check.getByRole("button", { name: /CRM pricing/ }).click();
  await expect
    .element(screen.getByTestId("answer"))
    .toHaveTextContent(
      "chatgpt # https://app.flowhunt.io/amicited/prompts?ws=workspace&domainId=domain",
    );
  await screen.rerender(tab("missing"));
  await expect.element(check.getByText(/No matching answers/)).toBeVisible();
  await expect.element(check.getByText(/Best CRM for startups/)).not.toBeInTheDocument();
  await screen.rerender(tab());
  await expect.element(check.getByRole("button", { name: /Perplexity/ })).toBeVisible();
  await expect.element(check.getByRole("button", { name: /CRM with an API/ })).toBeVisible();
});
