import type { LinkedInLocalAccount } from "@amicited/cloud-client/linkedin";
import { ArrowUpRight, CircleCheck, Ellipsis } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { MemberSetup } from "./MemberSetup";
import { MemberAvatar } from "./MemberAvatar";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "~/components/ui/menu";
import { accountLabel, type Board } from "./usePublishing";

const statusNames: Record<LinkedInLocalAccount["status"], string> = {
  ready: "Connected",
  unbound: "Finish setup",
  paused: "Paused in Cloud",
  plan_locked: "Plan limit",
  offline: "Offline",
  signed_out: "Signed out",
  keyring_locked: "Keychain locked",
  other_device: "On another device",
  needs_consent: "Reconnect",
};

export function MemberAccount({
  row,
  board,
  compose,
}: {
  row: LinkedInLocalAccount;
  board: Board;
  compose: () => void;
}) {
  const { run, busy, open } = board;
  const [dialog, setDialog] = useState<"connect" | "forget" | null>(null);
  const title = accountLabel(row);
  const target = { account_id: row.account_id, expected_revision: row.revision };
  const canConnect = row.status === "unbound" || row.status === "needs_consent";
  const ready = row.status === "ready";
  const close = () => setDialog(null);
  return (
    <section aria-label={title} className="flex flex-col gap-3 py-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-3">
          <MemberAvatar name={row.display_name ?? row.local_label} photo={row.avatar_base64} />
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 font-medium wrap-anywhere">
              {title}
              {ready && (
                <CircleCheck className="size-3.5 text-ai-good-ink" aria-label="Connected" />
              )}
            </div>
            <div className="text-xs text-muted-foreground">
              {statusNames[row.status]}
              {row.state === "pending" &&
                row.expires_at &&
                ` · Expires ${new Date(row.expires_at).toLocaleTimeString()}`}
              {row.automatic.length > 0 && " · API delivery"}
            </div>
          </div>
        </div>
        {!dialog && (
          <div className="flex flex-wrap items-center gap-1">
            {ready && row.assisted && (
              <Button size="sm" variant="ghost" disabled={busy} onClick={() => void open(row)}>
                Open LinkedIn <ArrowUpRight />
              </Button>
            )}
            {canConnect && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => setDialog("connect")}
              >
                {row.status === "needs_consent" ? "Reconnect" : "Connect"}
              </Button>
            )}
            {!ready && row.status !== "other_device" && (
              <Button
                size="sm"
                variant="ghost-destructive"
                disabled={busy}
                onClick={() => setDialog("forget")}
              >
                Remove
              </Button>
            )}
            {ready && (row.assisted || row.automatic.length > 0) && (
              <Button size="sm" disabled={busy} onClick={compose}>
                New post
              </Button>
            )}
            {ready && (
              <Menu>
                <MenuTrigger
                  render={
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={`Actions for ${title}`}
                      disabled={busy}
                    />
                  }
                >
                  <Ellipsis />
                </MenuTrigger>
                <MenuPopup align="end">
                  <MenuItem disabled={busy} onClick={() => setDialog("connect")}>
                    Reconnect
                  </MenuItem>
                  <MenuItem
                    variant="destructive"
                    disabled={busy}
                    onClick={() => setDialog("forget")}
                  >
                    Remove account
                  </MenuItem>
                </MenuPopup>
              </Menu>
            )}
          </div>
        )}
      </div>
      {row.requested && (
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            Your agent requested that you {row.requested === "forget" ? "remove" : row.requested}{" "}
            this account.
          </span>
          <Button
            variant="ghost"
            size="sm"
            disabled={busy}
            onClick={() => void run({ action: "dismiss" })}
          >
            Dismiss
          </Button>
        </div>
      )}
      {dialog === "forget" && (
        <div className="flex flex-col gap-3 rounded-lg border p-4">
          <p>
            Remove {title} from Cloud and clear its local sign-in? Pending jobs will stop. Check
            LinkedIn separately for anything already scheduled there.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="destructive"
              disabled={busy}
              onClick={() => void run({ action: "forget", ...target })}
            >
              Remove account
            </Button>
            <Button variant="outline" disabled={busy} onClick={close}>
              Keep account
            </Button>
          </div>
        </div>
      )}
      {dialog === "connect" && <MemberSetup row={row} board={board} close={close} />}
    </section>
  );
}
