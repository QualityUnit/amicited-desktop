import { usePlanOffersHidden } from "~/amicited/usePlanOffersHidden";
import { VisibilityNotifications } from "./VisibilityNotifications";
import { WindowDragStrip } from "./WindowDragStrip";
import { AccountGateScreen, BrowserSignInPreview } from "./AccountGateScreen";
import { useIssues } from "./siteAuditState";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited setup classes are owned by the marketing package. */
import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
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
import { AmICitedLoader, AmICitedMark } from "@amicited/ui-marketing";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "../components/ui/dialog";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { openCloudSubscription } from "../amicitedSubscription";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";
import { publish } from "../marketingDomainStore";
import { useLocation } from "@tanstack/react-router";
const stream = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.account.subscribe",
  label: "account:subscribe",
  idleTtlMs: 0,
});
import type * as Schema from "effect/Schema";
import type { AccountStatus } from "@amicited/cloud-client/rpc";
import { planOffer } from "@amicited/cloud-client/plans";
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
const signOut = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.signOut",
  label: "account:signOut",
});
const selectWorkspace = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.account.selectWorkspace",
  label: "account:selectWorkspace",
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
export function useSelectAmicitedWorkspace(
  environmentId: import("@t3tools/contracts").EnvironmentId | null,
) {
  const select = useAtomCommand(selectWorkspace, { reportFailure: false });
  const canSelect = useAtomValue(
    environmentId ? selectWorkspace.permissionAtom(environmentId) : noPermission,
  );
  return {
    canSelect,
    selectWorkspace: async (workspaceId: string) => {
      if (!environmentId || !canSelect) return false;
      const result = await select({ environmentId, input: { workspaceId } }).catch(() => undefined);
      return result?._tag === "Success" && result.value.currentWorkspaceId === workspaceId;
    },
  };
}
function useAccountActions() {
  const state = useAmicitedAccount();
  const doAdd = useAtomCommand(add),
    doCancel = useAtomCommand(cancel),
    doReopen = useAtomCommand(reopen),
    doSignOut = useAtomCommand(signOut);
  const { environmentId } = state;
  const canManage = useAtomValue(environmentId ? add.permissionAtom(environmentId) : noPermission);
  return {
    ...state,
    canManage,
    add: () => environmentId && doAdd({ environmentId, input: undefined }),
    cancel: () => environmentId && doCancel({ environmentId, input: undefined }),
    reopen: () => environmentId && doReopen({ environmentId, input: undefined }),
    signOut: () => environmentId && doSignOut({ environmentId, input: undefined }),
  };
}
export function AmicitedAccountGate({ children }: { children: ReactNode }) {
  const actions = useAccountActions();
  const readDomains = useEffectEvent(useAtomCommand(domains));
  const [loadedAccountScope, setLoadedAccountScope] = useState<string>();
  const pathname = useLocation({ select: (location) => location.pathname });
  const { account, current, environmentId } = actions;
  const currentId = account?.currentWorkspaceId;
  const accountScope =
    environmentId && account?.state === "signed_in" && current
      ? JSON.stringify([environmentId, account.accountWide ? current.email : current.id])
      : undefined;
  const needsWorkspaceEntry = pathname === "/ad-library" && (!current || current.sessionEnded);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Drop the environment's authorized domain cache when the account scope exits.
  useEffect(() => {
    if (!environmentId || !accountScope) return;
    return () => publish(environmentId, []);
  }, [environmentId, accountScope]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Refresh authorized domains without unmounting clients when the selected workspace changes.
  useEffect(() => {
    if (!environmentId || !currentId || !accountScope || needsWorkspaceEntry) return;
    let active = true;
    void readDomains({ environmentId, input: undefined }).then((r) => {
      if (active && r._tag === "Success") {
        publish(environmentId, r.value);
        setLoadedAccountScope(accountScope);
      }
    });
    return () => {
      active = false;
    };
  }, [environmentId, currentId, accountScope, needsWorkspaceEntry]);
  if (["/pair", "/connect-agent"].includes(pathname)) return children;
  if (!environmentId && pathname !== "/ad-library") return children;
  if (!account)
    return (
      <main data-am="am-setup-loading">
        <WindowDragStrip />
        <AmICitedLoader label="Connecting to your AmICited account…" />
      </main>
    );
  if (needsWorkspaceEntry && account.state === "signed_in") {
    return (
      <AccountGateScreen
        account={{ ...account, state: current?.sessionEnded ? "session_ended" : "signed_out" }}
        current={current}
        actions={actions}
      />
    );
  }
  if (account.state === "signed_in" && accountScope !== loadedAccountScope)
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
              Websites from every workspace show together in the sidebar.
            </span>
          </footer>
        </div>
      </main>
    );
  if (account.state === "signed_in")
    return (
      <>
        <VisibilityNotifications key={accountScope} />
        {children}
      </>
    );
  return <AccountGateScreen account={account} current={current} actions={actions} />;
}

const planLabel = (plan: string) => `${plan.charAt(0).toUpperCase()}${plan.slice(1)} plan`;

export function AccountAvatar({ className }: { className?: string }) {
  const { current } = useAmicitedAccount();
  const [failed, setFailed] = useState<string | null>(null);
  if (!current) return null;
  const label = current.userName || current.email;
  return current.avatarUrl && failed !== current.avatarUrl ? (
    <img
      src={current.avatarUrl}
      alt=""
      referrerPolicy="no-referrer"
      className={cn("shrink-0 rounded-full object-cover", className)}
      onError={() => setFailed(current.avatarUrl ?? null)}
    />
  ) : (
    <span
      aria-hidden="true"
      className={cn(
        "flex shrink-0 items-center justify-center rounded-full bg-muted font-medium text-muted-foreground",
        className,
      )}
    >
      {label.trim()[0]?.toUpperCase() ?? "?"}
    </span>
  );
}

export function AccountSettings() {
  const actions = useAccountActions();
  const [confirming, setConfirming] = useState(false);
  const { account, current } = actions;
  const hidden = usePlanOffersHidden();
  if (!account || !current) return null;
  const full = current.access === "full";
  const offer = planOffer(current.plan);
  return (
    <>
      <SettingsSection title="Account">
        <SettingsRow
          title={
            <span className="flex min-w-0 items-center gap-3">
              <AccountAvatar className="size-9 text-sm" />
              <span className="flex min-w-0 flex-col">
                <span className="truncate">{current.userName || current.email}</span>
                {current.userName && (
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {current.email}
                  </span>
                )}
              </span>
            </span>
          }
          control={
            <Button size="xs" variant="outline" onClick={() => setConfirming(true)}>
              Sign out
            </Button>
          }
        />
        <SettingsRow
          title={planLabel(current.plan)}
          description={
            full
              ? "Cloud tracking, plus 20 prompts a day on this computer."
              : "20 prompts a day on this computer. Cloud tracking needs a plan."
          }
          control={
            offer && !full && !hidden ? (
              <Button size="xs" onClick={() => openCloudSubscription(actions.environmentId)}>
                {offer.label}
              </Button>
            ) : null
          }
        />
        <SettingsRow
          title="Workspaces"
          description={account.workspaces.map((w) => `${w.name} · ${w.plan}`).join(", ")}
          control={
            <Button
              size="xs"
              variant="outline"
              disabled={!actions.canManage || account.signingIn}
              onClick={() => void actions.add()}
            >
              Add workspace
            </Button>
          }
        />
        {account.error && <SettingsRow title={<span role="alert">{account.error}</span>} />}
      </SettingsSection>
      <Dialog open={confirming} onOpenChange={setConfirming}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>Sign out?</DialogTitle>
            <DialogDescription>
              Your chats and files stay on this computer. Tracking pauses until you sign in again.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                void actions.signOut();
                setConfirming(false);
              }}
            >
              Sign out
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    </>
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
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Older unassigned websites are loaded from the environment for adoption into the default workspace.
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
