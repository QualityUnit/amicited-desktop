import {
  defaultWorkerSettings,
  firstSetupWorkerSettings,
  WorkerKind,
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

const workerClock = vi.hoisted(() => ({ now: undefined as string | undefined }));
vi.mock(import("~/hooks/useNowMinute"), async (importOriginal) => {
  const { useNowMinute } = await importOriginal();
  return {
    useNowMinute: () => {
      const current = useNowMinute();
      return workerClock.now ?? current;
    },
  };
});

import { WorkerEarningsPanel } from "./WorkerEarnings";
import { WorkerSettingsPanel } from "./WorkerSettings";
import { useLocation } from "@tanstack/react-router";
import { WorkerFooter as SidebarFooter } from "./WorkerSidebar";
import { WorkersPanel } from "./WorkersPage";

function WorkerFooter(props: Parameters<typeof SidebarFooter>[0]) {
  const open = useLocation({ select: ({ pathname }) => pathname === "/workers" });
  return (
    <>
      <SidebarFooter {...props} />
      {open && <WorkersPanel controller={props.controller} />}
    </>
  );
}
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
    canFrame: true,
    frame: vi.fn(async () => null),
    canInstallBrowser: true,
    installBrowser: vi.fn(async () => true),
    update: vi.fn(async () => true),
    run: vi.fn(async () => true),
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

it.each(["footer", "page"])("reviews first setup before starting from the %s", async (entry) => {
  const idle = controller(snapshot({ settings: firstSetupWorkerSettings }));
  await using screen = await render(
    entry === "footer" ? <WorkerFooter controller={idle} /> : <WorkersPanel controller={idle} />,
  );
  await screen.getByRole("button", { name: "Start workers" }).click();
  const consent = page.getByRole("dialog", { name: "Enable background workers" });
  await expect.element(consent.getByRole("switch", { name: "Allow personal tasks" })).toBeChecked();
  const community = consent.getByRole("switch", { name: "Allow community tasks" });
  await expect.element(community).not.toBeChecked();
  expect(idle.run).not.toHaveBeenCalled();
  if (entry === "page") await community.click();
  await consent.getByRole("button", { name: "Save consent and start" }).click();
  await vi.waitFor(() => expect(idle.run).toHaveBeenCalledWith(true));
  expect(idle.update).toHaveBeenCalledWith({
    ...firstSetupWorkerSettings,
    community: entry === "page",
    needsConsent: false,
  });
});

it("adjusts only the active network's worker count within its limits", async () => {
  const idle = controller(snapshot());
  await using screen = await render(<WorkersPanel controller={idle} />);
  const add = screen.getByRole("button", { name: "Add worker" });
  const remove = screen.getByRole("button", { name: "Remove worker" });
  for (const [button, workers] of [
    [add, 3],
    [remove, 1],
  ] as const) {
    await button.click();
    expect(idle.update).toHaveBeenLastCalledWith({
      ...defaultWorkerSettings,
      profiles: {
        ...defaultWorkerSettings.profiles,
        wifi: { ...defaultWorkerSettings.profiles.wifi, workers },
      },
    });
  }
  await screen.rerender(<WorkersPanel controller={controller(snapshot({ profile: "mobile" }))} />);
  await expect.element(remove).toBeDisabled();
  const profiles = defaultWorkerSettings.profiles;
  await screen.rerender(
    <WorkersPanel
      controller={controller(
        snapshot({
          settings: {
            ...defaultWorkerSettings,
            profiles: { ...profiles, wifi: { ...profiles.wifi, workers: 64 } },
          },
        }),
      )}
    />,
  );
  await expect.element(add).toBeDisabled();
  expect(idle.run).not.toHaveBeenCalled();
});

it.each(["footer", "page"])(
  "installs a missing browser before starting from the %s and allows retry",
  async (entry) => {
    const installBrowser = vi.fn(async () => true).mockResolvedValueOnce(false);
    const idle = controller(
      snapshot({ browserReady: false, settings: { ...defaultWorkerSettings, personal: true } }),
      { installBrowser },
    );
    await using screen = await render(
      entry === "footer" ? <WorkerFooter controller={idle} /> : <WorkersPanel controller={idle} />,
    );
    expect(installBrowser).not.toHaveBeenCalled();
    await screen.getByRole("button", { name: "Start workers" }).click();
    await expect.element(screen.getByText(/Could not install the internal browser/)).toBeVisible();
    expect(idle.run).not.toHaveBeenCalled();
    await screen
      .getByRole("button", { name: entry === "footer" ? "Retry workers" : "Start workers" })
      .click();
    await vi.waitFor(() => expect(idle.run).toHaveBeenCalledWith(true));
    expect(installBrowser).toHaveBeenCalledTimes(2);
  },
);

it("shows why workers are waiting for browser setup", async () => {
  const reason = "Set up the internal browser in Settings to run background workers.";
  const api = controller(
    snapshot({ running: true, status: "waiting", reason, browserReady: false, maxWorkers: 1 }),
  );
  await using screen = await render(<WorkersPanel controller={api} />);
  await expect.element(screen.getByText(reason)).toBeVisible();
  await expect
    .element(screen.getByRole("list", { name: "Workers" }).getByText("Waiting"))
    .toBeVisible();
  await expect.element(screen.getByRole("link", { name: "Set up browser" })).toBeVisible();
});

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
    expect(idle.installBrowser).not.toHaveBeenCalled();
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
  const dialog = page.getByRole("region", { name: "Background workers" });
  await dialog.getByRole("button", { name: "Pause workers" }).click();
  await vi.waitFor(() => expect(failed.run).toHaveBeenCalledWith(false));
});

it("opens HTTP failure details and keeps the last failure visible after recovery", async () => {
  const failedAt = "2026-12-17T15:00:00.000Z";
  const retryAt = "2026-12-17T15:00:03.000Z";
  const failed = snapshot({
    running: true,
    status: "failed",
    maxWorkers: 2,
    reason: "Worker queue returned HTTP 500. Retrying automatically.",
    lastFailure: { category: "queue", httpStatus: 500, failedAt },
    retryAt,
  });
  await using screen = await render(<WorkerFooter controller={controller(failed)} />);
  await expect.element(screen.getByRole("button", { name: /Failed 0\/2/ })).toBeVisible();
  await screen.getByText("Failure details", { exact: true }).click();
  const dialog = page.getByRole("region", { name: "Background workers" });
  const details = dialog.getByRole("region", { name: "Worker failure details" });
  await expect.element(details.getByText("Worker queue failed", { exact: true })).toBeVisible();
  await expect.element(details.getByText(/HTTP 500/)).toBeVisible();
  await expect.element(details.getByText(/Queue retries automatically/)).toBeVisible();
  await expect.element(details.getByRole("time").first()).toHaveAttribute("datetime", failedAt);
  await expect.element(details.getByRole("time").last()).toHaveAttribute("datetime", retryAt);
  await screen.rerender(
    <WorkerFooter
      controller={controller(
        snapshot({
          running: true,
          status: "waiting",
          lastFailure: { category: "queue", httpStatus: 500, failedAt },
        }),
      )}
    />,
  );
  await expect.element(details.getByText("Last failure · Worker queue failed")).toBeVisible();
  await expect.element(details.getByText(/Queue retries automatically/)).not.toBeInTheDocument();
  const held = controller(
    snapshot({
      settings: { ...defaultWorkerSettings, personal: true },
      reason: "Workers paused for security review.",
    }),
  );
  await screen.rerender(<WorkerFooter controller={held} />);
  await expect.element(details).not.toBeInTheDocument();
  await expect.element(dialog.getByText(/security review/)).toBeVisible();
  await screen.router?.navigate({ to: "/" });
  await expect.element(screen.getByText(/security review/)).toBeVisible();
  await screen.getByRole("button", { name: "Start workers" }).click();
  await vi.waitFor(() => expect(held.run).toHaveBeenCalledWith(true));
});

it("keeps matching sources visible after a later source finds nothing in the same search", async () => {
  using clock = new DisposableStack();
  workerClock.now = "2026-12-17T15:00:00Z";
  clock.defer(() => {
    workerClock.now = undefined;
  });
  const active = snapshot({
    running: true,
    status: "active",
    workers: [task(1, { kind: "ads.discover", adPlatform: "linkedin" })],
  });
  await using screen = await render(<WorkerFooter controller={controller(active)} />);
  await expect.element(screen.getByText("Searching LinkedIn ads", { exact: true })).toBeVisible();
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  const dialog = page.getByRole("region", { name: "Background workers" });
  await expect.element(dialog.getByText("LinkedIn ads")).toBeVisible();
  await screen.router?.navigate({ to: "/" });
  await expect.element(dialog).not.toBeInTheDocument();

  const domainId = "f8132501-1db2-4595-87fa-196811a93538";
  const searchId = "2376140c-09f5-4fad-9178-16a9e3959997";
  const finishedAt = "2026-12-17T14:59:30Z";
  const oneSearch: WorkerSnapshot["history"] = [
    {
      assignmentId: "empty",
      slot: 2,
      kind: "ads.discover",
      status: "completed",
      finishedAt,
      adDiscovery: { platform: "apple", outcome: "completed", matchCount: 0, searchId },
    },
    {
      assignmentId: "failed",
      slot: 3,
      kind: "ads.discover",
      status: "failed",
      finishedAt,
      adDiscovery: { platform: "microsoft", outcome: "failed" },
    },
    ...(["snapchat", "google", "booking", "meta", "pinterest"] as const).map((platform, index) => ({
      assignmentId: `source-${index}`,
      slot: 1,
      kind: "ads.discover" as const,
      status: "completed" as const,
      finishedAt,
      adDiscovery: { platform, outcome: "completed" as const, matchCount: 0 },
    })),
    {
      assignmentId: "completed",
      slot: 1,
      kind: "ads.discover",
      status: "completed",
      finishedAt,
      adDiscovery: {
        platform: "linkedin",
        outcome: "completed",
        matchCount: 2,
        searchId,
        domainId,
      },
    },
  ];
  const idle = snapshot({ running: true, status: "waiting", history: oneSearch });
  await screen.rerender(<WorkerFooter controller={controller(idle)} />);
  await expect
    .element(screen.getByRole("status").filter({ hasText: "LinkedIn · 2 ads found" }))
    .toBeVisible();
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  await expect.element(dialog.getByText("Recent ad searches")).not.toBeInTheDocument();
  await expect.element(dialog.getByRole("link", { name: "View results" })).not.toBeInTheDocument();

  await screen.router?.navigate({ to: "/" });
  await expect.element(dialog).not.toBeInTheDocument();

  const secondSearchId = "c600767c-af70-4692-9f20-0192e411ed50";
  await screen.rerender(
    <WorkerFooter
      controller={controller({
        ...idle,
        history: [
          {
            assignmentId: "later",
            slot: 1,
            kind: "ads.discover",
            status: "completed",
            finishedAt,
            adDiscovery: {
              platform: "meta",
              outcome: "completed",
              matchCount: 0,
              searchId: secondSearchId,
            },
          },
          ...oneSearch,
        ],
      })}
    />,
  );
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Meta · No matches" }))
    .toBeVisible();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "LinkedIn · 2 ads found" }))
    .not.toBeInTheDocument();

  await screen.rerender(
    <WorkerFooter controller={controller(snapshot({ running: true, status: "waiting" }))} />,
  );
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  await expect
    .element(screen.getByRole("status").filter({ hasText: "Meta · No matches" }))
    .not.toBeInTheDocument();
});

it("shows zero earnings only when community tasks are enabled in both sidebar layouts", async () => {
  await using screen = await render(<WorkerFooter controller={controller(snapshot())} />);
  for (const collapsed of [true, false]) {
    for (const community of [true, false]) {
      const settings = { ...defaultWorkerSettings, community };
      await screen.rerender(
        <WorkerFooter controller={controller(snapshot({ settings }))} collapsed={collapsed} />,
      );
      const list = screen.getByRole("button", { name: /Open worker list/ });
      expect(list.element().getAttribute("aria-label")?.includes("0.00 credits today")).toBe(
        community,
      );
      expect(screen.getByText(/credits today/).elements()).toHaveLength(community ? 1 : 0);
    }
  }
});

it("keeps sub-cent releases, pending rewards and the local rollover distinct across footer and Usage", async () => {
  const start = new Date(2026, 0, 1, 23, 59, 0);
  using _timers = fakeTimers();
  using clock = new DisposableStack();
  clock.defer(() => {
    workerClock.now = undefined;
  });
  workerClock.now = start.toISOString();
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

  const midnight = new Date(2026, 0, 2, 0, 0, 0);
  workerClock.now = midnight.toISOString();
  vi.setSystemTime(midnight);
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

it("shows partner scan progress, then keeps its outcome in the waiting slot and task history", async () => {
  const startedAt = "2026-01-01T10:00:00Z";
  const finishedAt = "2026-01-01T10:01:00Z";
  const scan = {
    target: { domain: "example.com", path: "/partners/…" },
    startedAt,
    downloadedBytes: 0,
  };
  const working = snapshot({
    running: true,
    status: "active",
    workers: [
      task(1, {
        step: "extracting",
        kind: "website.discover_external_links",
        viewerAllowed: false,
        estimatedRewardCredits: 0.001,
        scan,
      }),
    ],
  });
  await using screen = await render(<WorkerFooter controller={controller(working)} />);
  await screen.getByRole("button", { name: /Open worker list/ }).click();
  const dialog = page.getByRole("region", { name: "Background workers" });
  const slots = dialog.getByRole("list", { name: "Workers", exact: true });
  const slot = slots.getByRole("listitem").filter({ hasText: "Worker 1" });
  await expect.element(slot.getByText("Analyzing")).toBeVisible();
  expect(screen.router?.state.location.pathname).toBe("/workers");
  expect(slot.element().getBoundingClientRect().height).toBeLessThanOrEqual(64);
  await expect.element(slot.getByText("example.com/partners/…")).toBeVisible();
  await expect.element(slot.getByText("0 B")).toBeVisible();
  await expect.element(slot.getByText(/~0[.,]001/)).toBeVisible();
  await expect.element(slot.getByText(/distinct target domains/)).not.toBeInTheDocument();

  const denied = { ...scan, outcome: "denied" as const };
  const waiting = snapshot({
    running: true,
    status: "waiting",
    lastScans: [{ ...denied, slot: 1, finishedAt }],
    history: [
      {
        assignmentId: "assignment-1",
        slot: 1,
        kind: "website.discover_external_links",
        status: "completed",
        finishedAt,
        scan: denied,
      },
    ],
  });
  await screen.rerender(<WorkerFooter controller={controller(waiting)} />);
  await expect.element(slot.getByText("Waiting")).toBeVisible();
  await expect.element(slot.getByText(/Last · Access denied/)).toBeVisible();
  await expect.element(slot.getByText("Analyzing")).not.toBeInTheDocument();
  const history = dialog.getByRole("table", { name: "Task and reward history" });
  await expect.element(slot.getByRole("button")).not.toBeInTheDocument();
  await expect.element(history.getByText("Access denied")).toBeVisible();
  await expect.element(history.getByText(/Completed/)).not.toBeInTheDocument();
  await expect.element(history.getByText("Pending verification")).not.toBeInTheDocument();
  const submitted = snapshot({
    ...waiting,
    history: [{ ...waiting.history[0]!, community: true, scan: { ...scan, outcome: "complete" } }],
  });
  await screen.rerender(<WorkerFooter controller={controller(submitted)} />);
  await expect.element(history.getByText("Pending verification")).toBeVisible();
  const unpaid = snapshot({
    ...submitted,
    history: [
      {
        ...submitted.history[0]!,
        scan: { ...scan, communityPeerCheck: true, outcome: "complete" },
      },
    ],
  });
  await screen.rerender(<WorkerFooter controller={controller(unpaid)} />);
  await expect.element(history.getByText("Pending verification")).not.toBeInTheDocument();
  await expect.element(history.getByText("Unpaid check")).toBeVisible();
  await expect.element(slot).toBeVisible();
  const narrow = slots.element() as HTMLElement;
  narrow.style.width = "320px";
  await screen.rerender(
    <WorkerFooter
      controller={controller({
        ...working,
        workers: [
          task(1, {
            step: "loading",
            kind: "website.discover_external_links",
            scan: {
              ...scan,
              target: { domain: "example.com", path: "/" + "a".repeat(90) },
              downloadedBytes: 2048,
            },
          }),
        ],
      })}
    />,
  );
  await expect.element(slot.getByText("2 KB")).toBeVisible();
  expect(slot.element().getBoundingClientRect().height).toBeLessThanOrEqual(64);
  expect(slot.element().scrollWidth).toBeLessThanOrEqual(slot.element().clientWidth);
});

it("combines slots, merges rewards and displays external text without creating page elements", async () => {
  const marker = "<strong>external text</strong>";
  const history = Array.from({ length: 51 }, (_, i) => ({
    assignmentId: `assignment-${i}`,
    slot: (i % 2) + 1,
    kind: "website.discover_external_links" as const,
    finishedAt: new Date(Date.UTC(2026, 0, 1, 1, 0, 50 - i)).toISOString(),
    status: "completed" as const,
    scan: {
      outcome: "complete" as const,
      target: { domain: "example.org", path: i === 0 ? marker : `/page-${i}` },
    },
  }));
  const state = snapshot({ history });
  const data = controller({
    ...state,
    earnings: {
      ...state.earnings!,
      history: [
        {
          assignmentId: history[0]!.assignmentId,
          taskId: "a",
          slot: 1,
          status: "rejected",
          credits: 0.001,
          createdAt: history[0]!.finishedAt,
          releaseAt: null,
          reason: marker,
        },
      ],
    },
  });
  await using screen = await render(<WorkersPanel controller={data} />);
  const table = screen.getByRole("table", { name: "Task and reward history" });
  await expect.element(table.getByText("0.001 credits")).toBeVisible();
  expect(table.element().querySelectorAll("tbody tr")).toHaveLength(50);
  expect(table.getByText(marker).elements()).toHaveLength(2);
  expect(
    table.element().querySelector("strong, a, img, iframe, svg foreignObject, script"),
  ).toBeNull();
  await expect.element(table.getByText("Worker 2").first()).toBeVisible();
  await table.getByRole("button", { name: "Request review" }).click();
  expect(data.review).toHaveBeenCalledWith("assignment-0");
  await screen.getByRole("button", { name: "Next history page" }).click();
  await expect.element(table.getByText("/page-50", { exact: true })).toBeVisible();
  expect(table.element().querySelectorAll("tbody tr")).toHaveLength(1);
  await screen.getByRole("button", { name: "Previous history page" }).click();
  await expect.element(table.getByText("/page-1", { exact: true })).toBeVisible();
});

it("summarizes recorded partner transfers and verified rewards once per local assignment", async () => {
  const base = snapshot();
  const task = {
    assignmentId: "a",
    slot: 1,
    kind: "website.discover_external_links",
    status: "completed",
    community: true,
    finishedAt: "2026-01-01T10:00:00Z",
    scan: {
      outcome: "complete",
      downloadedBytes: 512,
      target: { domain: "example.com", path: "/" },
    },
  } as const;
  const other = { ...task, assignmentId: "other", kind: "website.extract_links" } as const;
  const reward = {
    assignmentId: "a",
    taskId: "task",
    slot: 1,
    createdAt: task.finishedAt,
    credits: 0.001,
    releaseAt: null,
    reason: null,
    status: "available",
  } as const;
  const view = (state: WorkerSnapshot) => <WorkersPanel controller={controller(state)} />;
  await using screen = await render(view(base));
  const summary = screen.getByRole("region", { name: "Recent partner scans" });
  await expect.element(summary).not.toBeInTheDocument();
  await screen.rerender(view(snapshot({ history: [other] })));
  await expect.element(summary).not.toBeInTheDocument();
  const failed = {
    ...task,
    assignmentId: "error",
    status: "failed",
    scan: { ...task.scan, outcome: "failed" },
  } as const;
  await screen.rerender(view(snapshot({ history: [failed] })));
  await expect.element(summary.getByText("512 B")).toBeVisible();
  await expect.element(summary.getByText("–")).toBeVisible();
  await screen.rerender(
    view(
      snapshot({
        history: [
          task,
          task,
          failed,
          other,
          { ...task, assignmentId: "b" },
          { ...task, assignmentId: "c" },
          {
            ...task,
            assignmentId: "d",
            community: false,
            scan: { ...task.scan, outcome: "unchanged", downloadedBytes: 0 },
          },
        ],
        earnings: {
          ...base.earnings!,
          history: [
            reward,
            reward,
            { ...reward, assignmentId: "b", status: "pending_reward" },
            { ...reward, assignmentId: "c", status: "pending_verification" },
            { ...reward, assignmentId: "other" },
          ],
        },
      }),
    ),
  );
  await expect.element(summary.getByText("4", { exact: true })).toBeVisible();
  await expect.element(summary.getByText("1 (25%)")).toBeVisible();
  await expect.element(summary.getByText("2 KB")).toBeVisible();
  await expect
    .element(summary.getByText(/1 awaiting verification · 1 verified, awaiting release · 1 paid/))
    .toBeVisible();
});

it("shows every task type enabled on first setup and saves individual changes", async () => {
  const api = controller(snapshot({ settings: firstSetupWorkerSettings }));
  await using screen = await render(<WorkerSettingsPanel controller={api} />);
  await expect
    .element(
      screen.getByRole("button", { name: "Unlimited Wi-Fi & Ethernet daily allowance (MB)" }),
    )
    .toHaveAttribute("aria-pressed", "true");
  await expect
    .element(screen.getByRole("button", { name: "Unlimited Mobile data daily allowance (MB)" }))
    .toHaveAttribute("aria-pressed", "false");
  const group = screen.getByRole("group", { name: "Task types" });
  const toggles = group.getByRole("switch");
  expect(toggles.elements()).toHaveLength(WorkerKind.literals.length);
  for (const toggle of toggles.all()) await expect.element(toggle).toBeChecked();
  const partner = group.getByRole("switch", { name: "Allow Partner link scans tasks" });
  await expect.element(partner).toHaveAccessibleDescription(/No second desktop is needed/);
  const ads = group.getByRole("switch", { name: "Allow Public ad discovery tasks" });
  await ads.click();
  const saved = {
    ...firstSetupWorkerSettings,
    categories: firstSetupWorkerSettings.categories.filter((kind) => kind !== "ads.discover"),
  };
  await vi.waitFor(() => expect(api.update).toHaveBeenLastCalledWith(saved));
  await screen.rerender(
    <WorkerSettingsPanel controller={{ ...api, snapshot: snapshot({ settings: saved }) }} />,
  );
  await expect.element(ads).not.toBeChecked();
  await expect.element(group.getByText("7 of 8 enabled")).toBeVisible();
  await expect.element(partner).toHaveAccessibleDescription(/No second desktop is needed/);
  await screen.getByRole("switch", { name: "Personal tasks" }).click();
  const communityOnly = { ...saved, personal: false };
  await vi.waitFor(() => expect(api.update).toHaveBeenLastCalledWith(communityOnly));
  await screen.rerender(
    <WorkerSettingsPanel
      controller={{ ...api, snapshot: snapshot({ settings: communityOnly }) }}
    />,
  );
  await expect.element(partner).toBeChecked();
  await expect.element(partner).not.toHaveAttribute("aria-describedby");
  await expect.element(group.getByText(/No second desktop is needed/)).not.toBeInTheDocument();
});

it("opens only the requested browser and closes when its assignment changes", async () => {
  const frame = vi.fn(
    async () =>
      "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
  );
  const workers = (assignmentId: string) =>
    controller(
      snapshot({
        running: true,
        status: "active",
        workers: [task(1, { viewerAllowed: false }), task(2, { assignmentId, step: "rendering" })],
      }),
      { frame },
    );
  await using screen = await render(<WorkersPanel controller={workers("current")} />);
  await expect
    .element(screen.getByRole("button", { name: "View Worker 1 browser" }))
    .not.toBeInTheDocument();
  expect(frame).not.toHaveBeenCalled();
  const button = screen.getByRole("button", { name: "View Worker 2 browser" });
  await button.click();
  const image = page.getByRole("img", { name: "Worker 2 browser" });
  await expect.element(image).toBeVisible();
  expect(frame).toHaveBeenCalledWith(2, "current");
  await page.getByRole("dialog").getByRole("button", { name: "Close" }).click();
  await expect.element(image).not.toBeInTheDocument();
  await button.click();
  await expect.element(image).toBeVisible();
  await screen.rerender(<WorkersPanel controller={workers("next")} />);
  await expect.element(image).not.toBeInTheDocument();
  expect(frame).not.toHaveBeenCalledWith(2, "next");
});
