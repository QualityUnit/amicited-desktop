import { useState } from "react";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import { render } from "../../test/render";
import "../index.css";
import {
  AllowedToolApprovalRow,
  ToolApprovalCard,
  type ToolApprovalPresentation,
} from "./ToolApprovalCard";

const presentation: ToolApprovalPresentation = {
  app: "Linear",
  title: "Create issue in Linear",
  subtitle: "create_issue",
  arguments: { title: "New issue" },
};

it("supports keyboard and menu decisions, managed and delete controls, and Undo", async () => {
  const accept = vi.fn();
  const undo = vi.fn(async () => {});
  function Scenario() {
    const [resolved, setResolved] = useState(false);
    return resolved ? (
      <AllowedToolApprovalRow result={{ presentation, always: { family: "Linear", undo } }} />
    ) : (
      <ToolApprovalCard
        presentation={presentation}
        supportsSession
        always={{ label: "Always allow Linear", subtitle: "Every Linear tool, in all chats" }}
        onChoice={async (choice) => {
          accept(choice);
          if (choice === "acceptAlways") setResolved(true);
        }}
      />
    );
  }
  await using screen = await render(<Scenario />);
  await screen
    .getByRole("region", { name: /approval for/i })
    .element()
    .focus();
  await userEvent.keyboard("{Enter}");
  await vi.waitFor(() => expect(accept).toHaveBeenLastCalledWith("accept"));

  await screen.getByRole("button", { name: "More approval options" }).click();
  await page.getByRole("menuitem", { name: "Allow in this chat" }).click();
  await vi.waitFor(() => expect(accept).toHaveBeenLastCalledWith("acceptForSession"));

  await screen.getByRole("button", { name: "More approval options" }).click();
  await page.getByRole("menuitem", { name: /always allow linear/i }).click();
  await screen.getByRole("button", { name: "Undo" }).click();
  expect(undo).toHaveBeenCalledOnce();
  await expect.element(screen.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  await expect.element(screen.getByText("Allowed", { exact: true })).toBeVisible();

  await screen.rerender(
    <ToolApprovalCard
      presentation={presentation}
      always={{ label: "Always allow Linear", subtitle: "", locked: true }}
      onChoice={async (choice) => {
        accept(choice);
      }}
    />,
  );
  await screen.getByRole("button", { name: "More approval options" }).click();
  await expect.element(page.getByRole("menuitem", { name: /always allow linear/i })).toBeDisabled();
  await expect
    .element(page.getByRole("menuitem", { name: "Allow in this chat" }))
    .not.toBeInTheDocument();
  await userEvent.keyboard("{Escape}");

  await screen.rerender(
    <ToolApprovalCard
      presentation={{ ...presentation, oneTimeAction: "Delete" }}
      supportsSession
      always={{ label: "Always allow Linear", subtitle: "" }}
      onChoice={async (choice) => {
        accept(choice);
      }}
    />,
  );
  await expect
    .element(screen.getByRole("button", { name: "More approval options" }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Delete" }).click();
  expect(accept).toHaveBeenLastCalledWith("accept");
});
