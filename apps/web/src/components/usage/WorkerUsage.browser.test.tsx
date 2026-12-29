import { useLocation } from "@tanstack/react-router";
import { defaultWorkerSettings, type WorkerHistory } from "@amicited/cloud-client/workers";
import { makeWindow } from "@t3tools/shared/usageFormat";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { render } from "../../../test/render";
import { UsagePage } from "./UsagePage";
import { WorkerUsageTimeline } from "./WorkerUsageTimeline";
import { WorkersPanel } from "../../amicited/workers/WorkersPage";
import { WorkerFooter } from "../../amicited/workers/WorkerSidebar";
import { readUsagePagePreferences, saveUsagePagePreferences } from "./usagePagePreferences";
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
      daily: [{ ...today, day: makeWindow(1).untilDay }],
    },
    offline: false,
    canRun: true,
    canUpdate: true,
    canReview: true,
    canFrame: true,
    frame: vi.fn(async () => null),
    canInstallBrowser: true,
    run: async () => true,
    update: async () => true,
    review: async () => true,
    installBrowser: async () => true,
  };
}

it("opens the Workers tab by URL with no provider data and leaves it when choosing Costs", async () => {
  await using screen = await render(<UsagePage />, { router: "/usage?tab=workers" });
  const modal = page.getByRole("dialog", { name: "Usage" });
  await expect.element(modal.getByRole("heading", { name: "Worker earnings" })).toBeVisible();
  await expect.element(modal.getByText("0.00 credits").first()).toBeVisible();
  await expect.element(modal.getByText("3 tasks measured", { exact: false })).toBeVisible();
  await expect
    .element(modal.getByRole("region", { name: "Average processing time" }))
    .toBeVisible();
  const earned = modal.getByRole("region", { name: "Credits earned" });
  await expect
    .element(earned.getByRole("link", { name: "Open worker settings" }))
    .toHaveAttribute("href", "/settings/general#background-workers");
  await expect.element(earned.getByText(/Community tasks are off/)).toBeVisible();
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

function WorkerUsageNavigation() {
  const path = useLocation({ select: ({ pathname }) => pathname });
  return path === "/usage" ? (
    <UsagePage />
  ) : path === "/workers" ? (
    <WorkersPanel controller={controller()} />
  ) : (
    <WorkerFooter controller={controller()} />
  );
}

it("opens Workers usage from the background workers page with Costs saved", async () => {
  using restore = new DisposableStack();
  const preferences = readUsagePagePreferences();
  restore.defer(() => saveUsagePagePreferences(preferences));
  saveUsagePagePreferences({ metric: "cost", windowDays: 7 });

  await using screen = await render(<WorkerUsageNavigation />);
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  await page
    .getByRole("region", { name: "Background workers" })
    .getByRole("link", { name: "Usage" })
    .click();
  const usage = page.getByRole("dialog", { name: "Usage" });
  await expect.element(usage.getByRole("heading", { name: "Worker earnings" })).toBeVisible();
  expect(screen.router?.state.location.searchStr).toBe("?tab=workers");
  expect(readUsagePagePreferences().metric).toBe("cost");
});

const today = {
  day: "2026-03-24",
  completed: 1,
  failed: 1,
  unavailable: 1,
  cancelled: 0,
  measured: 2,
  durationMs: 6500,
  earned: 0.001,
};

it("sums daily outcomes and credits, weights processing by measured tasks and navigates gaps", async () => {
  await using screen = await render(
    <WorkerUsageTimeline
      communityEnabled
      now="2026-03-24T12:00:00"
      offline
      daily={[
        today,
        {
          ...today,
          day: "2026-02-23",
          completed: 1,
          failed: 0,
          unavailable: 0,
          measured: 1,
          durationMs: 1000,
          earned: 0.002,
        },
        { ...today, day: "2026-02-22", completed: 99 },
      ]}
    />,
  );
  const activity = screen.getByRole("region", { name: "Task activity" });
  const processing = screen.getByRole("region", { name: "Average processing time" });
  const earnings = screen.getByRole("region", { name: "Credits earned" });
  await expect.element(earnings.getByText(/Community tasks are off/)).not.toBeInTheDocument();
  await expect.element(activity.getByText("4 tasks")).toBeVisible();
  await expect.element(processing.getByText("2.5s")).toBeVisible();
  await expect.element(earnings.getByText("0.003")).toBeVisible();
  const slider = earnings.getByRole("slider");
  slider.element().focus();
  await userEvent.keyboard("{ArrowLeft}");
  await expect.element(slider).toHaveAttribute("aria-valuetext", "Mar 23 · Earned –");
  await screen.getByRole("button", { name: "7 days" }).click();
  await expect.element(activity.getByText("3 tasks")).toBeVisible();
  await expect.element(processing.getByText("2 of 3 tasks measured")).toBeVisible();
  await expect.element(earnings.getByText("0.001").first()).toBeVisible();
  await expect.element(slider).toHaveAttribute("max", "6");
});

it("keeps a measured zero distinct from missing earnings", async () => {
  await using screen = await render(
    <WorkerUsageTimeline
      communityEnabled
      now="2026-03-24T12:00:00"
      offline={false}
      daily={[
        {
          day: today.day,
          completed: 0,
          failed: 1,
          cancelled: 0,
          unavailable: 0,
          measured: 1,
          durationMs: 0,
        },
      ]}
    />,
  );
  await expect
    .element(screen.getByRole("region", { name: "Average processing time" }).getByRole("slider"))
    .toHaveAttribute("aria-valuetext", "Mar 24 · Average per task 0ms");
  await expect
    .element(screen.getByRole("region", { name: "Credits earned" }).getByRole("slider"))
    .not.toBeInTheDocument();
});

it("shows 24 hourly buckets with smooth lines and preserves gaps in measurements", async () => {
  await using screen = await render(
    <WorkerUsageTimeline
      communityEnabled
      now="2026-03-24T12:23:00Z"
      offline={false}
      daily={[]}
      hourly={[
        { ...today, day: "2026-03-23T12:00:00.000Z", completed: 99 },
        { ...today, day: "2026-03-23T13:00:00.000Z", earned: 0.002 },
        { ...today, day: "2026-03-24T11:00:00.000Z", earned: 0.001 },
        { ...today, day: "2026-03-24T12:00:00.000Z", earned: 0.001 },
      ]}
    />,
  );
  await screen.getByRole("button", { name: "24 hours" }).click();
  const activity = screen.getByRole("region", { name: "Task activity" });
  await expect.element(activity.getByText("9 tasks")).toBeVisible();
  const slider = screen.getByRole("slider", { name: "Credits earned by hour" });
  await expect.element(slider).toHaveAttribute("max", "23");
  const credits = screen.getByRole("region", { name: "Credits earned" });
  await expect.element(credits.getByText("0.004")).toBeVisible();
  const line = credits.element().querySelector('path[stroke="currentColor"]')?.getAttribute("d");
  expect(line).toContain(" C");
  expect(line?.match(/M/g)).toHaveLength(2);
  await screen.getByRole("button", { name: "7 days" }).click();
  await expect.element(activity.getByText("No tasks recorded in this period.")).toBeVisible();
});
