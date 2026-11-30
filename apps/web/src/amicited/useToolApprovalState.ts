import { RegistryContext, useAtomSet, useAtomValue } from "@effect/atom-react";
import { scopedThreadKey } from "@t3tools/client-runtime/environment";
import type { ScopedThreadRef, ServerSettingsPatch } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { use } from "react";
import { serverEnvironment } from "../state/server";
import { useAtomCommand } from "../state/use-atom-command";
import type { AllowedToolApproval } from "./ToolApprovalCard";
import {
  allowApprovalFamily,
  approvalSettingLock,
  type ToolApprovalTarget,
} from "./toolApprovalActions";

type ToolApprovalResolution = AllowedToolApproval & {
  id: string;
  source: "provider" | "cloud";
  anchor?: string | undefined;
};

const resolvedApprovals = Atom.family((_key: string) =>
  Atom.make<ReadonlyMap<string, ToolApprovalResolution>>(new Map()).pipe(
    Atom.setIdleTTL(30 * 60_000),
  ),
);
const noServerConfig = Atom.make(null);
const pendingPreferences = Atom.family((_environmentId: string) =>
  Atom.make<ReadonlySet<string>>(new Set<string>()).pipe(Atom.setIdleTTL(60_000)),
);

const targetKey = (target: ToolApprovalTarget) => JSON.stringify([target.kind, target.key]);

export function useResolvedToolApprovals(threadRef: ScopedThreadRef | null) {
  return useAtomValue(resolvedApprovals(threadRef ? scopedThreadKey(threadRef) : ""));
}

export function useRecordToolApproval(threadRef: ScopedThreadRef | null) {
  const set = useAtomSet(resolvedApprovals(threadRef ? scopedThreadKey(threadRef) : ""));
  return (resolution: ToolApprovalResolution) => {
    if (!threadRef) return;
    set((current) => new Map(current).set(resolution.id, resolution));
  };
}

export function useToolApprovalPreference(
  environmentId: ScopedThreadRef["environmentId"] | undefined,
) {
  const configAtom = environmentId
    ? serverEnvironment.configValueAtom(environmentId)
    : noServerConfig;
  const config = useAtomValue(configAtom);
  const update = useAtomCommand(serverEnvironment.updateSettings);
  const writable = useAtomValue(
    serverEnvironment.updateSettings.permissionAtom(environmentId ?? null),
  );
  const registry = use(RegistryContext);
  const pendingAtom = pendingPreferences(environmentId ?? "");
  const pending = useAtomValue(pendingAtom);
  return {
    canUpdate: (target: ToolApprovalTarget) => writable && !pending.has(targetKey(target)),
    locked: (target: ToolApprovalTarget) =>
      approvalSettingLock(config?.managedPolicy?.lockedSettings, target),
    allow: async <Id>(
      target: ToolApprovalTarget,
      input: Pick<Parameters<typeof allowApprovalFamily<Id>>[0], "current" | "pending" | "accept">,
    ) => {
      if (!environmentId) throw new Error("This approval has no connected environment.");
      const key = targetKey(target);
      const inFlight = registry.get(pendingAtom);
      if (inFlight.has(key)) throw new Error("This approval setting is already being updated.");
      const settings = registry.get(configAtom)?.settings;
      const mcp = settings?.mcpServerApprovals;
      const previous =
        target.kind === "mcp"
          ? mcp && Object.hasOwn(mcp, target.key)
            ? (mcp[target.key] ?? null)
            : null
          : (settings?.amicitedConfirmations[target.key] ?? null);
      const write = async (patch: ServerSettingsPatch) => {
        const response = await update({ environmentId, input: { patch } });
        if (response._tag !== "Success") throw new Error("Could not save this approval setting.");
      };
      registry.set(pendingAtom, new Set(inFlight).add(key));
      return allowApprovalFamily({ ...input, target, previous, write }).finally(() => {
        const next = new Set(registry.get(pendingAtom));
        next.delete(key);
        registry.set(pendingAtom, next);
      });
    },
  };
}
