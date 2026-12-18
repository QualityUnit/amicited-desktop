import { defaultWorkerSettings, type WorkerHistory } from "@amicited/cloud-client/workers";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { UsagePage } from "./UsagePage";
import { WorkerUsageTimeline } from "./WorkerUsageTimeline";
import { WorkerSettingsPanel } from "../../amicited/workers/WorkerSettings";
import type { WorkersController } from "../../amicited/workers/workerRpc";

vi.mock(import("../../env"), () => ({ isElectron: true, isSecretsFeatureEnabled: false }));
vi.mock(import("../../amicited/workers/workerRpc"), () => ({
  useWorkers: () => controller(),
}));

const completed: WorkerHistory = {
  assignmentId: "personal-done",
  slot: 1,
  kind: "ads.discover",
  status: "completed",
  finishedAt: "2026-03-24T11:00:00Z",
  durationMs: 1800,
  community: false,
};
const unavailable: WorkerHistory = {
  ...completed,
  assignmentId: "provider-blocked",
  finishedAt: "2026-03-24T11:01:00Z",
  durationMs: 4700,
  adDiscovery: { platform: "meta", outcome: "access_denied" },
};
const failed: WorkerHistory = {
  assignmentId: "community-failed",
  slot: 2,
  kind: "website.extract_links",
  status: "failed",
  finishedAt: "2026-03-24T12:40:00Z",
  community: true,
};

function controller(): WorkersController {
  return {
    snapshot: {
      supported: true,
      browserReady: true,
      settings: defaultWorkerSettings,
      running: true,
      status: "active",
      reason: null,
      profile: "wifi",
      bytesToday: 0,
      remainingBytes: null,
      downloadMbps: 0,
      uploadMbps: 0,
      cpuPercent: null,
      memoryMb: null,
      maxWorkers: 2,
      workers: [],
      earnings: {
        day: makeWindow(1).untilDay,
        earnedToday: 0,
        earnedAllTime: 0,
        available: 0,
        pending: 0,
        held: 0,
        slots: [],
        history: [],
      },
      earningsStatus: "fresh",
      history: [failed, unavailable, completed],
    },
    offline: false,
    canRun: true,
    canUpdate: true,
    canReview: true,
    canInstallBrowser: true,
    run: async () => true,
    update: async () => true,
    review: async () => true,
    installBrowser: async () => true,
    frame: async () => null,
  };
}

it("opens the Workers tab by URL with no provider data and leaves it when choosing Costs", async () => {
  await using screen = await render(<UsagePage />, { router: "/usage?tab=workers" });
  const modal = page.getByRole("dialog", { name: "Usage" });
  await expect.element(modal.getByRole("heading", { name: "Worker earnings" })).toBeVisible();
  await expect.element(modal.getByText("0.00 credits").first()).toBeVisible();
  await expect.element(modal.getByText("Latest 3 recorded tasks", { exact: false })).toBeVisible();
  await expect.element(modal.getByRole("region", { name: "Processing time" })).toBeVisible();
  await expect.element(modal.getByRole("region", { name: "Credits per task" })).toBeVisible();
  await expect.element(modal.getByText("Recent activity", { exact: true })).not.toBeInTheDocument();
  await expect
    .element(modal.getByRole("button", { name: "Refresh usage" }))
    .not.toBeInTheDocument();

  const costs = modal.getByRole("button", { name: "Cost", exact: true });
  if (costs.elements().length) {
    await costs.click();
  } else {
    await modal.getByRole("combobox", { name: "Usage metric" }).click();
    await page.getByRole("option", { name: "Cost", exact: true }).click();
  }
  await expect.element(modal.getByText("Connect an environment to see usage.")).toBeVisible();
  await expect
    .element(modal.getByRole("heading", { name: "Worker earnings" }))
    .not.toBeInTheDocument();
  expect(screen.router?.state.location.searchStr).toBe("");

  const workers = modal.getByRole("button", { name: "Workers", exact: true });
  if (workers.elements().length) {
    await workers.click();
  } else {
    await modal.getByRole("combobox", { name: "Usage metric" }).click();
    await page.getByRole("option", { name: "Workers", exact: true }).click();
  }
  await expect.element(modal.getByRole("heading", { name: "Worker earnings" })).toBeVisible();
  expect(screen.router?.state.location.searchStr).toBe("?tab=workers");
});

it("links from worker settings directly to Workers usage", async () => {
  await using screen = await render(<WorkerSettingsPanel controller={controller()} />);
  await expect
    .element(screen.getByRole("link", { name: "Worker earnings" }))
    .toHaveAttribute("href", "/usage?tab=workers");
});

it("plots chronological gaps and keeps incomplete task measurements and recorded credits distinct", async () => {
  await using screen = await render(
    <WorkerUsageTimeline
      history={[failed, unavailable, completed]}
      offline={false}
      rewards={[
        {
          assignmentId: failed.assignmentId,
          taskId: "community-failed-task",
          slot: 2,
          status: "under_review",
          credits: 0.001,
          createdAt: failed.finishedAt,
          releaseAt: null,
          reason: null,
        },
      ]}
    />,
  );
  const activity = screen.getByRole("region", { name: "Task activity" });
  const early = activity.getByRole("button", { name: /Worker 1.*Completed/ });
  const blocked = activity.getByRole("button", { name: /Worker 1.*Access denied/ });
  const late = activity.getByRole("button", { name: /Worker 2.*Failed/ });
  expect((early.element() as HTMLElement).style.insetInlineStart).toBe("0%");
  expect((blocked.element() as HTMLElement).style.insetInlineStart).toBe("1%");
  expect((late.element() as HTMLElement).style.insetInlineStart).toBe("100%");
  await expect
    .element(activity.getByText("Source unavailable", { exact: true }).first())
    .toBeVisible();

  early.element().focus();
  await userEvent.keyboard("{ArrowRight}");
  expect(document.activeElement).toBe(blocked.element());
  await expect.element(page.getByText("4.7s processing time", { exact: true })).toBeVisible();
  await expect
    .element(
      page.getByText("Worker 1 · Public ad discovery · Meta · Access denied", { exact: true }),
    )
    .toBeVisible();

  const duration = screen.getByRole("region", { name: "Processing time" });
  await expect.element(duration.getByText(/2 of 3 tasks measured/)).toBeVisible();
  await expect.element(duration.getByRole("button", { name: /Worker 2/ })).not.toBeInTheDocument();

  const rewards = screen.getByRole("region", { name: "Credits per task" });
  await expect
    .element(rewards.getByRole("button", { name: /Personal task/ }).first())
    .toBeVisible();
  await expect
    .element(rewards.getByRole("button", { name: /0\.001 credits.*Under review/ }))
    .toBeVisible();
});

it("leaves unmeasured duration and unrewarded unknown tasks off their timelines", async () => {
  await using screen = await render(
    <WorkerUsageTimeline history={[failed]} rewards={[]} offline />,
  );
  await expect
    .element(screen.getByText("Showing last reported activity.", { exact: false }))
    .toBeVisible();
  await expect
    .element(screen.getByText("No processing times recorded for these tasks yet."))
    .toBeVisible();
  await expect
    .element(screen.getByText("No credit amounts recorded for these tasks yet."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: "Credits per task" }).getByRole("button"))
    .not.toBeInTheDocument();
});
