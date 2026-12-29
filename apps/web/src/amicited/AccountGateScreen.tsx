import { ArrowRight } from "lucide-react";
import type { AccountStatus } from "@amicited/cloud-client/rpc";
import type * as Schema from "effect/Schema";
import { Button } from "../components/ui/button";
import { Spinner } from "../components/ui/spinner";
import { SetupLayout } from "./SetupLayout";
type Account = Schema.Schema.Type<typeof AccountStatus>;
export function AccountGateScreen({
  account,
  current,
  actions,
}: {
  account: Account;
  current: Account["workspaces"][number] | undefined;
  actions: { canManage: boolean; add(): unknown; cancel(): unknown; reopen(): unknown };
}) {
  const waiting = account.signingIn;
  const ended = account.state === "session_ended";
  return (
    <SetupLayout
      step="account"
      cloud={account.accountWide !== false}
      needsProfile
      pose={waiting ? "coffee" : ended ? "think" : "wave"}
      title={
        waiting
          ? account.state === "signed_in" && !account.accountWide
            ? "Add another workspace"
            : "Finish signing in"
          : ended
            ? "Sign in again"
            : "Welcome to AmICited"
      }
      summary={
        waiting
          ? undefined
          : ended
            ? "Daily checks are paused. Your local data is safe."
            : "Track AI mentions and fix your website with your own agents."
      }
    >
      {waiting ? (
        <>
          <p role="status" className="flex items-center gap-2">
            <Spinner />
            {account.accountWide === false
              ? "Choose a workspace in your FlowHunt tab."
              : "Approve access in your FlowHunt tab."}
          </p>
          <Button size="xl" onClick={() => void actions.reopen()}>
            Reopen sign-in
          </Button>
          <Button variant="ghost" onClick={() => void actions.cancel()}>
            Cancel
          </Button>
        </>
      ) : (
        <>
          {ended && current?.email && <p>{current.email}</p>}
          <Button size="xl" disabled={!actions.canManage} onClick={() => void actions.add()}>
            Continue with AmICited <ArrowRight aria-hidden="true" />
          </Button>
          {ended ? (
            <Button variant="ghost" onClick={() => void actions.add()}>
              Use a different account
            </Button>
          ) : (
            <small className="text-center text-muted-foreground">
              20 free prompts a day on this computer · No card needed
            </small>
          )}
        </>
      )}
      {account.error && <p role="alert">{account.error}</p>}
    </SetupLayout>
  );
}
