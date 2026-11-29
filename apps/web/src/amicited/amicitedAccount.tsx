import { WindowDragStrip } from "./WindowDragStrip";
import { AccountGateScreen, BrowserSignInPreview } from "./AccountGateScreen";
import { useIssues } from "../marketingIssues";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited setup classes are owned by the marketing package. */
import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from "react";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import * as Option from "effect/Option";
import {
  createEnvironmentRpcCommand,
  createEnvironmentRpcSubscriptionAtomFamily,
} from "@t3tools/client-runtime/state/runtime";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { usePrimaryEnvironmentId } from "../state/environments";
import { AmICitedLoader, AmICitedMark, marketingNavigate } from "@amicited/ui-marketing";
import { useTracking, BudgetBar } from "./amicitedTracking";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { Badge } from "../components/ui/badge";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { openCloudSubscription } from "../amicitedSubscription";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { useWorkspaceSearch } from "./workspaceSearch";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuRadioGroup,
  MenuRadioItem,
  MenuRadioItemIndicator,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { Tooltip, TooltipPopup, TooltipTrigger } from "../components/ui/tooltip";
import { ChevronsUpDown, MoreHorizontal, Plus, Settings } from "lucide-react";
import { pluralize } from "@amicited/cloud-client/formatting";
import { toastManager } from "../components/ui/toast";
import { publish } from "../marketingDomainStore";
import { useLocation } from "@tanstack/react-router";
const stream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.account.subscribe",
  label: "account:subscribe",
  idleTtlMs: 0,
});
import type * as Schema from "effect/Schema";
import type { AccountStatus } from "@amicited/cloud-client/rpc";
import { DomainLogo } from "./DomainLogo";
const absent = Atom.make<
  AsyncResult.AsyncResult<Schema.Schema.Type<typeof AccountStatus>, unknown>
>(AsyncResult.initial());
const add = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.addWorkspace",
  label: "account:add",
});
const cancel = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.cancelSignIn",
  label: "account:cancel",
});
const reopen = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.reopenSignIn",
  label: "account:reopen",
});
export const switchCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.switchWorkspace",
  label: "account:switch",
});
const remove = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.removeWorkspace",
  label: "account:remove",
});
const signOut = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.signOut",
  label: "account:signOut",
});
const older = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.older",
  label: "account:older",
});
const adopt = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.adopt",
  label: "account:adopt",
});
const noPermission = Atom.make(false);
const domains = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.domains.list",
  label: "account:domains",
});
export function useAmicitedAccount(
  destination?: import("@t3tools/contracts").EnvironmentId | null,
) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ?? primary;
  const value = useAtomValue(environmentId ? stream({ environmentId, input: undefined }) : absent);
  const saved = Option.getOrElse(AsyncResult.value(value), () => null);
  const issues = useIssues(environmentId);
  const account = saved && {
    ...saved,
    workspaces: saved.workspaces.map((w) => ({
      ...w,
      attentionCount: Math.max(
        w.attentionCount,
        issues.issues.filter(
          (issue) => issue.status === "open" && w.projectIds?.includes(issue.projectId),
        ).length,
      ),
    })),
  };
  const current = account?.workspaces.find((w) => w.id === account.currentWorkspaceId);
  return { account, current, environmentId };
}
function useAccountActions() {
  const state = useAmicitedAccount();
  const doAdd = useAtomCommand(add),
    doCancel = useAtomCommand(cancel),
    doReopen = useAtomCommand(reopen),
    doSwitch = useAtomCommand(switchCommand),
    doRemove = useAtomCommand(remove),
    doSignOut = useAtomCommand(signOut);
  const { environmentId } = state;
  const canManage = useAtomValue(environmentId ? add.permissionAtom(environmentId) : noPermission);
  return {
    ...state,
    canManage,
    add: () => environmentId && doAdd({ environmentId, input: undefined }),
    cancel: () => environmentId && doCancel({ environmentId, input: undefined }),
    reopen: () => environmentId && doReopen({ environmentId, input: undefined }),
    switch: async (workspaceId: string) => {
      if (!environmentId) return;
      const result = await doSwitch({ environmentId, input: { workspaceId } });
      if (result._tag === "Success") {
        toastManager.add({
          type: "success",
          actionProps: {
            children: "Undo",
            onClick: () => {
              if (state.current)
                void doSwitch({ environmentId, input: { workspaceId: state.current.id } });
            },
          },
          title: `Switched to ${result.value.workspaces.find((w) => w.id === workspaceId)?.name}`,
        });
        marketingNavigate("/home");
      }
    },
    remove: (workspaceId: string) =>
      environmentId && doRemove({ environmentId, input: { workspaceId } }),
    signOut: () => environmentId && doSignOut({ environmentId, input: undefined }),
  };
}
export function AmicitedAccountGate({ children }: { children: ReactNode }) {
  const actions = useAccountActions();
  const readDomains = useEffectEvent(useAtomCommand(domains));
  const [loadedWorkspaceId, setLoadedWorkspaceId] = useState<string | undefined>(undefined);
  const pathname = useLocation({ select: (location) => location.pathname });
  const { account, current, environmentId } = actions;
  const currentId = account?.currentWorkspaceId;
  const previousWorkspace = useRef<string | undefined>(undefined);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Workspace changes invalidate the environment's scoped domain cache.
  useEffect(() => {
    if (!environmentId) return;
    publish(environmentId, []);
    if (!currentId) return;
    if (previousWorkspace.current && previousWorkspace.current !== currentId)
      marketingNavigate("/home");
    previousWorkspace.current = currentId;
    let active = true;
    void readDomains({ environmentId, input: undefined }).then((r) => {
      if (active && r._tag === "Success") {
        publish(environmentId, r.value);
        setLoadedWorkspaceId(currentId);
      }
    });
    return () => {
      active = false;
    };
  }, [environmentId, currentId]);
  if (["/pair", "/connect", "/connect-agent"].includes(pathname)) return children;
  if (!environmentId) return children;
  if (!account)
    return (
      <main data-am="am-setup-loading">
        <WindowDragStrip />
        <AmICitedLoader label="Connecting to your AmICited account…" />
      </main>
    );
  if (account.state === "signed_in" && currentId !== loadedWorkspaceId)
    return (
      <main data-am="am-setup-loading">
        <WindowDragStrip />
        <AmICitedLoader label={`Loading ${current?.name ?? "your"} workspace…`} />
      </main>
    );
  if (account.state === "signed_in" && account.signingIn)
    return (
      <main data-am="am-setup" data-onboarding-surface="">
        <WindowDragStrip />
        <div data-am="am-setup-column">
          <div data-am="am-setup-brand">
            <AmICitedMark />
            <span className="am-muted">
              {current?.email} · {current?.name} workspace
            </span>
          </div>
          <nav data-am="am-setup-progress">Add workspace</nav>
          <header>
            <h1>Add another workspace</h1>
            <p className="am-muted">
              We opened AmICited in your browser. Choose the workspace to add there; this screen
              moves on by itself.
            </p>
          </header>
          <section data-am="am-setup-cloud">
            <p>Waiting for your browser…</p>
            <p className="am-muted">{current?.name} stays open in the app meanwhile</p>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => void actions.cancel()}>
                Cancel
              </Button>
              <Button variant="outline" onClick={() => void actions.reopen()}>
                Open the page again
              </Button>
            </div>
          </section>
          <BrowserSignInPreview
            email={current?.email}
            accountWide={account.accountWide}
            workspaces={account.workspaces.map((w) => w.name)}
          />
          <div className="flex-1" />
          <footer data-am="am-setup-footer">
            <Button variant="ghost" onClick={() => void actions.cancel()}>
              Back to {current?.name}
            </Button>
            <span className="am-muted">
              Each workspace keeps its own websites and chats. You switch in the sidebar.
            </span>
          </footer>
        </div>
      </main>
    );
  if (account.state === "signed_in") return <>{children}</>;
  return (
    <AccountGateScreen
      account={account}
      current={current}
      actions={actions}
      workspaceSwitcher={<WorkspaceSwitcher />}
    />
  );
}

const workspaceTone = (id: string) =>
  [...id].reduce((hash, char) => (hash * 31 + char.charCodeAt(0)) >>> 0, 0) % 6;

function WorkspaceAvatar({
  workspace,
  attention = false,
}: {
  workspace: { id: string; name: string };
  attention?: boolean;
}) {
  return (
    <span data-am="am-ws-avatar" data-tone={workspaceTone(workspace.id)} aria-hidden="true">
      {workspace.name.trim()[0]?.toUpperCase() ?? "?"}
      {attention && <i />}
    </span>
  );
}

export function WorkspaceSwitcher({ compact = false }: { compact?: boolean }) {
  const actions = useAccountActions();
  if (!actions.account || !actions.current) return null;
  const { account, current } = actions;
  const needing = account.workspaces.filter(
    (w) => w.id !== current.id && (w.attentionCount > 0 || w.sessionEnded),
  );
  return (
    <Menu>
      <Tooltip>
        <TooltipTrigger
          render={
            <MenuTrigger
              render={
                <button
                  type="button"
                  data-am="am-ws-trigger"
                  data-compact={compact ? "" : undefined}
                  disabled={!actions.canManage}
                  aria-label={`Workspace: ${current.name}. ${
                    needing.length > 0
                      ? `${needing.map((w) => w.name).join(", ")} needs attention. `
                      : ""
                  }Switch workspace`}
                />
              }
            />
          }
        >
          <WorkspaceAvatar workspace={current} attention={needing.length > 0} />
          <span data-am="am-ws-name">{current.name}</span>
          <span data-am="am-ws-plan">{current.plan}</span>
          <ChevronsUpDown aria-hidden="true" />
        </TooltipTrigger>
        <TooltipPopup side="right">{current.name}</TooltipPopup>
      </Tooltip>
      <MenuPopup align="start">
        <div data-am="am-ws-menu">
          <MenuGroup>
            <MenuGroupLabel>
              <span data-am="am-ws-email">{current.email}</span>
            </MenuGroupLabel>
            <MenuRadioGroup value={current.id}>
              {account.workspaces.map((w) => (
                <Tooltip key={w.id}>
                  <TooltipTrigger
                    render={
                      <MenuRadioItem
                        value={w.id}
                        closeOnClick
                        onClick={() => void actions.switch(w.id)}
                      />
                    }
                  >
                    <span data-am="am-ws-row">
                      <WorkspaceAvatar workspace={w} />
                      <span data-am="am-ws-text">
                        <span data-am="am-ws-name">{w.name}</span>
                        <span data-am="am-ws-meta">
                          {w.plan} · {pluralize(w.websites.length, "website")}
                        </span>
                      </span>
                      {w.sessionEnded ? (
                        <span data-am="am-ws-pill" data-state="ended">
                          Signed out
                        </span>
                      ) : w.attentionCount > 0 ? (
                        <span data-am="am-ws-pill" data-state="attention">
                          {pluralize(w.attentionCount, "new issue")}
                        </span>
                      ) : null}
                      <MenuRadioItemIndicator />
                    </span>
                  </TooltipTrigger>
                  <TooltipPopup side="right">{w.name}</TooltipPopup>
                </Tooltip>
              ))}
            </MenuRadioGroup>
          </MenuGroup>
          <MenuSeparator />
          <div data-am="am-ws-actions">
            <MenuItem onClick={() => void actions.add()}>
              <Plus />
              Add another workspace
            </MenuItem>
            <MenuItem onClick={() => marketingNavigate("/settings/general")}>
              <Settings />
              Manage workspaces
            </MenuItem>
          </div>
        </div>
      </MenuPopup>
    </Menu>
  );
}
const planLabel = (plan: string) => `${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan`;

export function AccountSettings() {
  const actions = useAccountActions();
  const tracking = useTracking();
  const [confirmation, setConfirmation] = useState<{ workspaceId?: string } | null>(null);
  const [query, setQuery] = useState("");
  const found = useWorkspaceSearch(query);
  const { account, current } = actions;
  if (!account) return null;
  const others = found.rows.filter(
    (row) => !account.workspaces.some((workspace) => workspace.id === row.id),
  );
  const usage = tracking.snapshot.usage;
  const full = current?.access === "full";
  return (
    <>
      <SettingsSection title="Account">
        <SettingsRow
          title={current?.email}
          description="Signed in to AmICited"
          control={
            <Button size="xs" variant="outline" onClick={() => setConfirmation({})}>
              Sign out
            </Button>
          }
        />
        {current && (
          <SettingsRow
            title={planLabel(current.plan)}
            description={
              full
                ? "Cloud tracking, plus local audits and 20 prompts a day on this computer."
                : "Local audits and 20 prompts a day on this computer. Cloud tracking needs a plan."
            }
            control={
              full ? null : (
                <Button size="xs" onClick={() => openCloudSubscription(actions.environmentId)}>
                  Start 7-day trial
                </Button>
              )
            }
          />
        )}
        <SettingsRow
          title="Tracking on this computer"
          description={
            <>
              {usage.used} of 20 free prompts a day · {usage.consumed} asked today · one limit
              shared by every workspace
              {usage.domains.length > 0 && (
                <span className="block">
                  {usage.domains.map((d) => `${d.hostname}: ${d.count}`).join(" · ")}
                </span>
              )}
            </>
          }
          control={<BudgetBar used={usage.used} />}
        />
      </SettingsSection>
      <SettingsSection
        title="Workspaces"
        headerAction={
          <Button
            size="xs"
            variant="outline"
            disabled={!actions.canManage}
            onClick={() => void actions.add()}
          >
            Add workspace
          </Button>
        }
      >
        {account.signingIn && (
          <SettingsRow
            title="Waiting for your browser…"
            control={
              <div className="flex gap-2">
                <Button size="xs" variant="outline" onClick={() => void actions.reopen()}>
                  Open the sign-in page again
                </Button>
                <Button size="xs" variant="ghost" onClick={() => void actions.cancel()}>
                  Cancel
                </Button>
              </div>
            }
          />
        )}
        {account.error && <SettingsRow title={<span role="alert">{account.error}</span>} />}
        {account.workspaces.map((w) => (
          <SettingsRow
            key={w.id}
            title={
              <span className="flex items-center gap-2">
                {w.name}
                {w.id === current?.id && <Badge variant="outline">Current</Badge>}
              </span>
            }
            description={
              <>
                {planLabel(w.plan)} · {pluralize(w.websites.length, "website")}
                {w.websites.length > 0 && `: ${w.websites.join(", ")}`}
                <span className="block">
                  Tracks{" "}
                  {usage.domains
                    .filter((d) => w.projectIds?.includes(d.projectId))
                    .reduce((n, d) => n + d.count, 0)}{" "}
                  prompts a day on this computer
                  {w.access === "full" && " · also tracked in the cloud"}
                </span>
              </>
            }
            control={
              <div className="flex items-center gap-2">
                {w.id !== current?.id && (
                  <Button size="xs" variant="outline" onClick={() => void actions.switch(w.id)}>
                    Switch
                  </Button>
                )}
                <Menu>
                  <MenuTrigger
                    aria-label={`Workspace actions for ${w.name}`}
                    render={<Button variant="ghost" size="icon-xs" />}
                  >
                    <MoreHorizontal />
                  </MenuTrigger>
                  <MenuPopup align="end">
                    <MenuItem
                      variant="destructive"
                      onClick={() => setConfirmation({ workspaceId: w.id })}
                    >
                      Remove from this computer
                    </MenuItem>
                  </MenuPopup>
                </Menu>
              </div>
            }
          />
        ))}
        {account.accountWide && (
          <SettingsRow
            title="Find another workspace"
            description={
              found.searching
                ? "Searching workspaces…"
                : query.trim() && others.length === 0
                  ? "No other matching workspaces."
                  : undefined
            }
            control={
              <Input
                nativeInput
                size="sm"
                aria-label="Find another workspace"
                placeholder="Workspace name"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
              />
            }
          />
        )}
        {others.map((w) => (
          <SettingsRow
            key={w.id}
            title={w.name}
            control={
              <Button
                size="xs"
                variant="outline"
                disabled={!actions.canManage}
                onClick={() => void actions.switch(w.id)}
              >
                Switch
              </Button>
            }
          />
        ))}
      </SettingsSection>
      <OlderWebsites />
      <Dialog open={confirmation !== null} onOpenChange={(open) => !open && setConfirmation(null)}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>
              {confirmation?.workspaceId ? "Remove from this computer?" : "Sign out?"}
            </DialogTitle>
            <DialogDescription>
              {confirmation?.workspaceId
                ? "This signs the workspace out here and hides its websites. Its chats and files stay on this computer and return when you add it again."
                : "Your chats and files stay on this computer. Tracking pauses until you sign in again."}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirmation(null)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (confirmation?.workspaceId) void actions.remove(confirmation.workspaceId);
                else void actions.signOut();
                setConfirmation(null);
              }}
            >
              {confirmation?.workspaceId ? "Remove" : "Sign out"}
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function WorkspaceAttention() {
  const actions = useAccountActions();
  const [dismissed, setDismissed] = useState<string[]>([]);
  const issues = useIssues(actions.environmentId);
  const other = actions.account?.workspaces.find(
    (w) => w.id !== actions.current?.id && w.attentionCount > 0 && !dismissed.includes(w.id),
  );
  if (!other) return null;
  return (
    <aside className="am-card">
      <p>
        {other.name} ·{" "}
        {issues.issues.find(
          (issue) => issue.status === "open" && other.projectIds?.includes(issue.projectId),
        )?.title ?? `${other.attentionCount} new Issues`}
      </p>
      <Button variant="link" onClick={() => void actions.switch(other.id)}>
        Switch to {other.name}
      </Button>
      <Button variant="ghost" onClick={() => setDismissed((rows) => [...rows, other.id])}>
        Later
      </Button>
      <Button
        variant="ghost"
        aria-label="Dismiss attention"
        onClick={() => setDismissed((rows) => [...rows, other.id])}
      >
        ×
      </Button>
    </aside>
  );
}

export function OlderWebsites({
  onCount,
  onComplete,
}: {
  onCount?(count: number): void;
  onComplete?(projectId: string): void;
}) {
  const { environmentId, current } = useAmicitedAccount();
  const read = useAtomCommand(older),
    doAdopt = useAtomCommand(adopt),
    readDomains = useAtomCommand(domains);
  const [rows, setRows] = useState<readonly import("@amicited/cloud-client/domains").Domain[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const canAdopt = useAtomValue(environmentId ? adopt.permissionAtom(environmentId) : noPermission);
  const load = useEffectEvent(read);
  const countChanged = useEffectEvent((count: number) => onCount?.(count));
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Older unassigned websites are loaded from the environment for adoption into the current workspace.
  useEffect(() => {
    if (!environmentId) return;
    let active = true;
    void load({ environmentId, input: undefined }).then((result) => {
      if (active && result._tag === "Success") {
        setRows(result.value);
        countChanged(result.value.length);
      }
    });
    return () => {
      active = false;
    };
  }, [environmentId]);
  const addWebsite = (projectId: string) => {
    if (!environmentId || busy || !canAdopt || current?.canCreateDomains === false) return;
    setBusy(true);
    setError("");
    void (async () => {
      const result = await doAdopt({ environmentId, input: { projectId } });
      if (result._tag !== "Success") {
        setError("Could not add this website. Please try again.");
        return;
      }
      const scoped = await readDomains({ environmentId, input: undefined });
      if (scoped._tag === "Success") publish(environmentId, scoped.value);
      setRows((previous) => previous.filter((row) => row.projectId !== projectId));
      onCount?.(rows.length - 1);
      onComplete?.(projectId);
    })()
      .catch(() => {
        setError("Could not finish adding this website. Please try again.");
      })
      .finally(() => {
        setBusy(false);
      });
  };
  if (!rows.length || !current) return null;
  const onboarding = Boolean(onComplete);
  return (
    <section className={onboarding ? "am-website-picker" : "am-card"}>
      {onboarding ? (
        <div className="am-website-group-header">
          <h2>
            <strong>On this computer</strong>
          </h2>
        </div>
      ) : (
        <>
          <h2>We found {rows.length} websites on this computer</h2>
          <p>You set these up before accounts existed. Add them to AmICited to keep using them.</p>
        </>
      )}
      <ul className={onboarding ? "am-website-list" : "am-prompt-list"}>
        {rows.map((row) => (
          <li
            className={onboarding ? "am-website-row" : "am-prompt-row"}
            key={`local:${row.hostname}`}
          >
            <DomainLogo
              key={row.hostname}
              hostname={row.hostname}
              className="am-brand-logo"
              fallback={
                <span className="am-brand-avatar" aria-hidden="true">
                  {row.brand[0]?.toUpperCase()}
                </span>
              }
            />
            <span className={onboarding ? "am-website-label" : undefined}>
              <strong>{row.hostname}</strong>
              <small className="block text-muted-foreground">
                {onboarding ? "Added before accounts" : row.brand}
              </small>
            </span>
            {current.canCreateDomains !== false && (
              <Button
                disabled={busy || !canAdopt}
                variant="outline"
                onClick={() => addWebsite(row.projectId)}
              >
                {onboarding ? `Add to ${current.name}` : "Add to AmICited"}
              </Button>
            )}
          </li>
        ))}
      </ul>
      {error && <p role="alert">{error}</p>}
      {busy && <p role="status">Adding website to AmICited…</p>}
    </section>
  );
}
