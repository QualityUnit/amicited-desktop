import { expect, it, vi } from "vite-plus/test";
import { render } from "../../test/render";
import { AccountGateScreen } from "./AccountGateScreen";
import type { ComponentProps } from "react";
function setup() {
  return {
    account: { state: "signed_out", signingIn: false, workspaces: [] },
    current: undefined,
    actions: { canManage: true, add: vi.fn(), cancel: vi.fn(), reopen: vi.fn() },
  } satisfies ComponentProps<typeof AccountGateScreen>;
}
it("shows the local allowance before starting account sign-in", async () => {
  const props = setup();
  await using screen = await render(<AccountGateScreen {...props} />);
  await expect.element(screen.getByText(/20 free prompts a day on this computer/)).toBeVisible();
  await screen.getByRole("button", { name: "Continue with AmICited" }).click();
  expect(props.actions.add).toHaveBeenCalledOnce();
});
it("allows cancellation and reopening while browser sign-in is pending", async () => {
  const props = setup();
  await using screen = await render(
    <AccountGateScreen {...props} account={{ ...props.account, signingIn: true }} />,
  );
  await screen.getByRole("button", { name: "Cancel" }).click();
  await screen.getByRole("button", { name: "Reopen sign-in" }).click();
  expect(props.actions.cancel).toHaveBeenCalledOnce();
  expect(props.actions.reopen).toHaveBeenCalledOnce();
});
it("explains paused tracking for a rejected session", async () => {
  const props = setup();
  await using screen = await render(
    <AccountGateScreen {...props} account={{ ...props.account, state: "session_ended" }} />,
  );
  await expect.element(screen.getByRole("heading", { name: "Sign in again" })).toBeVisible();
  await expect.element(screen.getByText(/Daily checks are paused/)).toBeVisible();
});
