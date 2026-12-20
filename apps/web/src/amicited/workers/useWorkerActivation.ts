import { useState } from "react";
import type { WorkerSettings } from "@amicited/cloud-client/workers";
import type { WorkersController } from "./workerRpc";

export function useWorkerActivation(controller: WorkersController) {
  const [busy, setBusy] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  async function changeRunning(next: boolean, settings?: WorkerSettings) {
    setBusy(true);
    setError(null);
    return applyChange(next, settings)
      .catch(() => {
        setError("Could not reach the worker service. Try again.");
      })
      .finally(() => {
        setInstalling(false);
        setBusy(false);
      });
  }
  async function applyChange(next: boolean, settings?: WorkerSettings) {
    if (settings) {
      if (!(await controller.update(settings))) {
        setError("Could not save your participation settings. Try again.");
        return;
      }
      setConfirming(false);
    }
    if (next && controller.snapshot?.browserReady === false) {
      setInstalling(true);
      if (!controller.canInstallBrowser || !(await controller.installBrowser())) {
        setError(
          "Could not install the internal browser. Check your connection and start workers again.",
        );
        return;
      }
      setInstalling(false);
    }
    if (!(await controller.run(next))) {
      setError(
        next ? "Could not start workers. Try again." : "Could not pause workers. Try again.",
      );
    }
  }
  function toggle(next: boolean) {
    const settings = controller.snapshot?.settings;
    if (!settings || busy) return;
    if (next && (settings.needsConsent || (!settings.personal && !settings.community))) {
      setError(null);
      setConfirming(true);
      return;
    }
    void changeRunning(next);
  }
  return {
    busy,
    setBusy,
    installing,
    error,
    setError,
    confirming,
    close: () => setConfirming(false),
    consent: (settings: WorkerSettings) => changeRunning(true, settings),
    toggle,
  };
}
