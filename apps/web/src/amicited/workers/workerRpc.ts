import type { WorkerSettings, WorkerSnapshot } from "@amicited/cloud-client/workers";
import { useAtomValue } from "@effect/atom-react";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";

import { connectionAtomRuntime } from "~/connection/runtime";
import { isElectron } from "~/env";
import { usePrimaryEnvironment } from "~/state/environments";
import { useAtomCommand } from "~/state/use-atom-command";

const workerStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.workers.subscribe",
  label: "workers",
  idleTtlMs: 0,
});
const updateWorkers = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.workers.update",
  label: "workers:update",
});
const runWorkers = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.workers.run",
  label: "workers:run",
});
const getWorkerFrame = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.workers.frame",
  label: "workers:frame",
});
const reviewWorkerReward = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.workers.review",
  label: "workers:review",
});
const installWorkerBrowser = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.workers.installBrowser",
  label: "workers:install-browser",
});
const initial = Atom.make(AsyncResult.initial<WorkerSnapshot>());
const unavailable = Atom.make(false);

export function useWorkers() {
  const environment = usePrimaryEnvironment();
  const environmentId = isElectron ? (environment?.environmentId ?? null) : null;
  const connected = environment?.connection.phase === "connected";
  const result = useAtomValue(
    environmentId ? workerStream({ environmentId, input: undefined }) : initial,
  );
  const snapshot = Option.getOrNull(AsyncResult.value(result));
  const canRun = useAtomValue(
    environmentId ? runWorkers.permissionAtom(environmentId) : unavailable,
  );
  const canUpdate = useAtomValue(
    environmentId ? updateWorkers.permissionAtom(environmentId) : unavailable,
  );
  const canFrame = useAtomValue(
    environmentId ? getWorkerFrame.permissionAtom(environmentId) : unavailable,
  );
  const frame = useAtomCommand(getWorkerFrame, { reportFailure: false });
  const canReview = useAtomValue(
    environmentId ? reviewWorkerReward.permissionAtom(environmentId) : unavailable,
  );
  const canInstallBrowser = useAtomValue(
    environmentId ? installWorkerBrowser.permissionAtom(environmentId) : unavailable,
  );
  const installBrowser = useAtomCommand(installWorkerBrowser, { reportFailure: false });
  const update = useAtomCommand(updateWorkers, { reportFailure: false });
  const run = useAtomCommand(runWorkers, { reportFailure: false });
  const review = useAtomCommand(reviewWorkerReward, { reportFailure: false });

  const offline = !connected || result._tag === "Failure";
  return {
    snapshot,
    offline,
    canRun: !offline && canRun,
    canUpdate: !offline && canUpdate,
    canReview: !offline && canReview,
    canInstallBrowser: !offline && canInstallBrowser,
    installBrowser: async () =>
      environmentId &&
      (await installBrowser({ environmentId, input: undefined }))._tag === "Success",
    update: async (settings: WorkerSettings) =>
      environmentId && (await update({ environmentId, input: { settings } }))._tag === "Success",
    run: async (running: boolean) =>
      environmentId && (await run({ environmentId, input: { running } }))._tag === "Success",
    canFrame: !offline && canFrame,
    frame: async (slot: number, assignmentId: string) => {
      if (!environmentId || offline || !canFrame) return null;
      const frameResult = await frame({ environmentId, input: { slot, assignmentId } });
      if (frameResult._tag !== "Success" || frameResult.value.assignmentId !== assignmentId)
        return null;
      const { dataUrl } = frameResult.value;
      return dataUrl && /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(dataUrl)
        ? dataUrl
        : null;
    },
    review: async (assignmentId: string) =>
      environmentId &&
      (await review({ environmentId, input: { assignmentId } }))._tag === "Success",
  };
}

export type WorkersController = ReturnType<typeof useWorkers>;
