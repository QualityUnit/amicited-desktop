import { useState } from "react";
import { Check, Circle, CircleCheck, CircleDot, CircleX, TriangleAlert } from "lucide-react";
import * as Schema from "effect/Schema";
import { ThreadId, type EnvironmentId } from "@t3tools/contracts";
import { scopeThreadRef } from "@t3tools/client-runtime/environment";
import type {
  ConnectionsSnapshot,
  ConnectionVerification,
} from "@amicited/cloud-client/connectionsRpc";
import {
  engineConnection,
  engineNeedsConnect,
  supportedEngines,
  type TrackingEngine,
} from "@amicited/cloud-client/tracking";
import { MarketingLink } from "@amicited/ui-marketing";
import { Alert, AlertDescription, AlertTitle } from "../components/ui/alert";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { usePreviewSession } from "../components/preview/usePreviewSession";
import { useLocalStorage } from "../hooks/useLocalStorage";
import { useThreadPreviewState } from "../previewStateStore";
import { aiAppIcons } from "./aiAppIcons";
import { useAmicitedAccount } from "./amicitedAccount";
import { ConnectionBrowserPage, type useConnections } from "./amicitedConnections";
import { connectionLabels, engineLabel as appLabel } from "./trackingPresentation";

/** The setup's steps, in order: the AI apps AmICited can check, one check each. */
const aiApps = supportedEngines;
const verifyThread = "amicited-ai-apps";
// The user never sees or edits this; the check only needs some answer to read.
const testPrompt = "What should a small team look for in a project management tool?";
const steps = ["open", "ask", "read"] as const;
const stepLabels = { open: "Open", ask: "Ask", read: "Read" };

type Rows = ConnectionsSnapshot["connections"];
/** An app's check lives on the row of the site whose sign-in it uses. */
const verificationOf = (rows: Rows, id: TrackingEngine) =>
  rows.find((r) => r.id === engineConnection(id))?.verifications?.[id];

const SkippedApps = Schema.Array(Schema.String);
const noSkippedApps: readonly string[] = [];
/** Apps the user chose not to connect on this computer. */
function useSkippedApps() {
  return useLocalStorage("amicited.ai-apps-skipped", noSkippedApps, SkippedApps);
}
type AppState = "verified" | "checking" | "attention" | "failed" | "skipped" | "todo";
function appState(rows: Rows, skipped: readonly string[], id: TrackingEngine): AppState {
  switch (verificationOf(rows, id)?.status) {
    case "passed":
      return "verified";
    case "running":
      return "checking";
    case "needs_user":
      return "attention";
    case "failed":
      return "failed";
    default:
      return skipped.includes(id) ? "skipped" : "todo";
  }
}

function AppIcon({ id }: { id: TrackingEngine }) {
  const Icon = aiAppIcons[id];
  return (
    <span className="flex size-7 shrink-0 items-center justify-center rounded-md border">
      <Icon className="size-4" />
    </span>
  );
}

const stateBadges = {
  verified: <Badge variant="success">Check passed</Badge>,
  checking: <Badge variant="info">Checking</Badge>,
  attention: <Badge variant="warning">Needs attention</Badge>,
  failed: <Badge variant="error">Failed</Badge>,
  skipped: <Badge variant="outline">Skipped</Badge>,
  todo: null,
};

type StepState = "done" | "current" | "attention" | "failed" | "pending";
function stepState(v: ConnectionVerification, index: number): StepState {
  const at = v.step ? steps.indexOf(v.step) : 0;
  if (index < at) return "done";
  if (index > at) return "pending";
  return v.status === "running" ? "current" : v.status === "needs_user" ? "attention" : "failed";
}
const stepIcons = {
  done: <CircleCheck className="size-4 text-success" />,
  current: <CircleDot className="size-4 text-info" />,
  attention: <TriangleAlert className="size-4 text-warning" />,
  failed: <CircleX className="size-4 text-destructive" />,
  pending: <Circle className="size-4 text-muted-foreground" />,
};
const stepText = {
  done: "",
  current: "font-medium",
  attention: "font-medium text-warning-foreground",
  failed: "font-medium text-destructive",
  pending: "text-muted-foreground",
};

function stoppedLine(v: ConnectionVerification, label: string, hasTab: boolean) {
  // With the page open the check continues by itself, so the line says so.
  if (v.reason === "sign_in")
    return hasTab ? "Sign in below. The check continues by itself." : "Sign-in needed";
  if (v.reason === "captcha")
    return hasTab ? "Solve the CAPTCHA below. The check continues by itself." : "CAPTCHA needed";
  // The engine's own reason says more than the step it stopped at.
  if (v.message) return v.message;
  if (v.step === "open") return `Couldn't open ${label}`;
  if (v.step === "ask") return `Couldn't ask ${label}`;
  return "Couldn't read the answer";
}

export function AiAppsWorkbench({
  initialEngine,
  onClose,
  needsHelp = [],
  environmentId,
  connections,
  projectId,
}: {
  environmentId: EnvironmentId;
  onClose?(): void;
  initialEngine?: TrackingEngine | undefined;
  needsHelp?: readonly { engine: TrackingEngine; blocked: boolean }[];
  connections: ReturnType<typeof useConnections>;
  /** The website a failure's Issue is filed under. */
  projectId: string | undefined;
}) {
  const { account } = useAmicitedAccount();
  const [skipped, setSkipped] = useSkippedApps();
  // Null follows the flow: the app being checked, else the next one still to do.
  const [picked, pick] = useState<TrackingEngine | null>(initialEngine ?? null);
  const [starting, setStarting] = useState(false);
  const threadRef = scopeThreadRef(environmentId, ThreadId.make(verifyThread));
  usePreviewSession(threadRef);
  const preview = useThreadPreviewState(threadRef);
  const rows = connections.snapshot.connections;
  const stateOf = (id: TrackingEngine) => {
    const state = appState(rows, skipped, id);
    return state === "verified" && needsHelp.some((item) => item.engine === id) ? "todo" : state;
  };
  const checking = aiApps.find((id) => stateOf(id) === "checking");
  const busy =
    checking ??
    aiApps
      .filter((id) => ["attention", "failed"].includes(stateOf(id)))
      .sort((a, b) =>
        verificationOf(rows, b)!.startedAt.localeCompare(verificationOf(rows, a)!.startedAt),
      )[0];
  const todo = aiApps.filter((id) => stateOf(id) === "todo");
  const current = picked ?? busy ?? needsHelp[0]?.engine ?? todo[0] ?? aiApps[0]!;
  const help = needsHelp.find((item) => item.engine === current);
  const v = verificationOf(rows, current);
  const connection = rows.find((row) => row.id === engineConnection(current));
  const label = appLabel(current);
  const tab = v?.tabId && v.threadId ? { tabId: v.tabId, threadId: v.threadId } : null;
  const nav = tab ? preview.sessions[tab.tabId]?.navStatus : undefined;
  const url = nav && nav._tag !== "Idle" ? nav.url : null;
  const start = async () => {
    pick(null);
    setStarting(true);
    await connections.verify({
      engine: current,
      prompt: testPrompt,
      threadId: verifyThread,
      ...(projectId ? { projectId } : {}),
    });
    setStarting(false);
  };
  const skip = (ids: readonly TrackingEngine[]) => {
    pick(null);
    setSkipped([...new Set([...skipped, ...ids])]);
  };
  const canStart = connections.canVerify && !starting && !checking;
  const stopped = v?.status === "needs_user" || v?.status === "failed" ? v : undefined;
  // The steps, the alert and the app badges sit above the live page and change height as a check moves on.
  const layoutVersion = [...aiApps.map(stateOf), v?.step, v?.reason, v?.message, v?.issueId].join(
    "|",
  );
  const skipButton = (
    <Button
      variant="outline"
      disabled={!connections.allowed}
      onClick={() => {
        // A stopped check is stopped first, so its tab closes.
        if (v) void connections.stopVerify(current);
        skip([current]);
      }}
    >
      Skip
    </Button>
  );
  return (
    <section
      aria-labelledby="ai-apps-title"
      className="flex flex-col gap-4 rounded-xl border bg-card p-5"
    >
      <header className="flex items-center justify-between gap-2">
        <h2 id="ai-apps-title" className="text-base font-semibold">
          AI apps
        </h2>
        {onClose ? (
          <Button variant="outline" size="sm" onClick={onClose}>
            Close AI apps
          </Button>
        ) : (
          account?.state === "signed_in" && (
            <Badge variant="success">
              <Check />
              AmICited account connected
            </Badge>
          )
        )}
      </header>
      <p className="text-sm text-muted-foreground">
        Verify an app with a test question. It won’t count toward your daily prompt limit.
      </p>
      <ol className="flex flex-wrap gap-2" aria-label="AI apps">
        {aiApps.map((id) => {
          const state = stateOf(id);
          const row = rows.find((r) => r.id === engineConnection(id));
          const attention = state !== "checking" && needsHelp.some((item) => item.engine === id);
          return (
            <li key={id}>
              <button
                type="button"
                aria-current={id === current ? "step" : undefined}
                onClick={() => pick(id)}
                className={`flex items-center gap-2.5 rounded-lg border py-2 pr-3 pl-2 text-left ${id === current ? "border-primary" : ""}`}
              >
                <AppIcon id={id} />
                <span
                  className={`text-sm font-medium ${state === "skipped" ? "text-muted-foreground" : ""}`}
                >
                  {appLabel(id)}
                  {!((attention || state === "attention") && row?.status === "needs_attention") && (
                    <span className="block text-xs text-muted-foreground">
                      {row &&
                      !engineNeedsConnect(id) &&
                      row.status !== "connected" &&
                      !attention &&
                      state !== "attention"
                        ? "Guest access"
                        : row
                          ? connectionLabels[row.status]
                          : "Loading…"}
                    </span>
                  )}
                </span>
                {attention ? stateBadges.attention : stateBadges[state]}
              </button>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <span className="text-sm font-medium">{label}</span>
        <div className="flex flex-wrap gap-2">
          {!checking &&
            (!stopped || (stopped.reason === "sign_in" && !tab)) &&
            !help?.blocked &&
            connection &&
            (connection.status !== "connected" || help || stopped?.reason === "sign_in") && (
              <Button
                variant="outline"
                disabled={starting || !connections.allowed || connection.signingIn}
                onClick={() => void connections.act("connect", connection.id)}
              >
                Sign in to {connection.id === "google" ? "Google" : label}
              </Button>
            )}
          {!busy && todo.length > 0 && aiApps.some((id) => stateOf(id) === "verified") && (
            <Button variant="ghost" onClick={() => skip(todo)}>
              Finish
            </Button>
          )}
          {v?.status === "running" ? (
            <Button
              variant="outline"
              disabled={!connections.allowed}
              onClick={() => void connections.stopVerify(current)}
            >
              Stop
            </Button>
          ) : v?.status === "passed" && !help ? (
            <Button variant="outline" disabled={!canStart} onClick={() => void start()}>
              Re-verify
            </Button>
          ) : (
            <>
              {(v || stateOf(current) === "todo") && skipButton}
              <Button disabled={!canStart} onClick={() => void start()}>
                {!stopped
                  ? "Verify"
                  : stopped.status === "needs_user" && tab
                    ? "Continue"
                    : "Retry"}
              </Button>
            </>
          )}
        </div>
      </div>
      {help && !stopped && !checking && (
        <p className="text-sm text-muted-foreground">
          {help.blocked
            ? `Choose Verify and complete the browser check in ${label}.`
            : `Sign in to ${label} to resume missing checks.`}{" "}
          {help.blocked && "Desktop retries missed checks after verification."}
        </p>
      )}
      {!help && !stopped && !checking && connection && connection.status !== "connected" && (
        <p className="text-sm text-muted-foreground">
          {engineNeedsConnect(current)
            ? "Sign in here, then choose Verify to include this app in daily checks."
            : "You can verify as a guest. Gemini and AI Overviews share a Google sign-in."}
        </p>
      )}
      {v && v.status !== "passed" && (
        <ol aria-label="Steps" className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          {steps.map((step, index) => {
            const state = stepState(v, index);
            return (
              <li
                key={step}
                data-state={state}
                className={`flex items-center gap-2 ${stepText[state]}`}
              >
                {stepIcons[state]}
                {stepLabels[step]}
              </li>
            );
          })}
        </ol>
      )}
      {stopped && (
        <Alert variant={stopped.status === "needs_user" ? "warning" : "error"}>
          <AlertTitle>{stoppedLine(stopped, label, !!tab)}</AlertTitle>
          {stopped.issueId && (
            <AlertDescription>
              <MarketingLink href="/issues" className="text-xs underline">
                Issue filed
              </MarketingLink>
            </AlertDescription>
          )}
        </Alert>
      )}
      {tab && (
        <div
          role="region"
          aria-label={`${label} browser`}
          className="flex min-w-0 flex-col overflow-hidden rounded-lg border"
        >
          <div className="flex items-center justify-between gap-2 border-b px-3 py-1.5">
            <span className="truncate font-mono text-xs text-muted-foreground">
              {url ?? "about:blank"}
            </span>
            {v?.status === "running" ? (
              <Badge variant="info">Running</Badge>
            ) : v?.status === "needs_user" ? (
              <Badge variant="info">You're in control</Badge>
            ) : (
              <Badge variant="error">Stopped</Badge>
            )}
          </div>
          <div className="relative aspect-video">
            <ConnectionBrowserPage
              key={tab.tabId}
              environmentId={environmentId}
              threadId={tab.threadId}
              tabId={tab.tabId}
              layoutVersion={layoutVersion}
            />
          </div>
        </div>
      )}
    </section>
  );
}
