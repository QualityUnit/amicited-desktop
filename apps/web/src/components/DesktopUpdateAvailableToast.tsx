import { PRODUCT_NAME } from "@amicited/identity";
import { threadRuntimeIsActive } from "@t3tools/client-runtime/state/shell";
import type { DesktopBridge, DesktopUpdateState } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";

import { ensureLocalApi } from "../localApi";
import { appAtomRegistry } from "../rpc/atomRegistry";
import { desktopUpdateStateAtom } from "../state/desktopUpdate";
import { readThreadShells } from "../state/entities";
import {
  getDesktopUpdateDownloadedVersion,
  getDesktopUpdateInstallConfirmationMessage,
  getDesktopUpdateReleaseUrl,
  resolveDesktopUpdateButtonAction,
} from "./desktopUpdate.logic";
import {
  downloadLocalUpdate,
  installLocalUpdate,
  ReleaseNotesLink,
  showDesktopUpdateDownloadedToast,
} from "./desktopUpdate.toast";
import {
  clearSavedUpdateEverythingResult,
  saveUpdateEverythingResult,
} from "./sidebar/updateEverythingRun";
import { stackedThreadToast, type StackedThreadToastOptions, toastManager } from "./ui/toast";

interface UpdateFailure {
  readonly title: string;
  readonly description: string;
}

const isUpdaterBusy = (state: DesktopUpdateState | null) =>
  state === null || state.status === "checking" || state.status === "downloading";

function waitForIdleUpdaterEvent(): Promise<void> {
  return new Promise((resolve) => {
    const unsubscribe = appAtomRegistry.subscribe(
      desktopUpdateStateAtom,
      (result) => {
        if (isUpdaterBusy(AsyncResult.getOrElse(result, () => null))) return;
        queueMicrotask(() => unsubscribe());
        resolve();
      },
      { immediate: true },
    );
  });
}

/**
 * The updater's own state once it is neither checking nor downloading. Replies can arrive before
 * the events they caused, so the pushed state alone may still be the previous one.
 */
async function readIdleUpdateState(bridge: DesktopBridge): Promise<DesktopUpdateState> {
  let state = await bridge.getUpdateState();
  while (isUpdaterBusy(state)) {
    await waitForIdleUpdaterEvent();
    state = await bridge.getUpdateState();
  }
  return state;
}

/** Offers each new desktop version once per launch; one click downloads, installs and restarts. */
export function startDesktopUpdateAvailableToast(bridge: DesktopBridge): () => void {
  let phase: "idle" | "updating" | "restarting" = "idle";
  let offeredVersion: string | null = null;
  let toastId: ReturnType<typeof toastManager.add> | null = null;

  const show = (options: StackedThreadToastOptions) => {
    const toast = stackedThreadToast({ timeout: 0, ...options });
    if (toastId !== null) {
      toastManager.update(toastId, toast);
      return;
    }
    toastId = toastManager.add({
      ...toast,
      onClose: () => {
        toastId = null;
      },
    });
  };

  const close = () => {
    if (toastId !== null) toastManager.close(toastId);
  };

  const showProgress = (title: string, description = "The app restarts when it is ready.") =>
    show({
      type: "loading",
      title,
      description,
      // An empty action removes the offer's button; an omitted one would keep it.
      actionProps: { children: null },
    });

  const showDownloadProgress = (state: DesktopUpdateState) =>
    showProgress(
      state.downloadPercent === null
        ? "Downloading update…"
        : `Downloading update… ${Math.floor(state.downloadPercent)}%`,
    );

  const offer = (state: DesktopUpdateState, failure: UpdateFailure | null = null) => {
    phase = "idle";
    const version = getDesktopUpdateDownloadedVersion(state);
    const downloaded = resolveDesktopUpdateButtonAction(state) === "install";
    const releaseUrl = getDesktopUpdateReleaseUrl(version);
    show({
      type: failure ? "error" : "info",
      title:
        failure?.title ??
        `${PRODUCT_NAME} ${version} is ${downloaded ? "ready to install" : "available"}`,
      description: failure?.description ?? (
        <>
          Updating restarts the app.
          {releaseUrl ? <ReleaseNotesLink releaseUrl={releaseUrl} shell={bridge} /> : null}
        </>
      ),
      actionProps: {
        children: failure ? "Try again" : downloaded ? "Restart and update" : "Update now",
        onClick: () => void update(),
      },
    });
  };

  const update = async () => {
    if (phase !== "idle") return;
    phase = "updating";
    let failure: UpdateFailure | null = null;
    const reportError = (title: string, description: string) => {
      failure = { title, description };
    };
    showProgress("Preparing update…");

    try {
      let state = await readIdleUpdateState(bridge);
      if (resolveDesktopUpdateButtonAction(state) === "none") {
        await bridge.checkForUpdate();
        state = await readIdleUpdateState(bridge);
      }
      const action = resolveDesktopUpdateButtonAction(state);
      if (action === "none") {
        if (state.status === "error") {
          reportError("Could not check for updates", state.message ?? "Update check failed.");
          offer(state, failure);
        } else {
          phase = "idle";
          close();
        }
        return;
      }
      if (action === "download") {
        const download = () =>
          downloadLocalUpdate(bridge, { notifyDownloaded: false, reportError });
        let completed = await download();
        if (!completed && failure === null) {
          // A check that had not quite finished refuses the download without an error.
          await readIdleUpdateState(bridge);
          completed = await download();
        }
        state = await readIdleUpdateState(bridge);
        if (!completed || resolveDesktopUpdateButtonAction(state) !== "install") {
          offer(state, failure);
          return;
        }
      }

      // Dismissing the progress keeps the download but takes back the restart.
      if (toastId === null) {
        phase = "idle";
        showDesktopUpdateDownloadedToast(bridge, state);
        return;
      }
      if (
        readThreadShells().some((thread) => threadRuntimeIsActive(thread.runtime)) &&
        !(await ensureLocalApi().dialogs.confirm(getDesktopUpdateInstallConfirmationMessage(state)))
      ) {
        offer(state);
        return;
      }

      const version = getDesktopUpdateDownloadedVersion(state);
      showProgress("Restarting to update…", `${PRODUCT_NAME} reopens on its own.`);
      saveUpdateEverythingResult({
        localVersion: version,
        updatedServers: 0,
        updatedProviders: 0,
        failures: [],
        restarting: [],
      });
      // Set before the call: an install failure can be pushed ahead of the reply.
      phase = "restarting";
      if (await installLocalUpdate(bridge, reportError, version ?? undefined)) return;
      clearSavedUpdateEverythingResult();
      offer(await bridge.getUpdateState(), failure);
    } catch (error) {
      phase = "idle";
      show({
        type: "error",
        title: "Could not update",
        description: error instanceof Error ? error.message : "An unexpected error occurred.",
        actionProps: { children: "Try again", onClick: () => void update() },
      });
    }
  };

  const unsubscribe = appAtomRegistry.subscribe(
    desktopUpdateStateAtom,
    (result) => {
      const state = AsyncResult.getOrElse(result, () => null);
      if (state === null) return;
      if (phase === "restarting") {
        // macOS reports some install failures only after accepting the restart.
        if (state.errorContext !== "install") return;
        clearSavedUpdateEverythingResult();
        offer(state, {
          title: "Could not install update",
          description: state.message ?? "The update could not be installed.",
        });
        return;
      }
      if (phase === "updating") {
        if (state.status === "downloading" && toastId !== null) showDownloadProgress(state);
        return;
      }
      // Background checks run every few minutes; neither they nor an offline one withdraw the offer.
      if (state.status === "checking" || state.status === "error") return;
      if (resolveDesktopUpdateButtonAction(state) === "none") {
        close();
        return;
      }
      const version = getDesktopUpdateDownloadedVersion(state);
      if (version === offeredVersion) return;
      offeredVersion = version;
      offer(state);
    },
    { immediate: true },
  );

  return () => {
    unsubscribe();
    close();
  };
}
