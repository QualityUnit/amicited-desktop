import { DomainName } from "~/amicited/DomainLogo";
import { useEffect, useEffectEvent, useId, useRef, useState } from "react";
import { ChevronDownIcon, FileUpIcon, SparklesIcon, TextIcon } from "lucide-react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import {
  availableEngines,
  type TrackingConfig,
  type TrackingUsage,
} from "@amicited/cloud-client/tracking";
import type { Domain } from "@amicited/cloud-client/domains";
import type { EnvironmentId } from "@t3tools/contracts";
import { cn, newMessageId } from "../lib/utils";
import { Button } from "../components/ui/button";
import { Checkbox } from "../components/ui/checkbox";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Skeleton } from "../components/ui/skeleton";
import { Spinner } from "../components/ui/spinner";
import { Textarea } from "../components/ui/textarea";
import { aiAppIcons } from "./aiAppIcons";
import { useConnections } from "./amicitedConnections";
import { countryName, useTracking } from "./amicitedTracking";
import {
  AmicitedPlanLink,
  CountryMenu,
  useWorkspacePlan,
  type WorkspacePlan,
} from "./amicitedPlan";
import { newPrompts, parseCsvPrompts, parsePastedPrompts } from "./promptInput";
import { engineLabel, uploadNote } from "./trackingPresentation";

export type SaveOutcome =
  | { status: "saved" }
  | { status: "limit_reached"; usage: TrackingUsage }
  | { status: "failed"; message: string };

const causeMessage = (cause: Cause.Cause<unknown>, fallback: string) => {
  const error = Option.getOrNull(Cause.findErrorOption(cause));
  return error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : fallback;
};

/** The website's tracking config and its one save path; every prompt is checked in every available app. */
export function useWebsiteTracking(environmentId: EnvironmentId, domain: Domain) {
  const tracking = useTracking(environmentId);
  const connections = useConnections(environmentId);
  const saved = tracking.snapshot.configs.find((c) => c.projectId === domain.projectId);
  // Before connections load, the placeholder would drop every app that needs a sign-in.
  const engines =
    connections.loaded || !saved
      ? availableEngines(connections.snapshot.connections)
      : saved.engines;
  const config: TrackingConfig = {
    ...(saved ?? {
      projectId: domain.projectId,
      country: tracking.snapshot.country,
      time: "09:00",
      prompts: [],
    }),
    engines,
  };
  const save = async (next: TrackingConfig): Promise<SaveOutcome> => {
    const result = await tracking.save({ environmentId, input: { config: { ...next, engines } } });
    if (result._tag === "Failure")
      return { status: "failed", message: causeMessage(result.cause, "Could not save prompts.") };
    return result.value.status === "limit_reached"
      ? { status: "limit_reached", usage: result.value.usage }
      : { status: "saved" };
  };
  return { tracking, saved, config, save };
}

/** The free prompts left on this computer, shared by every workspace and website. */
export function LimitNotice({
  fit,
  workspaceId,
  environmentId,
}: {
  fit: number;
  workspaceId: string | undefined;
  environmentId: EnvironmentId;
}) {
  const plan = useWorkspacePlan(workspaceId, environmentId);
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 text-sm">
      <span>{fit > 0 ? `Only ${fit} more fit in 20 a day` : "No free prompts left today"}</span>
      <AmicitedPlanLink plan={plan} asButton />
    </div>
  );
}

/** App logos, country and check time; every prompt is checked the same way. */
function TrackingLine({
  config,
  plan,
  left,
}: {
  config: TrackingConfig;
  plan: WorkspacePlan;
  left: number;
}) {
  const name = countryName(config.country);
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted/60 px-3 py-2 text-sm text-muted-foreground">
      <span className="flex items-center gap-1.5">
        {config.engines.map((engine) => {
          const Icon = aiAppIcons[engine];
          return (
            <Icon key={engine} role="img" aria-label={engineLabel(engine)} className="size-4" />
          );
        })}
      </span>
      <span aria-hidden>·</span>
      <CountryMenu
        country={config.country}
        name={name}
        plan={plan}
        left={left}
        trigger={<Button variant="ghost-muted" size="xs" aria-label={`Asked from ${name}`} />}
      >
        {name}
        <ChevronDownIcon aria-hidden />
      </CountryMenu>
      <span aria-hidden>·</span>
      <span>Checked daily at {config.time}</span>
    </div>
  );
}

type Mode = "paste" | "csv" | "generate";
const modes = [
  { id: "paste", label: "Paste prompts", hint: "One prompt per line", Icon: TextIcon },
  { id: "csv", label: "Upload CSV", hint: "Import a spreadsheet", Icon: FileUpIcon },
  { id: "generate", label: "Generate from URL", hint: "AI suggests prompts", Icon: SparklesIcon },
] as const;

type Generation = { status: "idle" | "loading" | "done" } | { status: "failed"; message: string };

const hostOf = (url: string) => {
  try {
    return new URL(/^[a-z]+:\/\//i.test(url) ? url : `https://${url}`).hostname;
  } catch {
    return url;
  }
};

function PickList({
  items,
  picked,
  onToggle,
}: {
  items: readonly string[];
  picked: ReadonlySet<string>;
  onToggle(text: string, on: boolean): void;
}) {
  return items.map((text) => (
    <label
      key={text}
      className="flex items-center gap-2.5 border-b px-3 py-2 text-sm last:border-0"
    >
      <Checkbox checked={picked.has(text)} onCheckedChange={(on) => onToggle(text, on)} />
      <span>{text}</span>
    </label>
  ));
}

export function AddPromptsDialog({
  environmentId,
  domain,
  onClose,
  onStarted,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  onClose(): void;
  onStarted?: (() => void) | undefined;
}) {
  const { tracking, config, save } = useWebsiteTracking(environmentId, domain);
  const plan = useWorkspacePlan(domain.workspaceId, environmentId);
  const tracked = config.prompts.map((p) => p.text);
  const firstPrompts = config.prompts.length === 0;
  const mayUseCredits = !plan.name || plan.tier === "paid";
  const [mode, setMode] = useState<Mode>(firstPrompts ? "generate" : "paste");
  const [pasted, setPasted] = useState("");
  const [csv, setCsv] = useState<{ name: string; prompts: string[] } | null>(null);
  const [url, setUrl] = useState(`https://${domain.hostname}`);
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [generation, setGeneration] = useState<Generation>({ status: "idle" });
  const [picked, setPicked] = useState<ReadonlySet<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<SaveOutcome | null>(null);
  const textareaId = useId();
  const fileInput = useRef<HTMLInputElement>(null);
  // A suggestion or save that settles after the dialog closed must not touch it.
  const open = useRef(false);
  const autoStarted = useRef(false);

  const { used, limit } = tracking.snapshot.usage;
  const fit = Math.max(0, limit - used);
  const selected = newPrompts(
    mode === "paste"
      ? parsePastedPrompts(pasted, tracked)
      : (mode === "csv" ? (csv?.prompts ?? []) : suggestions).filter((t) => picked.has(t)),
    tracked,
  );
  const tooMany = selected.length > fit;

  const pickFitting = (current: ReadonlySet<string>, fresh: readonly string[]) => {
    const next = new Set(current);
    for (const text of fresh) if (next.size < fit) next.add(text);
    return next;
  };

  const generate = async () => {
    setGeneration({ status: "loading" });
    const target = url.trim();
    const result = await tracking.suggest({
      environmentId,
      input: {
        projectId: domain.projectId,
        ...(target ? { url: target } : {}),
        avoid: [...tracked, ...suggestions],
      },
    });
    if (!open.current) return;
    if (result._tag === "Failure") {
      setGeneration({
        status: "failed",
        message: causeMessage(result.cause, `Could not suggest prompts for ${hostOf(target)}.`),
      });
      return;
    }
    const fresh = newPrompts(result.value, [...tracked, ...suggestions]);
    setSuggestions((current) => [...current, ...fresh]);
    setPicked((current) => pickFitting(current, fresh));
    setGeneration({ status: "done" });
  };

  const startOnOpen = useEffectEvent(() => {
    if (!firstPrompts || autoStarted.current || mayUseCredits || fit === 0) return;
    autoStarted.current = true;
    void generate();
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Generate free suggestions once when a new website’s dialog opens.
  useEffect(() => {
    open.current = true;
    startOnOpen();
    return () => {
      open.current = false;
    };
  }, []);

  const choose = (next: Mode) => {
    setMode(next);
    setPicked(new Set());
    if (next === "csv" && csv) setPicked(pickFitting(new Set(), csv.prompts));
    if (next === "generate") setPicked(pickFitting(new Set(), suggestions));
  };

  const readCsv = async (file: File) => {
    const prompts = parseCsvPrompts(await file.text(), tracked);
    if (!open.current) return;
    setCsv({ name: file.name, prompts });
    setPicked(pickFitting(new Set(), prompts));
  };

  const add = async (run = false) => {
    setBusy(true);
    setFailure(null);
    const created = new Date().toISOString();
    const outcome = await save({
      ...config,
      prompts: [
        ...config.prompts,
        ...selected.map((text) => ({ id: newMessageId(), text, enabled: true, created })),
      ],
    });
    if (!open.current) return;
    if (outcome.status === "saved" && run) {
      const result = await tracking.run({ environmentId, input: { projectId: domain.projectId } });
      if (!open.current) return;
      if (result._tag === "Failure") {
        setBusy(false);
        setFailure({
          status: "failed",
          message: "Prompts saved. Close this dialog and choose Run first check to try again.",
        });
        return;
      }
    }
    setBusy(false);
    if (outcome.status === "saved") (run && onStarted ? onStarted : onClose)();
    else setFailure(outcome);
  };

  const list = mode === "csv" ? (csv?.prompts ?? []) : suggestions;
  // A refused save knows today's usage before the tracking snapshot catches up.
  const left =
    failure?.status === "limit_reached"
      ? Math.max(0, failure.usage.limit - failure.usage.used)
      : fit;
  const loading = generation.status === "loading";

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogPopup className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Add prompts</DialogTitle>
        </DialogHeader>
        <DialogPanel>
          <div className="grid grid-cols-3 gap-2">
            {modes.map(({ id, label, hint, Icon }) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => choose(id)}
                className={cn(
                  "flex flex-col items-start gap-1 rounded-lg border p-3 text-left",
                  mode === id ? "border-primary bg-primary/8" : "hover:bg-accent/50",
                )}
              >
                <Icon aria-hidden className="mb-1 size-4" />
                <span className="text-sm font-medium">{label}</span>
                <span className="text-xs text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>

          {mode === "paste" && (
            <div className="grid gap-1.5">
              <div className="flex items-center justify-between">
                <Label htmlFor={textareaId}>Prompts</Label>
                <span className="text-xs text-muted-foreground">
                  {parsePastedPrompts(pasted, tracked).length} detected
                </span>
              </div>
              <Textarea
                id={textareaId}
                rows={7}
                value={pasted}
                onChange={(event) => setPasted(event.target.value)}
              />
            </div>
          )}

          {mode === "csv" && (
            <div className="flex items-center gap-3">
              <input
                ref={fileInput}
                type="file"
                accept=".csv,text/csv"
                aria-label="CSV file"
                className="sr-only"
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) void readCsv(file);
                  event.target.value = "";
                }}
              />
              <Button variant="outline" onClick={() => fileInput.current?.click()}>
                <FileUpIcon aria-hidden />
                Choose CSV file
              </Button>
              {csv && (
                <span className="truncate text-sm text-muted-foreground">
                  {csv.name} · {csv.prompts.length} new
                </span>
              )}
            </div>
          )}

          {mode === "generate" && (
            <div className="flex gap-2">
              <Input
                aria-label="Website URL"
                value={url}
                onChange={(event) => setUrl(event.target.value)}
              />
              <Button
                variant="outline"
                disabled={loading || !url.trim()}
                onClick={() => void generate()}
              >
                {suggestions.length ? "Generate more" : "Generate"}
              </Button>
            </div>
          )}

          {mode !== "paste" &&
            (list.length > 0 || (mode === "generate" && generation.status !== "idle")) && (
              <div className="overflow-hidden rounded-lg border">
                <PickList
                  items={list}
                  picked={picked}
                  onToggle={(text, on) =>
                    setPicked((current) => {
                      const next = new Set(current);
                      if (on) next.add(text);
                      else next.delete(text);
                      return next;
                    })
                  }
                />
                {mode === "generate" && loading && (
                  <>
                    <div
                      role="status"
                      className="flex items-center gap-2 border-b bg-primary/8 px-3 py-2 text-sm"
                    >
                      <Spinner size="sm" role="presentation" aria-hidden />
                      Generating prompts from <DomainName hostname={hostOf(url.trim())} />
                    </div>
                    {[64, 52, 72].map((width) => (
                      <div
                        key={width}
                        aria-hidden
                        className="flex items-center gap-2.5 border-b px-3 py-2.5 last:border-0"
                      >
                        <Skeleton className="size-4" />
                        <Skeleton className="h-2.5" style={{ width: `${width}%` }} />
                      </div>
                    ))}
                  </>
                )}
                {mode === "generate" && generation.status === "failed" && (
                  <div
                    role="alert"
                    className="flex items-center justify-between gap-2 px-3 py-2 text-sm"
                  >
                    <span>{generation.message}</span>
                    <Button variant="outline" size="sm" onClick={() => void generate()}>
                      Try again
                    </Button>
                  </div>
                )}
                {mode === "generate" && generation.status === "done" && list.length === 0 && (
                  <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
                    No new prompts
                  </p>
                )}
              </div>
            )}

          {mayUseCredits && mode === "generate" && (
            <p className="text-xs text-muted-foreground">
              Generating suggestions can use workspace credits. We filter out known cloud prompts.
              Your cloud schedule stays the same.
            </p>
          )}
          <TrackingLine config={config} plan={plan} left={left} />
          <p className="text-xs text-muted-foreground">
            Keep AmICited Desktop running to check prompts on this computer.{" "}
            {uploadNote(config.country, config.engines, !!domain.domainId)}
          </p>

          {failure?.status === "failed" && (
            <p role="alert" className="text-sm text-destructive-foreground">
              {failure.message}
            </p>
          )}
          {failure?.status === "limit_reached" && (
            <LimitNotice
              fit={left}
              workspaceId={domain.workspaceId}
              environmentId={environmentId}
            />
          )}
        </DialogPanel>
        <DialogFooter className="items-center">
          {tooMany && failure?.status !== "limit_reached" ? (
            <div className="sm:mr-auto">
              <LimitNotice
                fit={fit}
                workspaceId={domain.workspaceId}
                environmentId={environmentId}
              />
            </div>
          ) : (
            <span className="text-sm text-muted-foreground sm:mr-auto">
              <strong className="text-foreground">{used + selected.length}</strong> of {limit}
              {selected.length ? " after adding" : ""}
            </span>
          )}
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button
            variant={firstPrompts && tracking.canRun ? "outline" : "default"}
            disabled={!selected.length || tooMany || busy || !tracking.canSave}
            onClick={() => void add()}
          >
            {selected.length
              ? `Add ${selected.length} prompt${selected.length === 1 ? "" : "s"}`
              : "Add prompts"}
          </Button>
          {firstPrompts && tracking.canRun && config.engines.length > 0 && (
            <Button
              disabled={!selected.length || tooMany || busy || !tracking.canSave}
              onClick={() => void add(true)}
            >
              Add and run now
            </Button>
          )}
        </DialogFooter>
      </DialogPopup>
    </Dialog>
  );
}
