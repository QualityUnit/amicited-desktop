import { signInIsOptional, sites } from "@amicited/cloud-client/connections";
import type { ConnectionsSnapshot } from "@amicited/cloud-client/connectionsRpc";
import { Link, useNavigate } from "@tanstack/react-router";
import { ArrowLeft, ChevronRight, CircleCheck, Monitor, TriangleAlert } from "lucide-react";
import { useEffect, useEffectEvent } from "react";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { CloudAiApps } from "./CloudAiApps";
import { aiAppIcons } from "./aiAppIcons";
import { ConnectionSignIn, useConnections } from "./amicitedConnections";
import { useWorkspacePlan } from "./amicitedPlan";
import { BudgetBar } from "./amicitedTracking";
import { connectionLabels } from "./trackingPresentation";

export const visibilityApps = Object.values(sites).filter((site) => site.id !== "linkedin");
type App = (typeof visibilityApps)[number];
type State = ReturnType<typeof useConnections>;
type Connection = ConnectionsSnapshot["connections"][number];
const settings = { connect: "ai-visibility" };

export function VisibilitySettings({
  workspaceId,
  selected,
  reconnect,
}: {
  workspaceId: string | undefined;
  selected: App | undefined;
  reconnect: boolean;
}) {
  const navigate = useNavigate();
  const state = useConnections();
  const connectRequested = useEffectEvent((app: App["id"]) => {
    void navigate({ to: "/marketing-settings", search: { ...settings, app }, replace: true });
    void state.act("connect", app);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Consume an Issue's sign-in request once, leaving a passive detail URL in history.
  useEffect(() => {
    if (reconnect && selected && state.allowed) connectRequested(selected.id);
  }, [reconnect, selected, state.allowed]);

  return (
    <>
      {selected ? (
        <AppDetails state={state} app={selected} />
      ) : (
        <VisibilityApps state={state} workspaceId={workspaceId} />
      )}
      <ConnectionSignIn state={state} />
    </>
  );
}

function VisibilityApps({ state, workspaceId }: { state: State; workspaceId: string | undefined }) {
  const plan = useWorkspacePlan({ workspaceId });
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Button variant="ghost" size="sm" render={<Link to="/marketing-settings" search={{}} />}>
          <ArrowLeft /> Connections
        </Button>
        <Button variant="outline" size="sm" render={<Link to="/visibility" />}>
          Open AI Visibility
        </Button>
      </div>
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">AI Visibility settings</h1>
        <p className="text-muted-foreground">
          Manage the sign-ins used for prompt checks on this computer.
        </p>
      </header>
      <section aria-label="AI apps" className="divide-y rounded-xl border bg-card px-4 sm:px-5">
        {visibilityApps.map((app) => {
          const row = state.snapshot.connections.find((r) => r.id === app.id);
          const Icon = aiAppIcons[app.id];
          return (
            <div key={app.id} className="group relative flex min-w-0 items-center gap-3 py-4">
              <Link
                to="/marketing-settings"
                search={{ ...settings, app: app.id }}
                aria-label={`${app.label} connection details`}
                className="flex min-w-0 flex-1 items-center gap-3 outline-none after:absolute after:inset-0 after:rounded-lg focus-visible:after:ring-2 focus-visible:after:ring-ring focus-visible:after:ring-inset"
              >
                <Icon className="size-6 shrink-0" aria-hidden />
                <div className="min-w-0">
                  <h2 className="font-medium">{app.label}</h2>
                  <SignInStatus row={row} />
                </div>
              </Link>
              {row && row.status !== "connected" && (
                <div className="relative">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!state.allowed || row.signingIn}
                    onClick={() => void state.act("connect", app.id)}
                  >
                    {row.status === "not_set_up" ? "Connect" : "Reconnect"}
                  </Button>
                </div>
              )}
              <ChevronRight
                className="pointer-events-none size-4 shrink-0 text-muted-foreground group-hover:text-foreground"
                aria-hidden
              />
            </div>
          );
        })}
      </section>
      <BrowserChoiceCard state={state} />
      <CloudAiApps plan={plan} workspaceId={workspaceId} />
    </>
  );
}

function SignInStatus({ row }: { row: Connection | undefined }) {
  if (!row) return null;
  const connected = row.status === "connected";
  const attention = row.status === "needs_attention" || row.status === "signed_out";
  return (
    <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {connected && <CircleCheck className="size-3.5 text-success-foreground" aria-hidden />}
      {attention && <TriangleAlert className="size-3.5 text-warning-foreground" aria-hidden />}
      {row.signingIn
        ? "Waiting for sign-in"
        : row.status === "not_set_up" && signInIsOptional(row.id)
          ? "Guest access · Sign-in optional"
          : connectionLabels[row.status]}
    </p>
  );
}

function AppDetails({ state, app }: { state: State; app: App }) {
  const row = state.snapshot.connections.find((r) => r.id === app.id);
  const Icon = aiAppIcons[app.id];
  const { usage } = state.snapshot;
  return (
    <>
      <div>
        <Button
          variant="ghost"
          size="sm"
          render={<Link to="/marketing-settings" search={settings} />}
        >
          <ArrowLeft /> AI Visibility settings
        </Button>
      </div>
      <header className="flex items-center gap-3">
        <Icon className="size-8 shrink-0" aria-hidden />
        <div className="grid gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">{app.label}</h1>
          <SignInStatus row={row} />
        </div>
      </header>
      {row ? (
        <>
          <section aria-label="Sign-in" className="grid gap-4 rounded-xl border bg-card p-5">
            <p className="text-muted-foreground">
              Agents can send your prompts and read the answers. They cannot change your settings,
              chats or memory.
            </p>
            <dl className="grid gap-2">
              {(
                [
                  ["Last checked", row.lastChecked],
                  ["Last used", row.lastUsed],
                ] as const
              ).map(([label, at]) => (
                <div key={label} className="flex flex-wrap justify-between gap-x-4">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd>{at ? new Date(at).toLocaleString() : "Never"}</dd>
                </div>
              ))}
            </dl>
            <div className="flex flex-wrap items-center gap-2">
              <Button
                disabled={!state.allowed || row.signingIn}
                onClick={() => void state.act("connect", row.id)}
              >
                {row.status === "not_set_up" ? "Connect" : "Sign in again"}
              </Button>
              <Button
                variant="outline"
                disabled={!state.allowed || row.signingIn}
                onClick={() => void state.act("check", row.id)}
              >
                Check sign-in
              </Button>
              {row.status !== "not_set_up" && (
                <Button
                  variant="ghost"
                  disabled={!state.allowed || row.signingIn}
                  onClick={() => void state.act("disconnect", row.id)}
                >
                  Disconnect
                </Button>
              )}
            </div>
          </section>
          <section className="grid gap-3 rounded-xl border bg-card p-5">
            <h2 className="font-semibold">Websites using this connection</h2>
            {row.usedBy.length ? (
              row.usedBy.map((website) => (
                <div key={website.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="break-all">{website.label}</span>
                  <Button
                    variant="outline"
                    size="sm"
                    render={<Link to="/prompts" search={{ site: website.id }} />}
                  >
                    Open prompts
                  </Button>
                </div>
              ))
            ) : (
              <p className="text-muted-foreground">No websites use this connection yet.</p>
            )}
            {usage && (
              <div>
                <p>
                  {usage.used} of {usage.limit} free daily prompts used on this computer
                </p>
                <BudgetBar used={usage.used} />
              </div>
            )}
          </section>
        </>
      ) : (
        <p role="status">{state.loaded ? "Connection unavailable." : "Checking sign-in…"}</p>
      )}
    </>
  );
}

function BrowserChoiceCard({ state }: { state: State }) {
  const browser = state.snapshot.browser;
  if (!browser) return null;
  const own = browser.use === "connector";
  return (
    <section className="grid gap-2 rounded-xl border bg-card p-5">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        <Monitor className="size-4" /> Browser
      </h2>
      <p className="text-muted-foreground">
        {own
          ? `Sign-ins and checks use your browser through AmICited Connector. ${
              browser.connector
                ? `Connected in ${browser.connector}.`
                : (browser.connectorSetup ?? "")
            }`
          : "Sign-ins and checks use AmICited’s built-in browser."}
      </p>
      <Collapsible defaultOpen={own}>
        <CollapsibleTrigger render={<Button variant="ghost" size="sm" />}>
          Change browser <ChevronRight />
        </CollapsibleTrigger>
        <CollapsiblePanel>
          <div className="flex flex-col items-start gap-3 pt-2">
            <p className="text-muted-foreground">
              {own
                ? "You’ll need to sign in again to each app in AmICited’s browser."
                : "If a site won’t let you sign in here, use your browser with the AmICited Connector extension."}
            </p>
            <Button
              variant="outline"
              size="sm"
              disabled={!state.allowed}
              onClick={() => void state.chooseBrowser(own ? "app" : "connector")}
            >
              {own ? "Use AmICited’s browser" : "Use my own browser"}
            </Button>
          </div>
        </CollapsiblePanel>
      </Collapsible>
    </section>
  );
}
