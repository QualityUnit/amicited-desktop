import { useEffect, useEffectEvent, useState } from "react";
import {
  ArrowUpRightIcon,
  LockIcon,
  PencilIcon,
  PlusIcon,
  SearchIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import type {
  TrackingAnswer,
  TrackingConfig,
  TrackingEngine,
  TrackingRun,
} from "@amicited/cloud-client/tracking";
import { answerNamesBrand, latestVisibilityRun } from "@amicited/cloud-client/visibility";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import type { Domain } from "@amicited/cloud-client/domains";
import type { EnvironmentId } from "@t3tools/contracts";
import { cn } from "../lib/utils";
import { createLocalApi } from "../localApi";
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
import { useIssues } from "./siteAuditState";
import { answerStatus, engineLabel } from "./trackingPresentation";
import { dayLabel } from "./AiVisibilityDashboard";

type Notice = Exclude<SaveOutcome, { status: "saved" }>;

/** Edit, delete and resume through the website's one save path; `notice` says why a save failed. */
function usePromptEdits(environmentId: EnvironmentId, domain: Domain) {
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

function PromptNotice({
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
      {notice.message}
    </p>
  );
}

/** How the latest check's asks of one prompt went, one logo per AI app. */
function AppLogos({
  engines,
  answers,
  onOpen,
}: {
  engines: readonly TrackingEngine[];
  answers: readonly TrackingAnswer[];
  onOpen(answer: TrackingAnswer): void;
}) {
  return (
    <div className="flex items-center gap-0.5">
      {engines.map((engine) => {
        const Icon = aiAppIcons[engine];
        const answer = answers.find((a) => a.engine === engine);
        const named = answer ? answerNamesBrand(answer) : false;
        const state = !answer
          ? "no answer yet"
          : answer.status !== "answered"
            ? answerStatus(answer).toLowerCase()
            : named
              ? "named"
              : "not named";
        return (
          <Button
            key={engine}
            variant="ghost"
            size="icon-xs"
            aria-label={`${engineLabel(engine)}: ${state}`}
            title={`${engineLabel(engine)}: ${state}`}
            disabled={!answer}
            onClick={() => answer && onOpen(answer)}
          >
            <Icon aria-hidden className={cn("size-4", !named && "opacity-30 grayscale")} />
          </Button>
        );
      })}
    </div>
  );
}

/** The latest check's result for one prompt; trends and answers are AmICited's. */
function LatestResult({ answers }: { answers: readonly TrackingAnswer[] }) {
  const answered = answers.filter((a) => a.status === "answered");
  if (answered.length === 0) return <span className="text-muted-foreground">–</span>;
  const named = answered.filter(answerNamesBrand);
  const positions = named.flatMap((a) => (a.position === null ? [] : [a.position]));
  return (
    <div className="flex items-center gap-1.5">
      {named.length > 0 ? (
        <Badge variant="success">
          Named in {named.length} of {answered.length}
        </Badge>
      ) : (
        <span className="text-muted-foreground">Not named</span>
      )}
      {positions.length > 0 && <Badge variant="info">#{Math.min(...positions)}</Badge>}
    </div>
  );
}

export function AiVisibilityPrompts({
  environmentId,
  domain,
  adding,
  onAddingChange,
  onStarted,
  evidenceRunId,
  evidenceIssueId,
  onCloseEvidence,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  adding: boolean;
  onAddingChange(open: boolean): void;
  onStarted?: (() => void) | undefined;
  /** A saved check to list, from an Issue's or the Dashboard's link. */
  evidenceRunId?: string | undefined;
  evidenceIssueId?: string | undefined;
  onCloseEvidence(): void;
}) {
  const plan = useWorkspacePlan(domain.workspaceId, environmentId);
  const { tracking, config, notice, setNotice, update, rename } = usePromptEdits(
    environmentId,
    domain,
  );
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [answer, setAnswer] = useState<TrackingAnswer | null>(null);

  const commitEdit = async () => {
    if (editing && (await rename(editing.id, editing.text))) setEditing(null);
  };
  const latest = latestVisibilityRun(tracking.snapshot.runs, domain.projectId);
  const cloudUrl = (promptId: string | undefined) =>
    domain.domainId ? cloudPageUrl("prompts", { ...domain, promptId }) : undefined;
  const openCloud = (url: string) =>
    void createLocalApi()
      .shell.openExternal(url)
      .catch(() => setNotice({ status: "failed", message: "Could not open AmICited." }));

  const query = search.trim().toLowerCase();
  const rows = config.prompts.filter((p) => !query || p.text.toLowerCase().includes(query));
  const { used, limit } = tracking.snapshot.usage;
  const full = used >= limit;
  const offer =
    full && !plan.offersHidden && plan.tier === "paid" ? planOffer(plan.name, used) : null;
  const upgrade = offer?.kind === "upgrade" ? offer : null;

  return (
    <div className="flex flex-col gap-4">
      {evidenceRunId && (
        <TrackingEvidence
          key={JSON.stringify([domain.projectId, evidenceRunId])}
          issueId={evidenceIssueId}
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
              <EmptyTitle>No local prompts yet</EmptyTitle>
              <p className="text-sm text-muted-foreground">
                Add questions for this computer to check daily. Cloud checks stay in AmICited.
              </p>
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
            <InputGroup className="min-w-36 flex-1">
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
                <strong className="text-foreground">{used}</strong> of {limit} free on this computer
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
                <TableHead>Latest check</TableHead>
                <TableHead>
                  <span className="sr-only">Actions</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((prompt) => {
                const answers = latest?.answers.filter((a) => a.promptId === prompt.id) ?? [];
                const url = prompt.cloudId ? cloudUrl(prompt.cloudId) : undefined;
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
                          <span className={cn(!prompt.enabled && "text-muted-foreground")}>
                            {prompt.text}
                          </span>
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
                      <AppLogos engines={config.engines} answers={answers} onOpen={setAnswer} />
                    </TableCell>
                    <TableCell>
                      <LatestResult answers={answers} />
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-0.5">
                        {url && (
                          <Button
                            variant="ghost-muted"
                            size="icon-xs"
                            aria-label={`Open ${prompt.text} in AmICited`}
                            title="Answers and history in AmICited"
                            onClick={() => openCloud(url)}
                          >
                            <ArrowUpRightIcon aria-hidden />
                          </Button>
                        )}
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
                  <TableCell colSpan={4}>
                    <span className="text-muted-foreground">No prompts match</span>
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
        </section>
      )}
      {full &&
        notice?.status !== "limit_reached" &&
        (!plan.offersHidden || plan.tier === "paid") && (
          <div className="flex flex-wrap items-center gap-2 rounded-xl border border-dashed px-3 py-2 text-xs text-muted-foreground">
            {(plan.tier !== "paid" || upgrade) && <LockIcon aria-hidden className="size-3.5" />}
            <span>
              <strong className="text-foreground">All {limit} free prompts are in use.</strong>{" "}
              {upgrade
                ? upgrade.text
                : `Monitor more prompts in the cloud${plan.tier === "paid" ? ` · Included in your ${plan.name} plan` : ""}`}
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
        )}
      {adding && (
        <AddPromptsDialog
          environmentId={environmentId}
          domain={domain}
          onClose={() => onAddingChange(false)}
          onStarted={onStarted}
        />
      )}
      <AnswerDialog
        projectId={domain.projectId}
        answer={answer}
        cloudUrl={cloudUrl(config.prompts.find((p) => p.id === answer?.promptId)?.cloudId)}
        onClose={() => setAnswer(null)}
      />
    </div>
  );
}

const coverage = (run: TrackingRun) => {
  const answered = run.answers.filter((a) => a.status === "answered");
  const named = answered.filter(answerNamesBrand).length;
  return `${answered.length ? `Brand named in ${named} of ${answered.length} collected answers` : "No answers collected"} · ${answered.length} of ${run.total} planned checks answered`;
};

function TrackingEvidence({
  tracking,
  environmentId,
  projectId,
  runId,
  issueId,
  onAnswer,
  onClose,
}: {
  tracking: ReturnType<typeof useTracking>;
  environmentId: EnvironmentId;
  projectId: string;
  runId: string;
  issueId: string | undefined;
  onAnswer(answer: TrackingAnswer): void;
  onClose(): void;
}) {
  const { issues } = useIssues(issueId ? environmentId : null);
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
  const issue = issues.find(
    (row) =>
      row.id === issueId &&
      row.projectId === projectId &&
      row.evidence &&
      new URLSearchParams(row.evidence.destination.split("?")[1]).get("run") === runId,
  );
  const engine = /^tracking:([^:]+):(?:competitor|dropped)$/.exec(issue?.fingerprint ?? "")?.[1];
  const questions = new Set(issue?.evidence?.questions);
  const answers = issueId
    ? run.answers.filter((answer) => answer.engine === engine && questions.has(answer.prompt))
    : run.answers;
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
      <p className="text-xs text-muted-foreground">
        {issueId
          ? answers.length
            ? `${answers.length} affected ${answers.length === 1 ? "answer" : "answers"}`
            : "No matching answers available for this issue."
          : coverage(run)}
      </p>
      <ul className="mt-2 divide-y">
        {answers.map((answer) => (
          <li key={`${answer.promptId}:${answer.engine}`}>
            <Button
              variant="ghost"
              size="sm-multiline"
              className="w-full justify-between text-left"
              onClick={() => onAnswer(answer)}
            >
              <span className="min-w-0 wrap-anywhere">
                {answer.prompt} · {engineLabel(answer.engine)}
              </span>
              <span className="shrink-0">{answerStatus(answer)}</span>
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
