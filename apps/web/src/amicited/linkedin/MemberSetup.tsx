import type { LinkedInLocalAccount } from "@amicited/cloud-client/linkedin";
import { LinkedInName } from "@amicited/cloud-client/linkedinDirectory";
import * as Schema from "effect/Schema";
import { ArrowUpRight } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { Input } from "~/components/ui/input";
import { MemberAvatar } from "./MemberAvatar";
import { thumbnail } from "./thumbnail";
import type { Board } from "./usePublishing";

const isName = Schema.is(LinkedInName);

export function MemberSetup({
  row,
  board,
  close,
}: {
  row: LinkedInLocalAccount;
  board: Board;
  close: () => void;
}) {
  const { run } = board;
  const [label, setLabel] = useState(row.display_name ?? row.local_label ?? "");
  const [photo, setPhoto] = useState<string | null>();
  const [pictureError, setPictureError] = useState<string>();
  const [confirmed, confirm] = useState(false);
  const [api, setApi] = useState(row.connection_kind === "member_api");
  const [authorization, authorize] = useState<string>();
  const [opened, setOpened] = useState(false);
  const [opening, setOpening] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const target = { account_id: row.account_id, expected_revision: row.revision };
  const busy = board.busy || opening;
  const name = label.trim();
  const valid = isName(name);
  const avatar = photo === undefined ? row.avatar_base64 : photo;
  const openProfile = async () => {
    if (api) {
      const grant = (await run({ action: "authorize", ...target }))?.authorization;
      if (!grant) return;
      setLabel(grant.display_name);
      authorize(grant.authorization_id);
      setPictureError(undefined);
      setPhoto(grant.photo ? await thumbnail(grant.photo).catch(() => undefined) : undefined);
      return;
    }
    const prepared =
      row.profile_id && row.local_label === name
        ? row
        : (await run({ action: "prepare", ...target, label: name }))?.accounts.find(
            (a) => a.account_id === row.account_id,
          );
    if (prepared)
      setOpened(
        await board.open({
          ...prepared,
          ...(photo !== undefined ? { avatar_base64: photo } : {}),
        }),
      );
  };
  const start = () => {
    setOpening(true);
    confirm(false);
    return openProfile().finally(() => setOpening(false));
  };
  const selectPhoto = async (file: File) => {
    setOpening(true);
    confirm(false);
    setPictureError(undefined);
    try {
      setPhoto(await thumbnail(file));
    } catch {
      setPictureError("Choose a PNG or JPEG up to 8 MB and 40 megapixels.");
    }
    setOpening(false);
  };
  const canConfirm = api ? Boolean(authorization) : opened;
  const submit = async () => {
    if (!confirmed || !canConfirm || !valid) return;
    if (
      await run({
        action: "connect",
        ...target,
        label: name,
        connection_kind: api ? "member_api" : "assisted",
        ...(authorization ? { authorization_id: authorization } : {}),
        ...(photo !== undefined ? { avatar_base64: photo } : {}),
      })
    )
      close();
    else if (api) {
      authorize(undefined);
      confirm(false);
    }
  };
  return (
    <div className="flex flex-col gap-3 rounded-lg border bg-muted/20 p-4">
      {board.snapshot.api_available && !row.profile_id && !authorization && (
        <label className="flex items-center gap-2">
          <Checkbox
            checked={api}
            disabled={busy}
            onCheckedChange={(v) => {
              setApi(v);
              confirm(false);
              setPhoto(undefined);
              setPictureError(undefined);
            }}
          />
          Use an authorized LinkedIn app for public feed posts
        </label>
      )}
      {(!api || authorization) && (
        <>
          <div className="flex flex-wrap items-center gap-3">
            <MemberAvatar name={valid ? name : null} photo={avatar} size="large" />
            <label className="flex max-w-md min-w-44 flex-1 flex-col gap-1.5 font-medium">
              LinkedIn name
              <Input
                value={label}
                maxLength={80}
                placeholder="Name as shown on LinkedIn"
                disabled={busy || opened || row.state !== "pending" || api}
                onChange={(event) => {
                  setLabel(event.target.value);
                  confirm(false);
                }}
              />
            </label>
            <input
              ref={input}
              type="file"
              hidden
              accept="image/png,image/jpeg"
              aria-label="LinkedIn profile photo"
              disabled={busy}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (file) void selectPhoto(file);
              }}
            />
            <div className="flex flex-wrap gap-1">
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={() => input.current?.click()}
              >
                {avatar ? "Change photo" : "Add photo"}
              </Button>
              {avatar && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setPhoto(null);
                    confirm(false);
                    setPictureError(undefined);
                  }}
                >
                  Use initials
                </Button>
              )}
            </div>
          </div>
          {pictureError && <p role="alert">{pictureError}</p>}
          {name && !valid && <p role="alert">Use the name shown on the LinkedIn profile.</p>}
        </>
      )}
      {!api && (
        <p className="text-muted-foreground">
          {window.desktopBridge?.linkedInProfile
            ? "Each member signs in inside a separate window on this computer."
            : "This browser uses its active LinkedIn session. Switch to the correct member before every handoff. The desktop app keeps member sessions separate."}
        </p>
      )}
      {api && !authorization && (
        <p>
          Authorize LinkedIn in your browser, then check the name and photo before connecting this
          member.
        </p>
      )}
      <p className="text-sm text-muted-foreground">
        Cloud shows the confirmed LinkedIn name and a small profile photo. Without a photo, it shows
        initials. Sign-in details stay on this computer.
      </p>
      {(!api || !authorization) && (
        <div>
          <Button
            variant="outline"
            disabled={busy || (!api && !valid)}
            onClick={() => void start()}
          >
            {api ? "Authorize LinkedIn" : opened ? "Return to LinkedIn" : "Open member sign-in"}{" "}
            <ArrowUpRight />
          </Button>
        </div>
      )}
      <label className="flex items-start gap-2">
        <Checkbox disabled={busy || !canConfirm} checked={confirmed} onCheckedChange={confirm} />
        {api
          ? "I verified the member’s LinkedIn profile and have permission to publish approved public feed posts."
          : "I verified the signed-in member’s name and have permission to prepare posts for this account."}
      </label>
      <div className="flex flex-wrap gap-2">
        <Button
          disabled={busy || !confirmed || !canConfirm || !valid}
          onClick={() => void submit()}
        >
          Confirm member
        </Button>
        <Button variant="ghost" disabled={busy} onClick={close}>
          Cancel
        </Button>
      </div>
    </div>
  );
}
