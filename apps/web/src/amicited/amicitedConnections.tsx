import { aiAppIcons } from "./aiAppIcons";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles. */
import { WorkLogRow } from "../components/chat/WorkLog";
import { PlugZap } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import { connectionCatalogue, signInIsOptional } from "@amicited/cloud-client/connections";
import {
  availableEngines,
  engineConnection,
  supportedEngines,
  type TrackingEngine,
} from "@amicited/cloud-client/tracking";
import type {
  BrowserChoice,
  ConnectionId,
  ConnectionsSnapshot,
} from "@amicited/cloud-client/connectionsRpc";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { usePrimaryEnvironmentId } from "../state/environments";
import { ServerBrowserSurface } from "../browser/ServerBrowserSurface";
import { BrowserSurfaceSlot } from "../browser/BrowserSurfaceSlot";
import { previewRuntimeTabId } from "../browser/previewRuntimeTabId";
import { isElectron } from "../env";
import { useThreadPreviewState } from "../previewStateStore";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { engineLabel } from "./trackingPresentation";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "../components/ui/dialog";
import { Button } from "../components/ui/button";
import { toastManager } from "../components/ui/toast";
const subscription = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.connections.subscribe",
  label: "connections",
  idleTtlMs: 0,
});
const empty = Atom.make(
  AsyncResult.success<ConnectionsSnapshot>({ connections: [], requests: [], usage: null }),
);
const unavailable = Atom.make(false);
const connect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.connect",
  label: "connections:connect",
});
const cancel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.cancel",
  label: "connections:cancel",
});
const finish = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.finish",
  label: "connections:finish",
});
const disconnect = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.disconnect",
  label: "connections:disconnect",
});
const check = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.check",
  label: "connections:check",
});
const browserChoice = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.useBrowser",
  label: "connections:useBrowser",
});
const verifyCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.verify",
  label: "connections:verify",
});
const stopVerifyCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.connections.stopVerify",
  label: "connections:stopVerify",
});
export function useConnections(destination?: EnvironmentId) {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const environmentId = destination ?? primaryEnvironmentId;
  const result = useAtomValue(
    environmentId ? subscription({ environmentId, input: undefined }) : empty,
  );
  const snapshot = Option.getOrElse(
    AsyncResult.value(result),
    () => ({ connections: [], requests: [], usage: null }) as ConnectionsSnapshot,
  );
  const start = useAtomCommand(connect),
    stop = useAtomCommand(cancel),
    done = useAtomCommand(finish),
    remove = useAtomCommand(disconnect),
    probe = useAtomCommand(check),
    choose = useAtomCommand(browserChoice),
    startCheck = useAtomCommand(verifyCommand),
    stopCheck = useAtomCommand(stopVerifyCommand);
  const allowed = useAtomValue(environmentId ? connect.permissionAtom(environmentId) : unavailable);
  const canVerify = useAtomValue(
    environmentId ? verifyCommand.permissionAtom(environmentId) : unavailable,
  );
  const act = async (
    action: "connect" | "cancel" | "finish" | "disconnect" | "check",
    connectionId: ConnectionId,
  ) => {
    if (!environmentId) return;
    const r =
      action === "connect"
        ? await start({ environmentId, input: { connectionId } })
        : await { cancel: stop, finish: done, disconnect: remove, check: probe }[action]({
            environmentId,
            input: { connectionId },
          });
    if (r._tag === "Failure")
      toastManager.add({
        type: "error",
        title: "Could not update connection. Please try again.",
      });
  };
  const chooseBrowser = async (use: BrowserChoice) => {
    if (!environmentId) return;
    const r = await choose({ environmentId, input: { use } });
    if (r._tag === "Failure")
      toastManager.add({ type: "error", title: "Could not change the browser. Please try again." });
  };
  /** Starts an AI app's check; progress arrives on the subscription. */
  const verify = async (input: {
    engine: TrackingEngine;
    prompt: string;
    threadId: string;
    projectId?: string;
  }) => {
    if (!environmentId) return;
    const r = await startCheck({ environmentId, input });
    if (r._tag === "Failure")
      toastManager.add({ type: "error", title: "Could not start the check. Please try again." });
  };
  const stopVerify = async (engine: TrackingEngine) => {
    if (!environmentId) return;
    const r = await stopCheck({ environmentId, input: { engine } });
    if (r._tag === "Failure")
      toastManager.add({ type: "error", title: "Could not stop the check. Please try again." });
  };
  return {
    snapshot,
    /** False until the first snapshot arrives, while `snapshot` is an empty placeholder. */
    loaded: Option.isSome(AsyncResult.value(result)),
    environmentId,
    allowed,
    canVerify,
    act,
    chooseBrowser,
    verify,
    stopVerify,
  };
}
/** @public Onboarding composes this grid in slice 4. */
export function ConnectAiAppsGrid({
  excluded,
  onToggle,
}: {
  excluded: readonly string[];
  onToggle(engine: string): void;
}) {
  const state = useConnections();
  const available = availableEngines(state.snapshot.connections);
  if (!state.loaded) return <p role="status">Checking your AI apps…</p>;
  return (
    <section>
      <div className="am-engine-grid">
        {supportedEngines.map((engine) => {
          const id = engineConnection(engine);
          const row = state.snapshot.connections.find((r) => r.id === id);
          const ready = available.includes(engine);
          const guest = ready && row?.status !== "connected" && signInIsOptional(id);
          const name = engineLabel(engine);
          const AppIcon = aiAppIcons[engine];
          return (
            <article className="am-engine-tile" key={engine}>
              <span className="am-engine-logo">
                <AppIcon />
              </span>
              <div>
                <strong>{name}</strong>
                <p className="text-xs text-muted-foreground">
                  {guest
                    ? "Guest access"
                    : row?.status === "connected"
                      ? "Connected"
                      : ready
                        ? "Verified"
                        : "Sign-in required"}
                </p>
              </div>
              <div className="flex items-center gap-3">
                {(!ready || guest) && (
                  <Button
                    variant={guest ? "ghost" : "outline"}
                    size="sm"
                    aria-label={guest ? `Sign in to Google for ${name}` : `Sign in to ${name}`}
                    disabled={!state.allowed || row?.signingIn}
                    onClick={() => void state.act("connect", id)}
                  >
                    Sign in
                  </Button>
                )}
                {ready && (
                  <label>
                    <Checkbox
                      aria-label={`Track ${name}`}
                      checked={!excluded.includes(engine)}
                      onCheckedChange={() => onToggle(engine)}
                    />{" "}
                    Track
                  </label>
                )}
              </div>
            </article>
          );
        })}
      </div>
      <p className="am-muted">
        Your sign-ins stay on this computer. You can add apps later in AI Visibility.
      </p>
      <ConnectionSignIn state={state} />
    </section>
  );
}
/** The desktop app shows its own tab; elsewhere the server streams the page. */
export function ConnectionBrowserPage({
  environmentId,
  threadId,
  tabId,
  visible = true,
  zIndex = 30,
  layoutVersion,
}: {
  environmentId: EnvironmentId;
  threadId: string;
  tabId: string;
  visible?: boolean;
  zIndex?: number;
  /** Changes when content above moves the page without resizing it, so the desktop surface follows. */
  layoutVersion?: string;
}) {
  const primaryEnvironmentId = usePrimaryEnvironmentId();
  const threadRef = scopeThreadRef(environmentId, ThreadId.make(threadId));
  const preview = useThreadPreviewState(threadRef);
  const native =
    isElectron && environmentId === primaryEnvironmentId && !preview.sessions[tabId]?.headless;
  if (!native)
    return (
      <ServerBrowserSurface
        environmentId={environmentId}
        threadId={threadId}
        tabId={tabId}
        visible
      />
    );
  const runtimeTabId = previewRuntimeTabId(threadRef, preview.serverEpoch, tabId);
  return (
    <BrowserSurfaceSlot
      key={runtimeTabId}
      tabId={runtimeTabId}
      visible={visible}
      zIndex={zIndex}
      {...(layoutVersion === undefined ? {} : { layoutVersion })}
      className="h-full w-full"
    />
  );
}
export function ConnectionSignIn({ state }: { state: ReturnType<typeof useConnections> }) {
  const pending = state.snapshot.connections.find((r) => r.signingIn);
  return pending && state.environmentId ? (
    <PendingSignIn
      key={pending.id}
      pending={pending}
      state={state}
      environmentId={state.environmentId}
    />
  ) : null;
}

function PendingSignIn({
  state,
  pending,
  environmentId,
}: {
  state: ReturnType<typeof useConnections>;
  pending: ConnectionsSnapshot["connections"][number];
  environmentId: EnvironmentId;
}) {
  const [checking, setChecking] = useState(false);
  const [checked, setChecked] = useState(false);
  const label = connectionCatalogue.find((c) => c.id === pending.id)?.label;
  const cancel = () => void state.act("cancel", pending.id);
  const finish = async () => {
    setChecking(true);
    await state.act("finish", pending.id);
    setChecking(false);
    setChecked(true);
  };
  // Finish keeps the sign-in open when the page still looks signed out; say so instead of nothing.
  const notYet = !checking && checked && pending.status !== "connected";
  // Above the app shell: out of the window's drag strip, clear of its controls, over every container.
  if (pending.tabId && pending.threadId)
    return createPortal(
      <div
        role="dialog"
        aria-label={`Connect ${label}`}
        className="fixed inset-0 z-50 flex flex-col bg-background [-webkit-app-region:no-drag]"
      >
        <header
          className="flex items-center gap-3 border-b"
          style={{
            minHeight: "var(--workspace-topbar-height)",
            paddingLeft: "var(--workspace-controls-left, 0.75rem)",
            paddingRight: "var(--workspace-controls-right)",
          }}
        >
          <div className="min-w-0 flex-1">
            <p className="font-medium">Connect {label}</p>
            {notYet ? (
              <p role="alert" className="text-xs text-destructive">
                You're not signed in to {label} yet. Log in on the page below, then choose Finish
                connecting again.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Sign in below. This window closes automatically when you’re connected.
                {signInIsOptional(pending.id) && " To keep using guest access, choose Cancel."}
              </p>
            )}
          </div>
          <Button variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button disabled={checking} onClick={() => void finish()}>
            {checking ? "Checking…" : "Finish connecting"}
          </Button>
        </header>
        <div className="min-h-0 flex-1">
          <ConnectionBrowserPage
            environmentId={environmentId}
            threadId={pending.threadId}
            tabId={pending.tabId}
            zIndex={70}
          />
        </div>
      </div>,
      document.body,
    );
  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogPopup>
        <DialogHeader>
          <DialogTitle>Connect {label}</DialogTitle>
          <DialogDescription>
            Sign in to {label} in the tab that opened in your browser.
          </DialogDescription>
        </DialogHeader>
        <DialogPanel>
          {notYet ? (
            <p role="alert">You’re not signed in to {label} yet.</p>
          ) : (
            <p>Waiting for you to sign in…</p>
          )}
          <Button variant="outline" onClick={cancel}>
            Cancel
          </Button>
          <Button disabled={checking} onClick={() => void finish()}>
            {checking ? "Checking…" : "Finish connecting"}
          </Button>
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
export function ConnectionChatCards({
  threadRef,
}: {
  threadRef: import("@t3tools/contracts").ScopedThreadRef | null;
}) {
  const state = useConnections(threadRef?.environmentId);
  const [dismissed, setDismissed] = useState<string[]>([]);
  return (
    <>
      {state.snapshot.requests
        .filter((r) => r.threadId === threadRef?.threadId && !dismissed.includes(r.connectionId))
        .map((r) => (
          <section className="am-card" key={r.connectionId}>
            <WorkLogRow icon={<PlugZap className="size-3.5" />} label={r.message} wrapLabel />
            <p>
              Your sign-in stays on this computer. Agents only do what is listed in Connections.
            </p>
            {r.connectionId === "linkedin" ? (
              <Link to="/marketing-settings" search={{ connect: "linkedin" }}>
                Review LinkedIn accounts and schedule
              </Link>
            ) : (
              <Button
                disabled={!state.allowed}
                onClick={() => void state.act("connect", r.connectionId)}
              >
                Sign in again
              </Button>
            )}
            <Button
              variant="ghost"
              onClick={() => setDismissed((rows) => [...rows, r.connectionId])}
            >
              Not now
            </Button>
          </section>
        ))}
      <ConnectionSignIn state={state} />
    </>
  );
}
