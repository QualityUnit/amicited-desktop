/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns these setup classes. */
import type { ReactNode } from "react";
import type { AccountStatus } from "@amicited/cloud-client/rpc";
import type * as Schema from "effect/Schema";
import { AmICitedMark } from "@amicited/ui-marketing";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsibleTrigger, CollapsiblePanel } from "../components/ui/collapsible";
import { Spinner } from "../components/ui/spinner";
import { WindowDragStrip } from "./WindowDragStrip";
type Account = Schema.Schema.Type<typeof AccountStatus>;
export function AccountGateScreen({
  account,
  current,
  actions,
  workspaceSwitcher,
}: {
  account: Account;
  current: Account["workspaces"][number] | undefined;
  actions: { canManage: boolean; add(): unknown; cancel(): unknown; reopen(): unknown };
  workspaceSwitcher: ReactNode;
}) {
  const waiting = account.signingIn;
  const ended = account.state === "session_ended";
  return (
    <main data-am="am-setup" data-onboarding-surface="" aria-label="AmICited account">
      <WindowDragStrip />
      <div data-am="am-setup-column">
        <div data-am="am-setup-brand">
          <AmICitedMark />
        </div>
        {ended ? (
          workspaceSwitcher
        ) : (
          <nav data-am="am-setup-progress" aria-label="Setup progress">
            <span aria-current="step">Account</span>
            <span>Website</span>
            <span>Assistant</span>
            <span>AI apps</span>
            <span>Prompts</span>
          </nav>
        )}
        <header>
          <h1>
            {waiting
              ? "Finish signing in in your browser"
              : ended
                ? "Sign in again"
                : "Welcome to AmICited"}
          </h1>
          <p className="am-muted">
            {waiting
              ? "This screen updates when you finish signing in."
              : ended
                ? "Your AmICited session ended. Sign in again to resume."
                : "Audit your website and track how AI answers mention it."}
          </p>
        </header>
        <section data-am="am-setup-cloud">
          {waiting ? (
            <>
              <h2 className="flex items-center gap-2">
                <Spinner /> Waiting for your browser…
              </h2>
              <p>The page stays valid for 10 minutes</p>
              <Button variant="outline" onClick={() => void actions.cancel()}>
                Cancel
              </Button>
              <Button variant="link" onClick={() => void actions.reopen()}>
                Open the sign-in page again
              </Button>
            </>
          ) : (
            <>
              {ended ? (
                <>
                  <p>
                    {account.accountWide !== false &&
                      "AmICited now signs in once for all your workspaces. "}
                    Your local websites, chats, results and AI sign-ins are still here.
                  </p>
                  <p>
                    Daily checks are paused until you sign in. Last signed in as {current?.email}.
                  </p>
                </>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3">
                <Button disabled={!actions.canManage} onClick={() => void actions.add()}>
                  Continue with AmICited
                </Button>
                {!ended && <span className="am-muted">Free account · No card needed</span>}
              </div>
            </>
          )}
          {ended && !waiting && (
            <>
              <Button variant="ghost" onClick={() => void actions.add()}>
                Use a different account
              </Button>
              <Collapsible>
                <CollapsibleTrigger>› Why did this happen?</CollapsibleTrigger>
                <CollapsiblePanel>
                  Sign in again to reconnect{" "}
                  {account.accountWide === false ? "this workspace" : "your workspaces"}. Your local
                  data and AI sign-ins are safe.
                </CollapsiblePanel>
              </Collapsible>
            </>
          )}
          {!ended && !waiting && (
            <div className="am-disclosures">
              <Collapsible>
                <CollapsibleTrigger>› What is free and what needs a plan</CollapsibleTrigger>
                <CollapsiblePanel>
                  Up to 20 prompts a day on this computer, shared across workspaces, plus one-time
                  website audits. Cloud tracking and reports depend on your AmICited plan. AI apps
                  and assistants have their own sign-in and usage limits.
                </CollapsiblePanel>
              </Collapsible>
              <Collapsible>
                <CollapsibleTrigger>› How this works</CollapsibleTrigger>
                <CollapsiblePanel>
                  Your AI sign-ins stay on this computer. Checks run in AmICited's built-in browser
                  while this computer is on. AmICited never sees your passwords.
                </CollapsiblePanel>
              </Collapsible>
            </div>
          )}
          {account.error && <p role="alert">{account.error}</p>}
        </section>
        {waiting && (
          <BrowserSignInPreview
            email={current?.email}
            accountWide={account.accountWide}
            workspaces={account.workspaces.map((w) => w.name)}
          />
        )}
      </div>
    </main>
  );
}

export function BrowserSignInPreview({
  email,
  accountWide = true,
  workspaces,
}: {
  email?: string | undefined;
  accountWide?: boolean | undefined;
  workspaces: readonly string[];
}) {
  return (
    <section className="am-browser-example">
      <p className="am-muted">What you see in the browser</p>
      <div aria-hidden="true">
        <header>♙ app.flowhunt.io/amicited/connect</header>
        <div>
          <h3>Connect AmICited Desktop</h3>
          <p className="am-muted">
            {email ? `Signed in as ${email}. ` : "Sign in to your AmICited account. "}
            {accountWide
              ? "Allow AmICited Desktop to connect to all your workspaces."
              : "Choose the workspace this computer should use."}
          </p>
          {!accountWide && (
            <div className="am-browser-workspaces">
              {workspaces.map((name) => (
                <span key={name}>{name}</span>
              ))}
              <span>{workspaces.length ? "Choose another workspace" : "Your workspace"}</span>
            </div>
          )}
          <footer>
            <span>Cancel</span>
            <span>Allow and return to the app</span>
          </footer>
        </div>
      </div>
    </section>
  );
}
