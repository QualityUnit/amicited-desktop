import { useAtomValue } from "@effect/atom-react";
import type { IssuesSnapshot } from "@amicited/cloud-client/issues";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { connectionAtomRuntime } from "../connection/runtime";

const issuesStream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.issues.subscribe",
  label: "issues:subscribe",
  idleTtlMs: 0,
});
const emptySnapshot: IssuesSnapshot = { issues: [], audits: [] };
const noIssues = Atom.make(AsyncResult.success(emptySnapshot));

export function useIssues(environmentId: EnvironmentId | null | undefined) {
  const value = useAtomValue(
    environmentId ? issuesStream({ environmentId, input: undefined }) : noIssues,
  );
  return Option.getOrElse(AsyncResult.value(value), () => emptySnapshot);
}

export const localAuditCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.localAudit",
  label: "website-audit:run",
});

export const addFindingCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.addFinding",
  label: "website-audit:add-finding",
});
