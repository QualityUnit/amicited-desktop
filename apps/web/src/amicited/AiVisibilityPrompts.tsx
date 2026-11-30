import { useEffect, useEffectEvent, useState } from "react";
import { LockIcon, PencilIcon, PlusIcon, SearchIcon, Trash2Icon, XIcon } from "lucide-react";
import type {
  TrackingAnswer,
  TrackingConfig,
  TrackingEngine,
  TrackingRun,
} from "@amicited/cloud-client/tracking";
import {
  answerNamesBrand,
  type DomainVisibility,
  type PromptVisibility,
} from "@amicited/cloud-client/visibility";
import type { Domain } from "@amicited/cloud-client/domains";
import type { EnvironmentId } from "@t3tools/contracts";
import { cn } from "../lib/utils";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Empty, EmptyHeader, EmptyTitle, EmptyContent } from "../components/ui/empty";
import { Input } from "../components/ui/input";
import { InputGroup, InputGroupAddon, InputGroupInput } from "../components/ui/input-group";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "../components/ui/table";
import { aiAppIcons } from "./aiAppIcons";
import { AnswerDialog, BudgetBar, type useTracking } from "./amicitedTracking";
import { planOffer } from "@amicited/cloud-client/plans";
import { AmicitedPlanLink, useWorkspacePlan } from "./amicitedPlan";
import {
  AddPromptsDialog,
  LimitNotice,
  useWebsiteTracking,
  type SaveOutcome,
} from "./AddPromptsDialog";
import { newPrompts } from "./promptInput";
import { answerStatus, engineLabel } from "./trackingPresentation";
import { dayLabel } from "./AiVisibilityDashboard";

type Notice = Exclude<SaveOutcome, { status: "saved" }> | { status: "answer" };

/** Edit, delete and resume through the website's one save path; `notice` says why a save failed. */
export function usePromptEdits(environmentId: EnvironmentId, domain: Domain) {
  const { tracking, config, save } = useWebsiteTracking(environmentId, domain);
  const [notice, setNotice] = useState<Notice | null>(null);
  const update = async (
    id: string,
    change: (p: TrackingConfig["prompts"][number]) => TrackingConfig["prompts"][number] | null,
  ) => {
    setNotice(null);
    const outcome = await save({
      ...config,
      prompts: config.prompts.flatMap((p) => {
        if (p.id !== id) return [p];
        const next = change(p);
        return next ? [next] : [];
      }),
    });
    if (outcome.status !== "saved") setNotice(outcome);
    return outcome.status === "saved";
  };
  /** Saves new text; false keeps the editor open (blank, already tracked, or not saved). */
  const rename = async (id: string, draft: string) => {
    const text = draft.trim().replace(/\s+/g, " ");
    const current = config.prompts.find((p) => p.id === id);
    if (!text || !current) return false;
    if (text === current.text) return true;
    const others = config.prompts.filter((p) => p.id !== id).map((p) => p.text);
    if (!newPrompts([text], others).length) {
      setNotice({ status: "failed", message: "This prompt is already tracked." });
      return false;
    }
    return update(id, (p) => ({ ...p, text }));
  };
  return { tracking, config, notice, setNotice, update, rename };
}

export function PromptNotice({
  notice,
  workspaceId,
  environmentId,
}: {
  notice: Notice;
  workspaceId: string | undefined;
  environmentId: EnvironmentId;
}) {
  return notice.status === "limit_reached" ? (
    <LimitNotice
      fit={Math.max(0, notice.usage.limit - notice.usage.used)}
      workspaceId={workspaceId}
      environmentId={environmentId}
    />
  ) : (
    <p role="alert" className="text-destructive-foreground">
      {notice.status === "answer" ? "Could not open the answer." : notice.message}
    </p>
  );
}

function AppLogos({
  engines,
  row,
  onOpen,
}: {
  engines: readonly TrackingEngine[];
  row: PromptVisibility | undefined;
  onOpen(runId: string, engine: TrackingEngine): void;
}) {
  return (
    <div className="flex items-center gap-0.5">
      {engines.map((engine) => {
        const Icon = aiAppIcons[engine];
        const result = row?.engines.find((e) => e.engine === engine);
        const state = !result ? "no answer yet" : result.named ? "named" : "not named";
        return (
          <Button
            key={engine}
            variant="ghost"
            size="icon-xs"
            aria-label={`${engineLabel(engine)}: ${state}`}
            title={`${engineLabel(engine)}: ${state}`}
            disabled={!result}
            onClick={() => result && onOpen(result.runId, engine)}
          >
            <Icon aria-hidden className={cn("size-4", !result?.named && "opacity-30 grayscale")} />
          </Button>
        );
      })}
    </div>
  );
}

function Results({ row }: { row: PromptVisibility | undefined }) {
  if (!row) return <span className="text-muted-foreground">–</span>;
  const cited = row.citations > 0 || row.engines.some((e) => e.named);
  return (
    <div className="flex items-center gap-1.5">
      <Badge variant="outline">
        {row.citations} citation{row.citations === 1 ? "" : "s"}
      </Badge>
      {row.rank !== null && <Badge variant="info">#{row.rank}</Badge>}
      {cited ? (
        <Badge variant="success">Cited</Badge>
      ) : (
        <span className="text-muted-foreground">Not cited</span>
      )}
    </div>
  );
}

function ShareOfVoice({ value }: { value: number | null | undefined }) {
  if (value == null) return <span className="text-muted-foreground">–</span>;
  return (
    <div className="flex items-center gap-2">
      <span aria-hidden className="h-1 w-14 overflow-hidden rounded-full bg-muted">
        <span className="block h-full bg-primary" style={{ width: `${Math.min(100, value)}%` }} />
      </span>
      <span>{Math.round(value)}%</span>
    </div>
  );
}

export function AiVisibilityPrompts({
  environmentId,
  domain,
  visibility,
  adding,
  onAddingChange,
  onOpenPrompt,
  evidenceRunId,
  onCloseEvidence,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  visibility: DomainVisibility | null;
  adding: boolean;
  onAddingChange(open: boolean): void;
  onOpenPrompt(promptId: string): void;
  /** A saved check to list, from an Issue's or the Dashboard's link. */
  evidenceRunId?: string | undefined;
  onCloseEvidence(): void;
}) {
  const plan = useWorkspacePlan(domain.workspaceId, environmentId);
  const { tracking, config, notice, setNotice, update, rename } = usePromptEdits(
    environmentId,
    domain,
  );
  // A paid plan nearing its per-website prompt cap is offered the plan that fits.
  const offer = plan.tier === "paid" ? planOffer(plan.name, config.prompts.length) : null;
  const upgrade = offer?.kind === "upgrade" ? offer : null;
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [answer, setAnswer] = useState<TrackingAnswer | null>(null);

  const commitEdit = async () => {
    if (editing && (await rename(editing.id, editing.text))) setEditing(null);
  };
  const openAnswer = async (runId: string, promptId: string, engine: TrackingEngine) => {
    const result = await tracking.detail({ environmentId, input: { runId } });
    const found =
      result._tag === "Success"
        ? result.value?.answers.find((a) => a.promptId === promptId && a.engine === engine)
        : undefined;
    if (found) setAnswer(found);
    else setNotice({ status: "answer" });
  };

  const query = search.trim().toLowerCase();
  const rows = config.prompts.filter((p) => !query || p.text.toLowerCase().includes(query));
  const { used, limit } = tracking.snapshot.usage;

  return (
    <div className="flex flex-col gap-4">
      {evidenceRunId && (
        <TrackingEvidence
          key={evidenceRunId}
          tracking={tracking}
          environmentId={environmentId}
          projectId={domain.projectId}
          runId={evidenceRunId}
          onAnswer={setAnswer}
          onClose={onCloseEvidence}
        />
      )}
      {config.prompts.length === 0 ? (
        <div className="rounded-xl border">
          <Empty>
            <EmptyHeader>
              <EmptyTitle>No prompts yet</EmptyTitle>
            </EmptyHeader>
            <EmptyContent>
              <Button onClick={() => onAddingChange(true)}>
                <PlusIcon aria-hidden />
                Add prompts
              </Button>
            </EmptyContent>
          </Empty>
        </div>
      ) : (
        <section aria-label="Prompts" className="overflow-hidden rounded-xl border bg-card">
          <div className="flex flex-wrap items-center gap-3 border-b p-3">
            <InputGroup className="max-w-xs">
              <InputGroupAddon>
                <SearchIcon aria-hidden />
              </InputGroupAddon>
              <InputGroupInput
                aria-label="Search prompts"
                placeholder="Search prompts"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
              />
            </InputGroup>
            <span className="ml-auto flex items-center gap-2 text-xs text-muted-foreground">
              <span>
                <strong className="text-foreground">{used}</strong> of {limit} free prompts a day
              </span>
              <BudgetBar used={used} />
            </span>
            <Button onClick={() => onAddingChange(true)}>
              <PlusIcon aria-hidden />
              Add prompts
            </Button>
          </div>
          {notice && (
            <div className="border-b px-3 py-2 text-sm">
              <PromptNotice
                notice={notice}
                workspaceId={domain.workspaceId}
                environmentId={environmentId}
              />
            </div>
          )}
          <Table size="lg">
            <TableHeader>
              <TableRow>
                <TableHead>Prompt</TableHead>
                <TableHead>AI apps</TableHead>
                <TableHead>Results</TableHead>
                <TableHead>Share of voice</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((prompt) => {
                const row = visibility?.prompts.find((p) => p.promptId === prompt.id);
                return (
                  <TableRow key={prompt.id}>
                    <TableCell className="w-full min-w-64 whitespace-normal">
                      {editing?.id === prompt.id ? (
                        <Input
                          size="sm"
                          // Keeps the row at its reading height, so editing does not shift the table.
                          className="-my-0.5"
                          aria-label="Prompt"
                          autoFocus
                          value={editing.text}
                          onChange={(event) =>
                            setEditing({ id: prompt.id, text: event.target.value })
                          }
                          onKeyDown={(event) => {
                            if (event.key === "Enter") void commitEdit();
                            if (event.key === "Escape") {
                              event.stopPropagation();
                              setEditing(null);
                            }
                          }}
                        />
                      ) : (
                        <span className="flex items-center gap-2">
                          <button
                            type="button"
                            className={cn(
                              "rounded-sm text-left underline-offset-4 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                              !prompt.enabled && "text-muted-foreground",
                            )}
                            onClick={() => onOpenPrompt(prompt.id)}
                          >
                            {prompt.text}
                          </button>
                          {!prompt.enabled && (
                            <Badge
                              variant="outline"
                              render={<button type="button" />}
                              aria-label={`Paused, resume ${prompt.text}`}
                              onClick={() =>
                                void update(prompt.id, (p) => ({ ...p, enabled: true }))
                              }
                            >
                              Paused
                            </Badge>
                          )}
                        </span>
                      )}
                    </TableCell>
                    <TableCell>
                      <AppLogos
                        engines={config.engines}
                        row={row}
                        onOpen={(runId, engine) => void openAnswer(runId, prompt.id, engine)}
                      />
                    </TableCell>
                    <TableCell>
                      <Results row={row} />
                    </TableCell>
                    <TableCell>
                      <ShareOfVoice value={row?.shareOfVoice} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-0.5">
                        <Button
                          variant="ghost-muted"
                          size="icon-xs"
                          aria-label={`Edit ${prompt.text}`}
                          disabled={!tracking.canSave}
                          onClick={() =>
                            setEditing(
                              editing?.id === prompt.id
                                ? null
                                : { id: prompt.id, text: prompt.text },
                            )
                          }
                        >
                          <PencilIcon aria-hidden />
                        </Button>
                        <Button
                          variant="ghost-destructive"
                          size="icon-xs"
                          aria-label={`Delete ${prompt.text}`}
                          disabled={!tracking.canSave}
                          onClick={() => void update(prompt.id, () => null)}
                        >
                          <Trash2Icon aria-hidden />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
              {rows.length === 0 && (
                <TableRow>
                  <TableCell colSpan={5}>
                    <span className="text-muted-foreground">No prompts match</span>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </section>
      )}
      <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">
        {(plan.tier !== "paid" || upgrade) && <LockIcon aria-hidden className="size-3.5" />}
        <span>
          <strong className="text-foreground">AmICited</strong> ·{" "}
          {upgrade
            ? upgrade.text
            : `More than 20 prompts · Other countries${plan.tier === "paid" ? ` · Included in your ${plan.name} plan` : ""}`}
        </span>
        <span className="ml-auto">
          {upgrade ? (
            <Button
              variant="outline"
              size="sm"
              render={<a href={plan.subscriptionUrl} target="_blank" rel="noreferrer" />}
            >
              {upgrade.label}
            </Button>
          ) : (
            <AmicitedPlanLink plan={plan} asButton />
          )}
        </span>
      </div>
      {adding && (
        <AddPromptsDialog
          environmentId={environmentId}
          domain={domain}
          onClose={() => onAddingChange(false)}
        />
      )}
      <AnswerDialog answer={answer} onClose={() => setAnswer(null)} />
    </div>
  );
}

const coverage = (run: TrackingRun) => {
  const answered = run.answers.filter((a) => a.status === "answered");
  const named = answered.filter(answerNamesBrand).length;
  return `${answered.length ? `Brand named in ${named} of ${answered.length} collected answers` : "No answers collected"} · ${answered.length} of ${run.total} planned checks answered`;
};

/** Every ask of one saved check, so an Issue's link shows the answers it was raised from. */
function TrackingEvidence({
  tracking,
  environmentId,
  projectId,
  runId,
  onAnswer,
  onClose,
}: {
  tracking: ReturnType<typeof useTracking>;
  environmentId: EnvironmentId;
  projectId: string;
  runId: string;
  onAnswer(answer: TrackingAnswer): void;
  onClose(): void;
}) {
  const read = useEffectEvent(tracking.detail);
  const [run, setRun] = useState<TrackingRun | null>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Reads the saved check the link names.
  useEffect(() => {
    let active = true;
    void read({ environmentId, input: { runId } }).then((result) => {
      if (active)
        setRun(
          result._tag === "Success" && result.value?.projectId === projectId ? result.value : null,
        );
    });
    return () => {
      active = false;
    };
  }, [environmentId, projectId, runId]);
  if (!run)
    return (
      <p role="status" className="text-sm text-muted-foreground">
        {run === undefined ? "Loading this check…" : "This saved check is unavailable."}
      </p>
    );
  return (
    <section aria-label="Saved check" className="relative rounded-xl border bg-card p-4">
      <Button
        variant="ghost-muted"
        size="icon-xs"
        aria-label="Close check"
        className="absolute end-2 top-2"
        onClick={onClose}
      >
        <XIcon aria-hidden />
      </Button>
      <h2 className="text-sm font-semibold">Check on {dayLabel(run.day)}</h2>
      <p className="text-xs text-muted-foreground">{coverage(run)}</p>
      <ul className="mt-2 divide-y">
        {run.answers.map((answer) => (
          <li
            key={`${answer.promptId}:${answer.engine}`}
            className="flex flex-wrap items-center justify-between gap-2 py-1 text-sm"
          >
            <span>
              {answer.prompt} · {engineLabel(answer.engine)}
            </span>
            <Button size="xs" variant="ghost" onClick={() => onAnswer(answer)}>
              {answerStatus(answer)}
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
