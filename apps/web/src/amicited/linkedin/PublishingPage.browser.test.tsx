import "~/index.css";
import type { LinkedInJob, LinkedInSnapshot } from "@amicited/cloud-client/linkedin";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import { render } from "../../../test/render";
import { Schedule } from "./PublishingPage";
import type { Board } from "./usePublishing";

const id = "8c139160-4881-4c0f-b7a1-59ac9d3ca0c9";
const job: LinkedInJob = {
  job_id: id,
  account_id: id,
  account_revision: 2,
  attempt: 1,
  revision: 1,
  delivery: "assisted",
  state: "awaiting_approval",
  run_at: "2099-12-01T10:00:00Z",
  timezone: "UTC",
  reason: null,
  retry_at: null,
  evidence: "none",
  post: { kind: "article", mode: "publish", title: "A field note", body: "First draft" },
};
function snapshot(current: LinkedInJob): LinkedInSnapshot {
  return {
    workspace_id: id,
    requesting_thread: null,
    needs_review: current.state === "awaiting_approval" ? current.job_id : null,
    accounts: [
      {
        account_id: id,
        workspace_id: id,
        employee_user_id: null,
        operator_user_id: id,
        device_id: id,
        revision: 2,
        state: "enabled",
        connection_kind: "assisted",
        expires_at: null,
        plan_locked: false,
        local_label: "Lee",
        display_name: "Lee Chen",
        avatar_base64: null,
        profile_id: id,
        assisted: true,
        automatic: [],
        requested: null,
        status: "ready",
      },
    ],
    assets: [],
    capacity: { plan: "starter", used: 1, limit: 20, can_add: true },
    api_available: false,
    retired_profiles: [],
    jobs: [current],
  };
}
function setup() {
  const submitted = snapshot({ ...job, state: "awaiting_member", revision: 2 });
  const board: Board = {
    snapshot: snapshot(job),
    allowed: true,
    busy: false,
    error: undefined,
    setError: vi.fn(),
    open: vi.fn(async () => true),
    asset: async () => undefined,
    run: vi.fn(async () => submitted),
  };
  return { board, submitted };
}

it("keeps the approved handoff open when the agent review request clears", async () => {
  const { board, submitted } = setup();
  await using screen = await render(<Schedule board={board} />, { router: "/marketing-settings" });
  await screen.getByRole("checkbox", { name: /I checked the author/ }).click();
  await screen.getByRole("button", { name: "Approve and open LinkedIn" }).click();
  await screen.rerender(<Schedule board={{ ...board, snapshot: submitted }} />);
  await expect.element(screen.getByRole("button", { name: "Copy body" })).toBeVisible();
  await screen.getByRole("button", { name: "I scheduled it" }).click();
  expect(board.run).toHaveBeenLastCalledWith({
    action: "report",
    outcome: "member_scheduled",
    job_id: id,
    expected_revision: 2,
  });
});

it("requires a fresh author and content confirmation when an agent replaces the visible job", async () => {
  const { board } = setup();
  await using screen = await render(<Schedule board={board} />, { router: "/marketing-settings" });
  await screen.getByRole("checkbox", { name: /I checked the author/ }).click();
  const updated = snapshot({ ...job, revision: 2, post: { kind: "text", text: "A new version" } });
  await screen.rerender(<Schedule board={{ ...board, snapshot: updated }} />);
  await expect
    .element(screen.getByRole("button", { name: "Approve and open LinkedIn" }))
    .toBeDisabled();
});

it("keeps an assisted draft local and unsendable when Cloud pauses its author mid-edit", async () => {
  const { board } = setup();
  await using screen = await render(<Schedule board={board} />, { router: "/marketing-settings" });
  await screen.getByRole("button", { name: "New post" }).click();
  const composer = screen.getByRole("region", { name: "Prepare LinkedIn post" });
  await expect.element(composer.getByText("Lee Chen")).toBeVisible();
  await expect.element(composer.getByRole("img", { name: "Lee Chen" })).toHaveTextContent("LC");
  await expect.element(screen.getByText(/8c139160/)).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "Native article" }).click();
  const paused = snapshot(job);
  const accounts = paused.accounts.map((account) => ({
    ...account,
    state: "paused" as const,
    status: "paused" as const,
    assisted: false,
    revision: account.revision + 1,
  }));
  await screen.rerender(<Schedule board={{ ...board, snapshot: { ...paused, accounts } }} />);
  await expect.element(screen.getByRole("button", { name: "Save for review" })).toBeDisabled();
  await expect.element(screen.getByRole("button", { name: "Native article" })).toBeVisible();
});

it("crops a chosen photo locally and sends only the confirmed member and thumbnail", async () => {
  const { board } = setup();
  const accounts = board.snapshot.accounts.map((account) => ({
    ...account,
    display_name: null,
    local_label: null,
    profile_id: null,
    state: "pending" as const,
    status: "unbound" as const,
    connection_kind: null,
  }));
  const pending = { ...board, snapshot: { ...board.snapshot, accounts, jobs: [] } };
  const canvas = document.createElement("canvas");
  canvas.width = 530;
  canvas.height = 390;
  const ctx = canvas.getContext("2d")!;
  ctx.fillStyle = "blue";
  ctx.fillRect(0, 0, 530, 390);
  const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)));
  await using screen = await render(<Schedule board={pending} />, {
    router: "/marketing-settings",
  });
  await screen.getByRole("button", { name: "Connect", exact: true }).click();
  await userEvent.type(screen.getByLabelText("LinkedIn name"), "Lee Chen");
  await screen.getByRole("button", { name: "Open member sign-in" }).click();
  const consent = screen.getByRole("checkbox", { name: /I verified/ });
  await consent.click();
  const photo = screen.container.querySelector<HTMLInputElement>(
    'input[aria-label="LinkedIn profile photo"]',
  )!;
  await userEvent.upload(photo, new File([png], "private.png", { type: "image/png" }));
  await expect.element(screen.getByRole("button", { name: "Change photo" })).toBeVisible();
  await expect.element(consent).not.toBeChecked();
  await consent.click();
  await screen.getByRole("button", { name: "Confirm member" }).click();
  const command = vi.mocked(board.run).mock.lastCall?.[0];
  if (command?.action !== "connect" || !command.avatar_base64) throw new Error("Missing thumbnail");
  expect(command.label).toBe("Lee Chen");
  expect(command.avatar_base64.length).toBeLessThanOrEqual(16384);
  const jpeg = new Image();
  jpeg.src = "data:image/jpeg;base64," + command.avatar_base64;
  await jpeg.decode();
  expect([jpeg.naturalWidth, jpeg.naturalHeight]).toEqual([96, 96]);
});

it("offers a later time if Cloud's cooldown ends after the planned handoff", async () => {
  const { board } = setup();
  const retry_at = "2099-12-01T10:00:05Z";
  const limited = snapshot({ ...job, reason: "RATE_LIMITED", retry_at });
  await using screen = await render(<Schedule board={{ ...board, snapshot: limited }} />, {
    router: "/marketing-settings",
  });
  await screen.getByRole("button", { name: "Choose a new time" }).click();
  const input = screen.getByLabelText(/Scheduled time/).element() as HTMLInputElement;
  expect(Date.parse(input.value)).toBeGreaterThan(Date.parse(retry_at));
});
