import { useAtomValue } from "@effect/atom-react";
import { AuthProvidersManageScope, type McpConnection } from "@t3tools/contracts";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { AsyncResult, Atom } from "effect/reactivity";
import { connectionAtomRuntime } from "../connection/runtime";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useEnvironmentScope } from "../state/session";

export const connectMcp = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.mcp.connect",
  label: "mcp:connect",
});
const subscription = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.mcp.subscribe",
  label: "mcp:connections",
  idleTtlMs: 0,
});
const empty: readonly McpConnection[] = [];
const unavailable = Atom.make(AsyncResult.success(empty));

export function useMcpConnections() {
  const environmentId = usePrimaryEnvironmentId();
  const allowed = useEnvironmentScope(environmentId, AuthProvidersManageScope);
  const state = useAtomValue(
    environmentId && allowed ? subscription({ environmentId, input: undefined }) : unavailable,
  );
  return {
    environmentId,
    allowed,
    state,
    rows: AsyncResult.isSuccess(state) ? state.value : empty,
  };
}
