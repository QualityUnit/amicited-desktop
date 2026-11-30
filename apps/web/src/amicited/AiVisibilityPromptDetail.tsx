import { useEffect, useEffectEvent, useState, type ReactNode } from "react";
import { ChevronLeftIcon, PencilIcon, Trash2Icon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import type {
  TrackingAnswer,
  TrackingConfig,
  TrackingEngine,
} from "@amicited/cloud-client/tracking";
import type { PromptDetail } from "@amicited/cloud-client/visibility";
import type { Domain } from "@amicited/cloud-client/domains";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { createLocalApi } from "../localApi";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { aiAppIcons } from "./aiAppIcons";
import { AnswerDialog } from "./amicitedTracking";
import { PromptNotice, usePromptEdits } from "./AiVisibilityPrompts";
import { dayLabel } from "./AiVisibilityDashboard";
import { CloudDashboard } from "./CloudDashboard";
import { engineLabel, failureLabels, plainReason } from "./trackingPresentation";

const promptCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.prompt",
  label: "tracking:prompt",
});

type Check = PromptDetail["days"][number]["checks"][number];

function usePromptDetail(
  environmentId: EnvironmentId,
  projectId: string,
  promptId: string,
  days: number,
  refreshKey: string,
) {
  const read = useEffectEvent(useAtomCommand(promptCommand));
  const [attempt, setAttempt] = useState(0);
  const key = `${environmentId}|${projectId}|${promptId}|${days}`;
  const [result, setResult] = useState<{
    key: string;
    detail: PromptDetail | null;
    failed: boolean;
  }>();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Rereads the server's computed results whenever a tracking run changes.
  useEffect(() => {
    let active = true;
    void read({ environmentId, input: { projectId, promptId, days } }).then((r) => {
      if (!active) return;
      setResult((previous) => ({
        key,
        detail: r._tag === "Success" ? r.value : previous?.key === key ? previous.detail : null,
        failed: r._tag === "Failure",
      }));
    });
    return () => {
      active = false;
    };
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- A tracking run changing is what changes the results, so it rereads them.
  }, [environmentId, projectId, promptId, days, key, refreshKey, attempt]);
  return {
    result: result?.key === key ? result : undefined,
    retry: () => setAttempt((value) => value + 1),
  };
}

/** "Named", "#2", "Cited", "Not named", or the failure in two words. */
function checkLabel(check: Check) {
  if (check.status !== "answered") return failureLabels[check.status];
  if (check.named) return check.position === null ? "Named" : `#${check.position}`;
  return check.citations > 0 ? "Cited" : "Not named";
}
function CheckBadge({ check }: { check: Check }) {
  const label = checkLabel(check);
  return (
    <Badge
      variant={
        check.status !== "answered"
          ? "error"
          : check.named || check.citations > 0
            ? "success"
            : "outline"
      }
    >
      {label}
    </Badge>
  );
}

function AppLogo({ engine }: { engine: TrackingEngine }) {
  const Icon = aiAppIcons[engine];
  return (
    <span role="img" aria-label={engineLabel(engine)}>
      <Icon aria-hidden className="size-4" />
    </span>
  );
}

const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString();
function checkedAt(iso: string | null, day: string | null) {
  if (!iso) return day ? dayLabel(day) : null;
  const date = new Date(iso);
  const time = date.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
  return sameDay(date, new Date())
    ? `today ${time}`
    : `${date.toLocaleDateString(undefined, { month: "short", day: "numeric" })} ${time}`;
}

export function PromptDetailView({
  environmentId,
  domain,
  prompt,
  days,
  refreshKey,
  onBack,
}: {
  environmentId: EnvironmentId;
  domain: Domain;
  prompt: TrackingConfig["prompts"][number];
  days: number;
  refreshKey: string;
  onBack(): void;
}) {
  const { tracking, config, notice, setNotice, update, rename } = usePromptEdits(
    environmentId,
    domain,
  );
  const loaded = usePromptDetail(environmentId, domain.projectId, prompt.id, days, refreshKey);
  const [editing, setEditing] = useState<string | null>(null);
  const [answer, setAnswer] = useState<TrackingAnswer | null>(null);
  const detail = loaded.result?.detail ?? null;

  const openAnswer = async (runId: string, engine: TrackingEngine) => {
    const result = await tracking.detail({ environmentId, input: { runId } });
    const found =
      result._tag === "Success"
        ? result.value?.answers.find((a) => a.promptId === prompt.id && a.engine === engine)
        : undefined;
    if (found) setAnswer(found);
    else setNotice({ status: "answer" });
  };
  const commitEdit = async () => {
    if (editing !== null && (await rename(prompt.id, editing))) setEditing(null);
  };
  const remove = async () => {
    if (await update(prompt.id, () => null)) onBack();
  };

  const measured = detail !== null && detail.answers > 0;
  const lastChecked = detail && checkedAt(detail.lastCheckedAt, detail.lastDay);
  const meta = detail
    ? [
        `${detail.answers} answer${detail.answers === 1 ? "" : "s"}`,
        detail.appsAnswered
          ? `cited by ${detail.appsCited} of ${detail.appsAnswered} app${detail.appsAnswered === 1 ? "" : "s"}`
          : null,
        lastChecked ? `last checked ${lastChecked}` : null,
      ].filter((part) => part !== null)
    : [];

  let body: ReactNode;
  if (!loaded.result)
    body = (
      <p role="status" className="text-sm text-muted-foreground">
        Loading results…
      </p>
    );
  else if (loaded.result.failed && !detail)
    body = (
      <div className="flex items-center gap-3 text-sm">
        <span role="alert">Could not load results</span>
        <Button variant="outline" size="sm" onClick={loaded.retry}>
          Retry
        </Button>
      </div>
    );
  else if (!detail || detail.days.length === 0)
    body = (
      <div className="rounded-xl border bg-card p-5 text-sm text-muted-foreground">
        No answers in this period
      </div>
    );
  else body = <DetailResults detail={detail} onOpen={openAnswer} />;

  return (
    <div className="flex flex-col gap-5">
      <div className="flex items-center justify-between gap-2">
        <Button variant="ghost-muted" size="xs" onClick={onBack}>
          <ChevronLeftIcon aria-hidden />
          All prompts
        </Button>
        <div className="flex items-center gap-0.5">
          <Button
            variant="ghost-muted"
            size="icon-xs"
            aria-label={`Edit ${prompt.text}`}
            disabled={!tracking.canSave}
            onClick={() => setEditing(editing === null ? prompt.text : null)}
          >
            <PencilIcon aria-hidden />
          </Button>
          <Button
            variant="ghost-destructive"
            size="icon-xs"
            aria-label={`Delete ${prompt.text}`}
            disabled={!tracking.canSave}
            onClick={() => void remove()}
          >
            <Trash2Icon aria-hidden />
          </Button>
        </div>
      </div>
      <header className="flex flex-col gap-2">
        <div className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {measured &&
            (detail.appsCited > 0 ? (
              <Badge variant="success">Cited</Badge>
            ) : (
              <Badge variant="secondary">Not cited</Badge>
            ))}
          {!prompt.enabled && (
            <Badge
              variant="outline"
              render={<button type="button" />}
              aria-label={`Paused, resume ${prompt.text}`}
              onClick={() => void update(prompt.id, (p) => ({ ...p, enabled: true }))}
            >
              Paused
            </Badge>
          )}
          <span className="flex items-center gap-1.5">
            {config.engines.map((engine) => (
              <AppLogo key={engine} engine={engine} />
            ))}
          </span>
        </div>
        {editing === null ? (
          <h2 className="text-lg font-semibold">{prompt.text}</h2>
        ) : (
          <Input
            aria-label="Prompt"
            autoFocus
            value={editing}
            onChange={(event) => setEditing(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter") void commitEdit();
              if (event.key === "Escape") {
                event.stopPropagation();
                setEditing(null);
              }
            }}
          />
        )}
        {meta.length > 0 && <p className="text-xs text-muted-foreground">{meta.join(" · ")}</p>}
        {notice && (
          <div className="text-sm">
            <PromptNotice
              notice={notice}
              workspaceId={domain.workspaceId}
              environmentId={environmentId}
            />
          </div>
        )}
      </header>
      {domain.domainId && (
        <CloudDashboard
          compact
          url={cloudPageUrl("prompts", domain)}
          title="This prompt's history, competitors and sources"
          description="AmICited charts every check of this prompt, from this computer and the cloud."
          action="Open in AmICited"
        />
      )}
      {body}
      <AnswerDialog answer={answer} onClose={() => setAnswer(null)} />
    </div>
  );
}

function DetailResults({
  detail,
  onOpen,
}: {
  detail: PromptDetail;
  onOpen(runId: string, engine: TrackingEngine): void;
}) {
  return (
    <div className="flex flex-col gap-6">
      <section className="rounded-xl border bg-card">
        <h2 className="border-b px-4 py-3 text-sm font-semibold">Latest answers</h2>
        <ul className="flex flex-col divide-y">
          {detail.latest.map((a) => (
            <LatestAnswer key={a.engine} answer={a} onOpen={() => onOpen(a.runId, a.engine)} />
          ))}
        </ul>
      </section>
    </div>
  );
}

function LatestAnswer({
  answer,
  onOpen,
}: {
  answer: PromptDetail["latest"][number];
  onOpen(): void;
}) {
  const [error, setError] = useState(false);
  const answered = answer.status === "answered";
  // One link per domain; an answer often cites several pages of one site.
  const sources = answer.sources.filter(
    (s, i, all) => all.findIndex((o) => (o.domain || o.url) === (s.domain || s.url)) === i,
  );
  const open = (url: string) => {
    setError(false);
    createLocalApi()
      .shell.openExternal(url)
      .catch(() => setError(true));
  };
  return (
    <li aria-label={engineLabel(answer.engine)} className="flex flex-col gap-2 p-4">
      <div className="flex items-center gap-2">
        <AppLogo engine={answer.engine} />
        <span className="text-sm font-medium">{engineLabel(answer.engine)}</span>
        <span className="text-xs text-muted-foreground">
          {checkedAt(answer.capturedAt, answer.day)}
        </span>
        <span className="ml-auto">
          <CheckBadge check={answer} />
        </span>
      </div>
      {(answered ? answer.excerpt : answer.reason) && (
        <p className="line-clamp-3 text-sm whitespace-pre-line text-muted-foreground">
          {answered ? answer.excerpt.replace(/\n\s*\n/g, "\n") : plainReason(answer.reason ?? "")}
        </p>
      )}
      {(sources.length > 0 || answered) && (
        <div className="flex flex-wrap items-center gap-1.5">
          {sources.map((s) => (
            <Badge
              key={s.url}
              variant="outline"
              render={
                <a
                  href={s.url}
                  onClick={(event) => {
                    event.preventDefault();
                    open(s.url);
                  }}
                />
              }
            >
              {s.domain || s.url}
            </Badge>
          ))}
          {answered && (
            <Button variant="link" size="xs" onClick={onOpen}>
              Full answer
            </Button>
          )}
          {error && (
            <span role="alert" className="text-xs text-destructive-foreground">
              Could not open the link
            </span>
          )}
        </div>
      )}
    </li>
  );
}
