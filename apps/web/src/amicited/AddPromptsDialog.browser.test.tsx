import "~/index.css";
import { StrictMode, useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import * as Cause from "effect/Cause";
import { EnvironmentId } from "@t3tools/contracts";
import type { TrackingConfig } from "@amicited/cloud-client/tracking";
import { render } from "../../test/render";
import { AddPromptsDialog } from "./AddPromptsDialog";

type Result = { _tag: "Success"; value: unknown } | { _tag: "Failure"; cause: unknown };
const state = vi.hoisted(() => ({
  configs: [] as TrackingConfig[],
  used: 0,
  plan: "Free",
  run: vi.fn(),
  save: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
  suggest: (async () => ({}) as Result) as (...args: never[]) => Promise<Result>,
}));
vi.mock("./amicitedTracking", () => ({
  countryName: () => "Czechia",
  useTracking: () => ({
    loaded: true,
    canSave: true,
    canRun: true,
    run: state.run,
    snapshot: {
      country: "CZ",
      configs: state.configs,
      runs: [],
      usage: { used: state.used, limit: 20, domains: [] },
    },
    save: state.save,
    suggest: state.suggest,
  }),
}));
vi.mock("./amicitedConnections", () => ({
  useConnections: () => ({
    loaded: true,
    snapshot: {
      connections: [
        { id: "chatgpt", status: "connected" },
        // Verified on the AI apps tab, though Connect never set the row up.
        {
          id: "perplexity",
          status: "not_set_up",
          verifications: { perplexity: { status: "passed" } },
        },
      ],
    },
  }),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => {
    const current = {
      id: "workspace",
      access: state.plan === "Enterprise" ? "full" : "free",
      plan: state.plan || undefined,
    };
    return { account: { state: "signed_in", workspaces: [current] }, current };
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
const promptsUrl = "https://app.flowhunt.io/amicited/prompts?ws=workspace&domainId=domain";
const tracked: TrackingConfig = {
  projectId: "project",
  country: "CZ",
  time: "10:30",
  engines: ["chatgpt", "claude"],
  prompts: [{ id: "p1", text: "CRM pricing", enabled: true, created: "2026-11-01" }],
};
const success = (value: unknown): Result => ({ _tag: "Success", value });
const deferred = () => {
  let resolve!: (result: Result) => void;
  const promise = new Promise<Result>((done) => (resolve = done));
  return { promise, resolve };
};

function setup({ configs = [tracked], used = 1, plan = "Free" } = {}) {
  state.configs = configs;
  state.run.mockReset().mockResolvedValue(success("started"));
  state.used = used;
  state.plan = plan;
  const save = vi.fn(async () => success({ status: "saved" }));
  const suggest = vi.fn(async () => success([]));
  state.save = save;
  state.suggest = suggest;
  return { save, suggest, onClose: vi.fn() };
}

const savedTexts = (save: ReturnType<typeof setup>["save"]) =>
  (
    save.mock.calls[0] as unknown as [{ input: { config: TrackingConfig } }]
  )[0].input.config.prompts.map((p) => p.text);

it("adds pasted prompts, ignoring empty lines and duplicates", async () => {
  const { save, onClose } = setup();
  await using _ = await render(
    <AddPromptsDialog environmentId={environmentId} domain={domain} onClose={onClose} />,
  );
  await expect.element(page.getByText("Checked daily at 10:30")).toBeVisible();
  await expect.element(page.getByRole("img", { name: "Claude" })).toBeVisible();
  await page
    .getByLabelText("Prompts")
    .fill("Best CRM for startups\n\ncrm pricing\nbest crm for startups\nWhich CRM has an API?");
  await expect.element(page.getByText("2 detected")).toBeVisible();
  await expect.element(page.getByText(/^3 of 20 after adding$/)).toBeVisible();
  await page.getByRole("button", { name: "Add 2 prompts" }).click();
  await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
  expect(savedTexts(save)).toEqual([
    "CRM pricing",
    "Best CRM for startups",
    "Which CRM has an API?",
  ]);
  // Adding a prompt must not opt the website back into apps unchecked during onboarding.
  expect(
    (save.mock.calls[0] as unknown as [{ input: { config: TrackingConfig } }])[0].input.config
      .engines,
  ).toEqual(tracked.engines);
});

it("lets the user pick from an uploaded CSV", async () => {
  const { save } = setup();
  await using _ = await render(
    <AddPromptsDialog environmentId={environmentId} domain={domain} onClose={() => {}} />,
  );
  await page.getByRole("button", { name: /Upload CSV/ }).click();
  const input = document.querySelector<HTMLInputElement>('input[type="file"]')!;
  await userEvent.upload(
    input,
    new File(
      ['Prompt,Volume\n"Best CRM, for startups",10\nCRM pricing,5\nCRM with an API,3'],
      "p.csv",
      {
        type: "text/csv",
      },
    ),
  );
  await expect
    .element(page.getByRole("checkbox", { name: "Best CRM, for startups" }))
    .toBeChecked();
  await page.getByRole("checkbox", { name: "CRM with an API" }).click();
  await page.getByRole("button", { name: "Add 1 prompt" }).click();
  await vi.waitFor(() =>
    expect(savedTexts(save)).toEqual(["CRM pricing", "Best CRM, for startups"]),
  );
});

it("shows generation progress, appends more suggestions, and retries a failure", async () => {
  const { suggest } = setup();
  await using _ = await render(
    <AddPromptsDialog environmentId={environmentId} domain={domain} onClose={() => {}} />,
  );
  await page.getByRole("button", { name: /Generate from URL/ }).click();
  expect(suggest).not.toHaveBeenCalled();

  const first = deferred();
  suggest.mockReturnValueOnce(first.promise);
  await page.getByRole("button", { name: "Generate", exact: true }).click();
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Generating prompts from northwind.io");
  first.resolve(success(["Best CRM for startups", "CRM pricing"]));
  await expect.element(page.getByRole("checkbox", { name: "Best CRM for startups" })).toBeChecked();
  await expect.element(page.getByRole("checkbox", { name: "CRM pricing" })).not.toBeInTheDocument();

  suggest.mockResolvedValueOnce({
    _tag: "Failure",
    cause: Cause.fail({ message: "Could not read northwind.io." }),
  });
  await page.getByRole("button", { name: "Generate more" }).click();
  await expect
    .element(page.getByRole("alert"))
    .toMatchTextContent(/^Could not read northwind\.io\.Try again$/);
  expect(suggest).toHaveBeenLastCalledWith({
    environmentId,
    input: {
      projectId: "project",
      url: "https://northwind.io",
      avoid: ["CRM pricing", "Best CRM for startups"],
    },
  });

  suggest.mockResolvedValueOnce(success(["Best CRM for startups", "CRM with an API"]));
  await page.getByRole("button", { name: "Try again" }).click();
  await expect.element(page.getByRole("checkbox", { name: "CRM with an API" })).toBeChecked();
  expect(page.getByRole("checkbox").all()).toHaveLength(2);
  await expect.element(page.getByRole("button", { name: "Add 2 prompts" })).toBeEnabled();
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
  { plan: "Enterprise", link: "Open AmICited", url: promptsUrl },
])(
  "shows $link at the daily prompt limit and opens cloud prompts for other countries",
  async ({ plan, link, url }) => {
    const { save } = setup({ used: 19, plan });
    await using _ = await render(
      <AddPromptsDialog environmentId={environmentId} domain={domain} onClose={() => {}} />,
    );
    await page.getByLabelText("Prompts").fill("One\nTwo");
    await expect
      .element(page.getByRole("alert"))
      .toMatchTextContent(/^Only 1 more fit in 20 a day/);
    await expect.element(page.getByRole("link", { name: link })).toHaveAttribute("href", url);
    if (plan !== "Free")
      await expect
        .element(page.getByRole("link", { name: /Start 7-day trial/ }))
        .not.toBeInTheDocument();
    await expect.element(page.getByRole("button", { name: "Add 2 prompts" })).toBeDisabled();

    await page.getByLabelText("Prompts").fill("One");
    save.mockResolvedValueOnce(
      success({ status: "limit_reached", usage: { used: 20, limit: 20, domains: [] } }),
    );
    await page.getByRole("button", { name: "Add 1 prompt" }).click();
    await expect.element(page.getByRole("alert")).toMatchTextContent(/^No free prompts left today/);
    await expect.element(page.getByRole("link", { name: link })).toHaveAttribute("href", url);

    using open = vi.spyOn(window, "open").mockReturnValue(null);
    await page.getByRole("button", { name: "Asked from Czechia" }).click();
    await expect
      .element(page.getByRole("menuitem", { name: /^Czechia \(this computer\)/ }))
      .toMatchTextContent(/No free prompts left today/);
    await page.getByRole("menuitem", { name: /^Other countries.*Open AmICited$/ }).click();
    expect(open).toHaveBeenCalledWith(promptsUrl, "_blank", "noopener,noreferrer");
  },
);

function Reopenable() {
  const [open, setOpen] = useState(true);
  return open ? (
    <AddPromptsDialog
      environmentId={environmentId}
      domain={domain}
      onClose={() => setOpen(false)}
    />
  ) : (
    <button type="button" onClick={() => setOpen(true)}>
      Reopen
    </button>
  );
}

it("generates a new website's first prompts once on open and drops a result that arrives after closing", async () => {
  const { suggest } = setup({ configs: [], used: 0 });
  const late = deferred();
  const next = deferred();
  suggest.mockReturnValueOnce(late.promise).mockReturnValueOnce(next.promise);
  // StrictMode remounts effects, as a dev build does.
  await using screen = await render(
    <StrictMode>
      <Reopenable />
    </StrictMode>,
  );
  await expect
    .element(page.getByRole("status"))
    .toHaveTextContent("Generating prompts from northwind.io");
  await expect
    .element(page.getByRole("button", { name: /Generate from URL/ }))
    .toHaveAttribute("aria-pressed", "true");
  await screen.rerender(
    <StrictMode>
      <Reopenable />
    </StrictMode>,
  );
  expect(suggest).toHaveBeenCalledTimes(1);

  await page.getByRole("button", { name: "Cancel" }).click();
  await screen.getByRole("button", { name: "Reopen" }).click();
  await vi.waitFor(() => expect(suggest).toHaveBeenCalledTimes(2));
  late.resolve(success(["Stale prompt"]));
  next.resolve(success(["Fresh prompt"]));
  await expect.element(page.getByRole("checkbox", { name: "Fresh prompt" })).toBeChecked();
  await expect.element(page.getByText("Stale prompt")).not.toBeInTheDocument();
});

it.each(["Enterprise", ""])(
  "waits for the first save and leaves generation opt-in for plan %j",
  async (plan) => {
    const { suggest, save } = setup({ configs: [], used: 0, plan });
    const pending = deferred();
    save.mockReturnValueOnce(pending.promise);
    const started = vi.fn();
    await using screen = await render(
      <AddPromptsDialog
        environmentId={environmentId}
        domain={domain}
        onClose={() => {}}
        onStarted={started}
      />,
    );
    await screen.getByRole("button", { name: /Paste prompts/ }).click();
    expect(suggest).not.toHaveBeenCalled();
    await page.getByLabelText("Prompts").fill("Which tools track AI search?");
    await page.getByRole("button", { name: "Add and run now" }).click();
    expect(state.run).not.toHaveBeenCalled();
    pending.resolve(success({ status: "saved" }));
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(state.run).toHaveBeenCalledExactlyOnceWith({
      environmentId,
      input: { projectId: domain.projectId },
    });
  },
);
