import {
  defaultWorkerSettings,
  type WorkerActivity,
  WorkerSettings,
  type WorkerSnapshot,
} from "@amicited/cloud-client/workers";
import { makeWindow } from "@t3tools/shared/usageFormat";
import * as Schema from "effect/Schema";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "../../index.css";
import { fakeTimers, render } from "../../../test/render";
vi.mock(import("./workerRpc"), () => ({
  useWorkers: () => {
    throw new Error("Mount the workers controller at the RPC boundary.");
  },
}));

vi.mock(import("~/hooks/useNowMinute"), () => ({ useNowMinute: () => new Date().toISOString() }));

import { WorkerEarningsPanel } from "./WorkerEarnings";
import { WorkerSettingsPanel } from "./WorkerSettings";
import { WorkerFooter } from "./WorkerSidebar";
import type { WorkersController } from "./workerRpc";

const decodeWorkerSettings = Schema.decodeSync(WorkerSettings);

function snapshot(patch: Partial<WorkerSnapshot> = {}): WorkerSnapshot {
  return {
    supported: true,
    browserReady: true,
    settings: defaultWorkerSettings,
    running: false,
    status: "paused",
    reason: null,
    profile: "wifi",
    bytesToday: 0,
    remainingBytes: null,
    uploadMbps: 0,
    downloadMbps: 0,
    cpuPercent: null,
    memoryMb: null,
    maxWorkers: 4,
    workers: [],
    earnings: {
      day: makeWindow(1).untilDay,
      available: 0,
      pending: 0,
      held: 0,
      earnedToday: 0,
      earnedAllTime: 0,
      slots: [],
      history: [],
    },
    earningsStatus: "fresh",
    history: [],
    ...patch,
  };
}

function controller(
  value: WorkerSnapshot,
  patch: Partial<WorkersController> = {},
): WorkersController {
  return {
    snapshot: value,
    offline: false,
    canRun: true,
    canUpdate: true,
    canReview: true,
    canInstallBrowser: true,
    installBrowser: vi.fn(async () => true),
    update: vi.fn(async () => true),
    run: vi.fn(async () => true),
    frame: vi.fn(async () => null),
    review: vi.fn(async () => true),
    ...patch,
  };
}

function task(slot: number, patch: Partial<WorkerActivity> = {}): WorkerActivity {
  return {
    slot,
    assignmentId: `assignment-${slot}`,
    kind: "website.extract_links",
    step: "loading",
    startedAt: "2026-01-01T10:00:00Z",
    viewerAllowed: true,
    ...patch,
  };
}

it("asks for personal and community consent independently before starting and pauses with one click", async () => {
  const idle = controller(snapshot());
  await using screen = await render(<WorkerFooter controller={idle} />);
  await screen.getByRole("button", { name: "Start workers" }).click();
  const consent = page.getByRole("dialog", { name: "Enable background workers" });
  await expect
    .element(consent.getByRole("button", { name: "Save consent and start" }))
    .toBeDisabled();
  await consent.getByRole("switch", { name: "Allow personal tasks" }).click();
  await expect
    .element(consent.getByRole("switch", { name: "Allow community tasks" }))
    .not.toBeChecked();
  await consent.getByRole("button", { name: "Save consent and start" }).click();
  await vi.waitFor(() => {
    expect(idle.update).toHaveBeenCalledWith({ ...defaultWorkerSettings, personal: true });
    expect(idle.run).toHaveBeenCalledWith(true);
  });

  const waiting = controller(
    snapshot({
      settings: { ...defaultWorkerSettings, personal: true },
      running: true,
      status: "waiting",
    }),
  );
  await screen.rerender(<WorkerFooter controller={waiting} collapsed />);
  await expect.element(screen.getByRole("button", { name: /Waiting 0\/4/ })).toBeVisible();
  await screen.getByRole("button", { name: "Pause workers" }).click();
  await vi.waitFor(() => expect(waiting.run).toHaveBeenCalledWith(false));

  const failed = controller({
    ...waiting.snapshot!,
    status: "failed",
    reason: "Connection failed.",
  });
  await screen.rerender(<WorkerFooter controller={failed} collapsed />);
  await expect.element(screen.getByRole("button", { name: "Retry workers" })).toBeVisible();
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  const dialog = page.getByRole("dialog", { name: "Background workers" });
  await dialog.getByRole("button", { name: "Pause workers" }).click();
  await vi.waitFor(() => expect(failed.run).toHaveBeenCalledWith(false));
});

it("follows the selected slot through consecutive tasks and keeps restricted pages private", async () => {
  const png =
    "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR42mNgAAAAAgAB4iG8MwAAAABJRU5ErkJggg==";
  const active = snapshot({
    running: true,
    status: "active",
    workers: [task(1), task(2, { viewerAllowed: false }), task(3, { step: "extracting" })],
  });
  let showReplacement: (image: string) => void = () => undefined;
  const nextFrame = new Promise<string>((resolve) => {
    showReplacement = resolve;
  });
  const frame = vi.fn(async (_slot: number, assignmentId: string) =>
    assignmentId === "replacement" ? nextFrame : png,
  );
  const api = controller(active, { frame });
  await using screen = await render(<WorkerFooter controller={api} />);
  await expect.element(screen.getByText(/0\.00 credits today/)).toBeVisible();
  const list = screen.getByRole("button", { name: /Workers 3\/4/ });
  await list.click();
  const dialog = page.getByRole("dialog", { name: "Background workers" });
  await dialog.getByRole("button", { name: "View worker 3 live" }).click();
  await expect
    .element(dialog.getByRole("img", { name: "Read-only browser view for worker 3" }))
    .toBeVisible();
  await expect
    .element(dialog.getByText("Extracting results · Website links", { exact: true }))
    .toBeVisible();
  await dialog.getByRole("button", { name: "View worker 2 live" }).click();
  await expect.element(dialog.getByText(/This page is restricted/)).toBeVisible();
  expect(frame).not.toHaveBeenCalledWith(2, expect.anything());
  await dialog.getByRole("button", { name: "View worker 1 live" }).click();
  await expect
    .element(dialog.getByRole("img", { name: "Read-only browser view for worker 1" }))
    .toBeVisible();

  await screen.rerender(
    <WorkerFooter controller={{ ...api, snapshot: { ...active, workers: [task(2), task(3)] } }} />,
  );
  const live = dialog.getByRole("region", { name: "Worker 1 live view" });
  await expect.element(live.getByText("Waiting for a task")).toBeVisible();
  await expect.element(live.getByRole("img")).not.toBeInTheDocument();

  await screen.rerender(
    <WorkerFooter
      controller={{
        ...api,
        snapshot: {
          ...active,
          workers: [task(1, { assignmentId: "replacement" }), task(2), task(3)],
        },
      }}
    />,
  );
  await expect.element(live.getByText("Waiting for the browser page…")).toBeVisible();
  await expect.element(live.getByRole("img")).not.toBeInTheDocument();
  await vi.waitFor(() => expect(frame).toHaveBeenCalledWith(1, "replacement"));
  showReplacement(png);
  await expect
    .element(live.getByRole("img", { name: "Read-only browser view for worker 1" }))
    .toBeVisible();
  await dialog.getByRole("button", { name: "Close", exact: true }).click();
  await expect.element(list).toBeVisible();
  expect(api.run).not.toHaveBeenCalled();
});

it("keeps sub-cent releases, pending rewards and the local rollover distinct across footer and Usage", async () => {
  const start = new Date(2026, 0, 1, 23, 59, 0);
  using _timers = fakeTimers();
  vi.setSystemTime(start);
  const first = snapshot();
  const confirmed = {
    ...first.earnings!,
    earnedToday: 0.003,
    earnedAllTime: 82,
    available: 72,
    pending: 10,
    slots: [
      { slot: 1, earnedToday: 0.001, earnedAllTime: 42 },
      { slot: 2, earnedToday: 0.002, earnedAllTime: 40 },
    ],
  };
  const views = (state: WorkerSnapshot) => {
    const data = controller(state);
    return (
      <>
        <WorkerFooter controller={data} />
        <WorkerEarningsPanel controller={data} />
      </>
    );
  };
  await using screen = await render(views({ ...first, earnings: confirmed }));
  await expect.element(screen.getByRole("button", { name: /0\.003 credits today/ })).toBeVisible();
  await expect.element(screen.getByText("10.00 credits")).toBeVisible();
  await expect.element(screen.getByRole("row", { name: /Worker 1.*0\.001.*42\.00/ })).toBeVisible();
  await expect.element(screen.getByRole("row", { name: /Worker 2.*0\.002.*40\.00/ })).toBeVisible();

  vi.setSystemTime(new Date(2026, 0, 2, 0, 0, 0));
  const rolledOver = {
    ...confirmed,
    day: makeWindow(1).untilDay,
    earnedToday: 0.001,
    slots: [
      { ...confirmed.slots[0]!, earnedToday: 0 },
      { ...confirmed.slots[1]!, earnedToday: 0.001 },
    ],
  };
  await screen.rerender(views({ ...first, maxWorkers: 1, earnings: rolledOver }));
  await expect
    .element(screen.getByRole("button", { name: /Paused 0\/1 · 0\.001 credits today/ }))
    .toBeVisible();
  await expect.element(screen.getByRole("row", { name: /Worker 2.*0\.001.*40\.00/ })).toBeVisible();
});

it("shares the Wi-Fi and Ethernet settings and keeps Mobile data independent", async () => {
  const api = controller(snapshot());
  await using screen = await render(<WorkerSettingsPanel controller={api} />);
  await expect.element(screen.getByRole("heading", { name: "Wi-Fi & Ethernet" })).toBeVisible();
  expect(screen.getByRole("spinbutton", { name: /parallel workers/ }).elements()).toHaveLength(2);

  const workers = screen.getByRole("spinbutton", { name: "Wi-Fi & Ethernet parallel workers" });
  await workers.fill("1");
  await userEvent.keyboard("{Enter}");
  const changed = {
    ...defaultWorkerSettings,
    profiles: {
      mobile: defaultWorkerSettings.profiles.mobile,
      wifi: { ...defaultWorkerSettings.profiles.wifi, workers: 1 },
    },
  };
  await vi.waitFor(() => expect(api.update).toHaveBeenLastCalledWith(changed));
  await screen.rerender(
    <WorkerSettingsPanel controller={{ ...api, snapshot: snapshot({ settings: changed }) }} />,
  );

  await screen
    .getByRole("button", { name: "Unlimited Wi-Fi & Ethernet download limit (Mbps)" })
    .click();
  const unlimited = {
    ...changed,
    profiles: {
      ...changed.profiles,
      wifi: { ...changed.profiles.wifi, downloadMbps: null },
    },
  };
  await vi.waitFor(() => expect(api.update).toHaveBeenLastCalledWith(unlimited));
  await screen.rerender(
    <WorkerSettingsPanel controller={{ ...api, snapshot: snapshot({ settings: unlimited }) }} />,
  );

  await screen.getByRole("combobox", { name: "Connection profile" }).click();
  const options = page.getByRole("listbox");
  await expect.element(options.getByRole("option", { name: "Mobile data" })).toBeVisible();
  expect(options.getByRole("option").elements()).toHaveLength(3);
  await options.getByRole("option", { name: "Wi-Fi & Ethernet" }).click();
  await vi.waitFor(() =>
    expect(api.update).toHaveBeenLastCalledWith({ ...unlimited, profile: "wifi" }),
  );
});

it("downloads the internal browser only on explicit request and displays failures", async () => {
  const api = controller(snapshot({ browserReady: false }), {
    installBrowser: vi.fn(async () => false),
  });
  await using screen = await render(<WorkerSettingsPanel controller={api} />);
  const install = screen.getByRole("button", { name: "Install browser" });
  await expect.element(install).toBeVisible();
  expect(api.installBrowser).not.toHaveBeenCalled();
  await install.click();
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(api.installBrowser).toHaveBeenCalledTimes(1);

  await screen.rerender(
    <WorkerSettingsPanel controller={controller(snapshot({ browserReady: true }))} />,
  );
  await expect.element(install).not.toBeInTheDocument();
});

it("keeps the Worker Browser hidden for old settings and saves only the shared visibility preference", async () => {
  const persisted = { ...defaultWorkerSettings, personal: true, community: true };
  delete persisted.showWorkerBrowser;
  const oldSettings = decodeWorkerSettings(persisted);
  expect(defaultWorkerSettings.showWorkerBrowser).toBe(false);
  const api = controller(snapshot({ settings: oldSettings }));
  await using screen = await render(<WorkerSettingsPanel controller={api} />);

  const showBrowser = screen.getByRole("switch", { name: "Show Worker Browser" });
  await expect.element(showBrowser).not.toBeChecked();
  await expect.element(screen.getByText(/personal Meta search loads successfully/)).toBeVisible();
  await showBrowser.click();
  const enabled = { ...oldSettings, showWorkerBrowser: true };
  await vi.waitFor(() => expect(api.update).toHaveBeenLastCalledWith(enabled));

  const updated = { ...api, snapshot: snapshot({ settings: enabled }) };
  await screen.rerender(<WorkerSettingsPanel controller={updated} />);
  await expect.element(showBrowser).toBeChecked();
  await showBrowser.click();
  await vi.waitFor(() =>
    expect(api.update).toHaveBeenLastCalledWith({ ...enabled, showWorkerBrowser: false }),
  );

  await screen.rerender(<WorkerSettingsPanel controller={{ ...updated, offline: true }} />);
  await expect.element(showBrowser).toBeDisabled();
});
