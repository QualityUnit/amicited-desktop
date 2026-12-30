import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { EnvironmentId } from "@t3tools/contracts";
import { render } from "../../test/render";
import { SetupTrackingPrompts } from "./SetupTrackingPrompts";
const state = vi.hoisted(() => ({
  loaded: false,
  usedElsewhere: 0,
  limit: 20,
  save: vi.fn(),
  run: vi.fn(),
  suggest: vi.fn(),
}));
vi.mock("./amicitedAccount", () => ({
  useAmicitedAccount: () => ({ account: null, current: undefined }),
}));
vi.mock("./amicitedTracking", () => ({
  BudgetBar: () => null,
  useTracking: () => ({
    loaded: state.loaded,
    snapshot: {
      country: "SK",
      configs: state.loaded
        ? [
            {
              projectId: "project",
              country: "SK",
              time: "09:00",
              engines: ["chatgpt"],
              prompts: [
                {
                  id: "saved",
                  text: "Which analytics tools keep data in the EU?",
                  enabled: true,
                  created: "2026-11-17",
                },
              ],
            },
          ]
        : [],
      usage: { used: state.usedElsewhere + 1, limit: state.limit },
    },
    canSave: true,
    canRun: true,
    save: state.save,
    run: state.run,
    suggest: state.suggest,
  }),
}));
function setup({ loaded = true, usedElsewhere = 0, limit = 20 } = {}) {
  state.loaded = loaded;
  state.usedElsewhere = usedElsewhere;
  state.limit = limit;
  state.save.mockReset().mockResolvedValue({ _tag: "Success", value: { status: "saved" } });
  state.run.mockReset();
  state.suggest.mockReset().mockResolvedValue({ _tag: "Success", value: [] });
  return {
    domain: {
      projectId: "project",
      hostname: "northwind.io",
      brand: "Northwind",
      connectionRef: "workspace",
    },
    destination: EnvironmentId.make("fixture"),
    engines: ["chatgpt"] as const,
    cloudPrompts: [],
    onComplete: vi.fn().mockResolvedValue(undefined),
  };
}

it("adds a prompt as a text field that counts once written, and schedules without a first-check run", async () => {
  const props = setup({ loaded: false });
  await using screen = await render(<SetupTrackingPrompts {...props} />);
  await expect.element(screen.getByRole("status")).toBeVisible();
  state.loaded = true;
  await screen.rerender(<SetupTrackingPrompts {...props} />);
  await expect.element(screen.getByRole("checkbox", { name: /Which analytics/ })).toBeChecked();

  const addPrompt = screen.getByRole("button", { name: "Add a prompt" });
  const prompt = screen.getByRole("textbox", { name: "Prompt" });
  const schedule = screen.getByRole("button", { name: "Wait until 09:00" });
  await addPrompt.click();
  await expect.element(prompt).toHaveFocus();
  await userEvent.tab();
  await expect.element(prompt).toBeVisible();
  await expect.element(screen.getByText(/1 of 20 free prompts a day/)).toBeVisible();
  await expect.element(addPrompt).toBeDisabled();
  await expect.element(schedule).toBeDisabled();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Write or remove the empty prompt." }))
    .toBeVisible();

  await prompt.fill("How do I choose an analytics tool?");
  await expect.element(screen.getByText(/2 of 20 free prompts a day/)).toBeVisible();
  await screen.getByRole("button", { name: "2 daily checks" }).click();
  await expect.element(page.getByText("2 prompts × ChatGPT")).toBeVisible();
  await expect.element(page.getByText(/once you link this website/)).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await schedule.click();
  await vi.waitFor(() => expect(props.onComplete).toHaveBeenCalledWith(undefined));
  expect(state.run).not.toHaveBeenCalled();
});

it("stops adding at the shared limit and says why finishing is blocked", async () => {
  const props = setup({ usedElsewhere: 3, limit: 3 });
  await using screen = await render(<SetupTrackingPrompts {...props} />);
  const run = screen.getByRole("button", { name: "Run first check" });
  await expect.element(screen.getByRole("button", { name: "Add a prompt" })).toBeDisabled();
  await expect.element(run).toBeDisabled();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Uncheck 1 prompt to fit 3 a day." }))
    .toBeVisible();

  await screen.getByRole("checkbox", { name: /Which analytics/ }).click();
  await expect.element(run).toBeDisabled();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Choose at least one prompt to track." }))
    .toBeVisible();
});

it("excludes cloud checks and saves only selected local suggestions within the shared limit", async () => {
  const props = setup({ usedElsewhere: 18 });
  state.suggest.mockResolvedValue({
    _tag: "Success",
    value: ["Cloud   question", "First question", "Second question"],
  });
  await using screen = await render(
    <SetupTrackingPrompts
      {...props}
      domain={{ ...props.domain, projectId: "another" }}
      cloudPrompts={["Cloud question"]}
    />,
  );
  expect(state.suggest).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Suggest new prompts" }).click();
  await expect
    .element(screen.getByRole("checkbox", { name: /Cloud question/i }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByRole("checkbox", { name: /Second question/ })).not.toBeChecked();
  await screen.getByRole("checkbox", { name: "Clear all" }).click();
  await screen.getByText("Select all").click();
  await expect.element(screen.getByRole("checkbox", { name: /First question/ })).toBeChecked();
  await expect.element(screen.getByRole("checkbox", { name: /Second question/ })).not.toBeChecked();
  await screen.getByRole("button", { name: "Run first check" }).click();
  await vi.waitFor(() => expect(state.save).toHaveBeenCalledOnce());
  expect(state.save.mock.lastCall?.[0].input.config.prompts).toEqual([
    expect.objectContaining({ text: "First question", enabled: true }),
  ]);
});

it("updates the country menu as selections fill or free the shared allowance", async () => {
  const props = setup({ usedElsewhere: 19 });
  await using screen = await render(<SetupTrackingPrompts {...props} />);
  const country = screen.getByRole("button", { name: /Asked from/ });
  await country.click();
  const local = page.getByRole("menuitem", { name: /this computer/ });
  const more = page.getByRole("menuitem", { name: /More than 20 prompts/ });
  await expect.element(local).toMatchTextContent(/No free prompts left today/);
  await expect.element(more).toBeVisible();
  await userEvent.keyboard("{Escape}");
  await screen.getByRole("checkbox", { name: /Which analytics/ }).click();
  await country.click();
  await expect.element(local).toMatchTextContent(/1 of 20 left today/);
  await expect.element(more).not.toBeInTheDocument();
});
