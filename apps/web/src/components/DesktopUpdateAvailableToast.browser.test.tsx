import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import {
  type DesktopBridge,
  type DesktopUpdateState,
  ProviderInstanceId,
} from "@t3tools/contracts";
import { AsyncResult, type Atom } from "effect/reactivity";
import { describe, expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";

import "~/index.css";
import { render } from "../../test/render";

type ThreadActivity = Pick<EnvironmentThreadShell, "runtime">;

const mocks = vi.hoisted(() => ({
  updateState: null as unknown as Atom.Writable<AsyncResult.AsyncResult<DesktopUpdateState | null>>,
  threads: [] as ReadonlyArray<ThreadActivity>,
  confirm: vi.fn<(message: string) => Promise<boolean>>(),
}));
vi.mock(import("../state/desktopUpdate"), async () => {
  const { AsyncResult, Atom } = await import("effect/reactivity");
  mocks.updateState = Atom.make<AsyncResult.AsyncResult<DesktopUpdateState | null>>(
    AsyncResult.success(null),
  ).pipe(Atom.keepAlive);
  return { desktopUpdateStateAtom: mocks.updateState } as never;
});
vi.mock(import("../state/entities"), () => ({ readThreadShells: () => mocks.threads }) as never);
vi.mock(
  import("../localApi"),
  () => ({ ensureLocalApi: () => ({ dialogs: { confirm: mocks.confirm } }) }) as never,
);

import { appAtomRegistry } from "../rpc/atomRegistry";
import { startDesktopUpdateAvailableToast } from "./DesktopUpdateAvailableToast";
import { ToastProvider } from "./ui/toast";

const AVAILABLE: DesktopUpdateState = {
  enabled: true,
  status: "available",
  channel: "latest",
  currentVersion: "0.1.20",
  hostArch: "x64",
  appArch: "x64",
  runningUnderArm64Translation: false,
  availableVersion: "0.1.21",
  downloadedVersion: null,
  releaseNotes: [],
  omittedReleaseCount: 0,
  downloadPercent: null,
  checkedAt: null,
  message: null,
  errorContext: null,
  canRetry: false,
};
const DOWNLOADED: DesktopUpdateState = {
  ...AVAILABLE,
  status: "downloaded",
  downloadedVersion: "0.1.21",
  downloadPercent: 100,
};

const RUNNING_THREAD: ThreadActivity = {
  runtime: {
    status: "running",
    activeRunId: null,
    providerInstanceId: ProviderInstanceId.make("claude"),
    providerName: null,
    lastError: null,
    updatedAt: "2026-12-30T00:00:00.000Z",
  },
};

function setup({ threads = [] }: { threads?: ReadonlyArray<ThreadActivity> } = {}) {
  mocks.threads = threads;
  mocks.confirm.mockReset();
  let current = AVAILABLE;
  const publish = (state: DesktopUpdateState) => {
    current = state;
    appAtomRegistry.set(mocks.updateState, AsyncResult.success(state));
  };
  let finishDownload = () => {};
  const downloaded = new Promise<void>((resolve) => {
    finishDownload = resolve;
  });
  const bridge = {
    getUpdateState: async () => current,
    openExternal: async () => true,
    checkForUpdate: vi.fn(async () => {
      publish(AVAILABLE);
      return { checked: true, state: current };
    }),
    downloadUpdate: vi.fn(async () => {
      publish({ ...AVAILABLE, status: "downloading", downloadPercent: 40 });
      await downloaded;
      publish(DOWNLOADED);
      return { accepted: true, completed: true, state: current };
    }),
    installUpdate: vi.fn(async (_version?: string) => ({
      accepted: true,
      completed: false,
      state: current,
    })),
  };
  publish(AVAILABLE);
  const stop = startDesktopUpdateAvailableToast(bridge as unknown as DesktopBridge);
  return { bridge, publish, finishDownload, [Symbol.dispose]: stop };
}

const offer = () => page.getByText("AmICited Desktop 0.1.21 is available");
const updateNow = () => page.getByRole("button", { name: "Update now" });

describe("startDesktopUpdateAvailableToast", () => {
  it("downloads, installs and restarts from one click", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    await expect.element(offer()).toBeVisible();

    await userEvent.click(updateNow());
    await expect.element(page.getByText("Downloading update… 40%")).toBeVisible();
    await expect.element(updateNow()).not.toBeInTheDocument();
    expect(app.bridge.installUpdate).not.toHaveBeenCalled();

    app.finishDownload();
    await expect.element(page.getByText("Restarting to update…")).toBeVisible();
    await vi.waitFor(() => expect(app.bridge.installUpdate).toHaveBeenCalledWith("0.1.21"));
    expect(mocks.confirm).not.toHaveBeenCalled();

    app.publish({ ...DOWNLOADED, errorContext: "install", message: "Signature mismatch" });
    await expect.element(page.getByText("Signature mismatch")).toBeVisible();
    await expect.element(page.getByRole("button", { name: "Try again" })).toBeVisible();
  });

  it("retries a download refused while a background check finishes", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    app.bridge.downloadUpdate.mockResolvedValueOnce({
      accepted: false,
      completed: false,
      state: AVAILABLE,
    });
    app.finishDownload();

    await userEvent.click(updateNow());
    await vi.waitFor(() => expect(app.bridge.installUpdate).toHaveBeenCalledWith("0.1.21"));
  });

  it("installs only once the updater has recorded the download", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    app.bridge.downloadUpdate.mockImplementationOnce(async () => {
      const state: DesktopUpdateState = {
        ...AVAILABLE,
        status: "downloading",
        downloadPercent: 100,
      };
      app.publish(state);
      return { accepted: true, completed: true, state };
    });

    await userEvent.click(updateNow());
    await expect.element(page.getByText("Downloading update… 100%")).toBeVisible();
    expect(app.bridge.installUpdate).not.toHaveBeenCalled();

    app.publish(DOWNLOADED);
    await vi.waitFor(() => expect(app.bridge.installUpdate).toHaveBeenCalledWith("0.1.21"));
  });

  it("asks before interrupting a running thread and keeps the update when declined", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup({ threads: [RUNNING_THREAD] });
    mocks.confirm.mockResolvedValue(false);
    app.finishDownload();

    await userEvent.click(updateNow());
    await expect.element(page.getByRole("button", { name: "Restart and update" })).toBeVisible();
    expect(mocks.confirm).toHaveBeenCalledOnce();
    expect(app.bridge.installUpdate).not.toHaveBeenCalled();
  });

  it("does not restart after the download progress is dismissed", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    await userEvent.click(updateNow());
    await expect.element(page.getByText("Downloading update… 40%")).toBeVisible();
    await userEvent.click(page.getByRole("button", { name: "Dismiss notification" }));
    await expect.element(page.getByText("Downloading update… 40%")).not.toBeInTheDocument();

    app.finishDownload();
    await expect.element(page.getByText("Update downloaded")).toBeVisible();
    expect(app.bridge.installUpdate).not.toHaveBeenCalled();
  });

  it("survives background checks, and a dismissed version stays dismissed", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    await expect.element(offer()).toBeVisible();
    app.publish({ ...AVAILABLE, status: "checking" });
    app.publish({ ...AVAILABLE, status: "error", errorContext: "check", message: "offline" });
    await expect.element(offer()).toBeVisible();

    await userEvent.click(page.getByRole("button", { name: "Dismiss notification" }));
    await expect.element(offer()).not.toBeInTheDocument();
    app.publish(AVAILABLE);
    app.publish({ ...AVAILABLE, availableVersion: "0.1.22" });
    await expect.element(page.getByText("AmICited Desktop 0.1.22 is available")).toBeVisible();
    await expect.element(offer()).not.toBeInTheDocument();
  });

  it("checks again when the last check failed before the click", async () => {
    await using _screen = await render(<ToastProvider>{null}</ToastProvider>);
    using app = setup();
    await expect.element(offer()).toBeVisible();
    app.publish({ ...AVAILABLE, status: "error", errorContext: "check", message: "offline" });
    app.finishDownload();

    await userEvent.click(updateNow());
    await vi.waitFor(() => expect(app.bridge.installUpdate).toHaveBeenCalledWith("0.1.21"));
    expect(app.bridge.checkForUpdate).toHaveBeenCalledOnce();
  });
});
