import { SignalMark } from "@amicited/ui-marketing";
import type { LinkedInDisplay } from "@amicited/cloud-client/linkedinDirectory";
import { MemberAvatar } from "./linkedin/MemberAvatar";
import { Check, ChevronDown, ChevronRight, Lock } from "lucide-react";
import { Fragment, useRef, useState } from "react";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { ButtonGroup, ButtonGroupSeparator } from "../components/ui/group";
import {
  Menu,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuShortcut,
  MenuTrigger,
} from "../components/ui/menu";

export type ToolApprovalChoice = "accept" | "acceptForSession" | "acceptAlways" | "decline";

export type ToolApprovalPresentation = {
  linkedin?: LinkedInDisplay;
  app: string;
  title: string;
  subtitle: string;
  arguments: Readonly<Record<string, unknown>>;
  summaryArguments?: Readonly<Record<string, unknown>>;
  consequenceDetail?: string;
  amicited?: boolean;
  oneTimeAction?: "Delete" | "Activate domain" | "Confirm";
};

export function humanizeToolName(name: string) {
  const words = name
    .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function summarizeInput(label: string, value: unknown, deleting: boolean) {
  if (typeof value === "string") return value.trim() || undefined;
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "Yes" : "No";
  if (!Array.isArray(value)) return undefined;
  const count = value.length;
  const prompt = /prompt|^add$|^remove$|^delete$/i.test(label);
  return prompt
    ? `${count} ${count === 1 ? "prompt" : "prompts"}${deleting ? " and their results" : ""}`
    : `${count} ${count === 1 ? "item" : "items"}`;
}

function AppTile({
  app,
  amicited,
  compact = false,
}: {
  app: string;
  amicited?: boolean | undefined;
  compact?: boolean;
}) {
  return (
    <span
      aria-hidden
      className={`grid shrink-0 place-items-center font-semibold ${compact ? "size-[22px] rounded-md text-xs" : "size-7 rounded-lg text-sm"} ${amicited ? "bg-white text-primary ring-1 ring-black/10 [--card:white] [--border:transparent]" : "bg-primary text-primary-foreground"}`}
    >
      {amicited ? (
        <SignalMark size={compact ? 14 : 18} state="attention" face={false} surface="card" />
      ) : (
        app.charAt(0).toUpperCase()
      )}
    </span>
  );
}

export function ToolApprovalCard({
  presentation,
  supportsSession,
  keyboardAccept = true,
  disabled,
  always,
  onChoice,
}: {
  presentation: ToolApprovalPresentation;
  supportsSession?: boolean;
  keyboardAccept?: boolean | undefined;
  disabled?: boolean;
  always?: { label: string; subtitle: string; locked?: boolean; disabled?: boolean } | undefined;
  onChoice: (choice: ToolApprovalChoice) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const submitting = useRef(false);
  const [failed, setFailed] = useState(false);
  const { app, title, subtitle, arguments: args, amicited, oneTimeAction } = presentation;
  const blocked = disabled || busy;
  const choose = async (choice: ToolApprovalChoice) => {
    if (blocked || submitting.current) return;
    submitting.current = true;
    setBusy(true);
    setFailed(false);
    try {
      await onChoice(choice);
    } catch {
      setFailed(true);
    }
    submitting.current = false;
    setBusy(false);
  };
  const rows = Object.entries(presentation.summaryArguments ?? args)
    .flatMap(([key, value]) => {
      const label = humanizeToolName(key);
      const text = summarizeInput(label, value, oneTimeAction === "Delete");
      return text === undefined ? [] : [{ key, label, text }];
    })
    .slice(0, 3);

  return (
    <section
      aria-label={`Approval for ${title}`}
      className="my-2 w-full max-w-[560px] rounded-xl border border-border bg-card focus-visible:outline-2 focus-visible:outline-ring"
      tabIndex={0}
      onKeyDown={(event) => {
        if (
          event.key === "Enter" &&
          event.target === event.currentTarget &&
          !oneTimeAction &&
          keyboardAccept
        ) {
          event.preventDefault();
          void choose("accept");
        }
      }}
    >
      <header className="flex items-start gap-2.75 px-3.5 pt-3.25 pb-3">
        {presentation.linkedin ? (
          <MemberAvatar
            name={presentation.linkedin.display_name}
            photo={presentation.linkedin.avatar_base64}
          />
        ) : (
          <AppTile app={app} amicited={amicited} />
        )}
        <div className="min-w-0 wrap-anywhere">
          <h3 className="text-sm leading-4.5 font-medium">{title}</h3>
          <div className="mt-px text-body leading-4.25 text-muted-foreground">
            <span className="font-medium text-foreground/75">{app}</span> · {subtitle}
          </div>
        </div>
      </header>
      {rows.length > 0 && (
        <dl className="ms-[53px] me-3.5 grid grid-cols-[76px_minmax(0,1fr)] gap-y-1.25 border-t border-border pt-2.25 pb-2.5 text-body leading-4.75">
          {rows.map(({ key, label, text }) => (
            <Fragment key={key}>
              <dt className="truncate pr-2 text-muted-foreground">{label}</dt>
              <dd className="truncate">{text}</dd>
            </Fragment>
          ))}
        </dl>
      )}
      {(presentation.consequenceDetail || Object.keys(args).length > 0) && (
        <div className="ms-[49px] me-3.5 text-body">
          <Collapsible>
            <CollapsibleTrigger className="group flex h-6 items-center gap-1 text-muted-foreground">
              <ChevronRight aria-hidden className="size-[13px] group-data-open:rotate-90" />
              Details
            </CollapsibleTrigger>
            <CollapsiblePanel animate={false}>
              {presentation.consequenceDetail && (
                <p className="mb-1 text-xs text-muted-foreground">
                  {presentation.consequenceDetail}
                </p>
              )}
              <pre className="max-h-40 overflow-auto rounded-md bg-muted p-2 text-xs break-all whitespace-pre-wrap select-text">
                {JSON.stringify(args, null, 2)}
              </pre>
            </CollapsiblePanel>
          </Collapsible>
        </div>
      )}
      <div className="flex flex-wrap items-center justify-end gap-2 px-3 pt-2.5 pb-3">
        {oneTimeAction && (
          <span className="ms-[41px] me-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <Lock aria-hidden className="size-3" />
            {oneTimeAction === "Delete" ? "Deletes always ask" : "Always requires confirmation"}
          </span>
        )}
        <Button
          size="sm"
          variant="outline"
          disabled={blocked}
          onClick={() => void choose("decline")}
        >
          Don’t allow
        </Button>
        {oneTimeAction ? (
          <Button
            size="sm"
            variant={oneTimeAction === "Delete" ? "destructive-outline" : "default"}
            disabled={blocked}
            onClick={() => void choose("accept")}
          >
            {oneTimeAction}
          </Button>
        ) : (
          <ButtonGroup aria-label="Allow options">
            <Button size="sm" disabled={blocked} onClick={() => void choose("accept")}>
              Allow
            </Button>
            <ButtonGroupSeparator />
            <Menu modal={false}>
              <MenuTrigger
                render={<Button size="icon-sm" />}
                aria-label="More approval options"
                disabled={blocked}
              >
                <ChevronDown className="size-3.5" />
              </MenuTrigger>
              <MenuPopup align="end" width="content" sideOffset={4}>
                <div className="w-[242px] max-w-[calc(100vw-3rem)]">
                  <MenuItem onClick={() => void choose("accept")}>
                    Allow once {keyboardAccept && <MenuShortcut>↵</MenuShortcut>}
                  </MenuItem>
                  {supportsSession && (
                    <MenuItem onClick={() => void choose("acceptForSession")}>
                      Allow in this chat
                    </MenuItem>
                  )}
                  {always && (
                    <>
                      <MenuSeparator />
                      <MenuItem
                        disabled={always.locked || always.disabled}
                        onClick={() => void choose("acceptAlways")}
                      >
                        {always.locked && <Lock aria-hidden className="size-3.5 self-start" />}
                        <span className="py-0.5">
                          {always.label}
                          <small className="block text-xs leading-4 text-muted-foreground">
                            {always.locked ? "Managed by your administrator" : always.subtitle}
                          </small>
                        </span>
                      </MenuItem>
                    </>
                  )}
                </div>
              </MenuPopup>
            </Menu>
          </ButtonGroup>
        )}
        {failed && (
          <p role="alert" className="basis-full text-end text-xs text-destructive-foreground">
            Could not answer this approval. Try again.
          </p>
        )}
      </div>
    </section>
  );
}

export type AllowedToolApproval = {
  presentation: ToolApprovalPresentation;
  always?: { family: string; undo: () => Promise<void> } | undefined;
};

export function AllowedToolApprovalRow({ result }: { result: AllowedToolApproval }) {
  const [undo, setUndo] = useState<"ready" | "busy" | "done" | "failed">("ready");
  const { app, title, amicited } = result.presentation;
  const always = undo === "done" ? undefined : result.always;
  return (
    <aside className="my-2 flex min-h-11 w-full max-w-[560px] flex-wrap items-center gap-2.5 rounded-xl border border-border bg-card py-1 pe-2 ps-3 text-sm">
      {result.presentation.linkedin ? (
        <MemberAvatar
          size="compact"
          name={result.presentation.linkedin.display_name}
          photo={result.presentation.linkedin.avatar_base64}
        />
      ) : (
        <AppTile app={app} amicited={amicited} compact />
      )}
      <span className="min-w-0 flex-1 truncate font-medium">{title}</span>
      <div className="ms-auto flex items-center gap-1.5 text-body text-muted-foreground">
        <span className="flex items-center gap-1 text-success-foreground">
          <Check aria-hidden className="size-[13px]" />
          Allowed
        </span>
        {always && (
          <>
            <span aria-hidden>·</span>
            <span>{always.family} won’t ask again</span>
            <Button
              size="xs"
              variant="ghost-muted"
              disabled={undo === "busy"}
              onClick={async () => {
                setUndo("busy");
                try {
                  await always.undo();
                  setUndo("done");
                } catch {
                  setUndo("failed");
                }
              }}
            >
              Undo
            </Button>
          </>
        )}
      </div>
      {undo === "failed" && (
        <p role="alert" className="basis-full text-end text-xs text-destructive-foreground">
          Could not restore the previous approval setting.
        </p>
      )}
    </aside>
  );
}
