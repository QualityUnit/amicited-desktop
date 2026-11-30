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
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { createLocalApi } from "../localApi";
import { cn } from "../lib/utils";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import { aiAppIcons } from "./aiAppIcons";
import { AnswerDialog } from "./amicitedTracking";
import { PromptNotice, usePromptEdits } from "./AiVisibilityPrompts";
import {
  ShareChart,
  dayLabel,
  otherSeries,
  ownSeries,
  percent,
  rank,
} from "./AiVisibilityDashboard";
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
const periodDays = (from: string, to: string) => {
  const days: string[] = [];
  for (let day = from; day <= to && days.length < 31;) {
    days.push(day);
    const next = new Date(`${day}T12:00:00Z`);
    next.setUTCDate(next.getUTCDate() + 1);
    day = next.toISOString().slice(0, 10);
  }
  return days;
};

function Section({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="min-w-0 p-4">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-semibold">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  );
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
  else body = <DetailResults detail={detail} engines={config.engines} onOpen={openAnswer} />;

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
      {body}
      <AnswerDialog answer={answer} onClose={() => setAnswer(null)} />
    </div>
  );
}

function DetailResults({
  detail,
  engines,
  onOpen,
}: {
  detail: PromptDetail;
  engines: readonly TrackingEngine[];
  onOpen(runId: string, engine: TrackingEngine): void;
}) {
  // The website's apps first, then any app that answered before it was removed.
  const apps = [
    ...new Set([...engines, ...detail.days.flatMap((d) => d.checks.map((c) => c.engine))]),
  ];
  const tiles = [
    { label: "Share of voice", value: percent(detail.shareOfVoice) },
    { label: "Avg position", value: rank(detail.position) },
    {
      label: "Citations",
      value: detail.answers ? String(detail.citations) : "–",
      note: detail.citations
        ? `in ${detail.citedAnswers} answer${detail.citedAnswers === 1 ? "" : "s"}`
        : null,
    },
    {
      label: "Apps cited",
      value: detail.appsAnswered ? `${detail.appsCited} of ${detail.appsAnswered}` : "–",
    },
  ];
  const brandData = detail.brands.some((b) => !b.you);
  return (
    <div className="flex flex-col gap-6">
      <section
        aria-label="Totals"
        className="grid grid-cols-2 overflow-hidden rounded-xl border bg-card md:grid-cols-4"
      >
        {tiles.map((tile) => (
          <div
            key={tile.label}
            className="border-r p-4 last:border-r-0 max-md:even:border-r-0 max-md:nth-[-n+2]:border-b"
          >
            <span className="block text-xs text-muted-foreground">{tile.label}</span>
            <span className="mt-1 flex items-baseline gap-2">
              <span className="text-2xl font-semibold tabular-nums">{tile.value}</span>
              {tile.note && <span className="text-xs text-muted-foreground">{tile.note}</span>}
            </span>
          </div>
        ))}
      </section>
      {brandData && <BrandMentions detail={detail} />}
      <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[1fr_240px]">
        <Section title="By day">
          <DayGrid detail={detail} apps={apps} />
        </Section>
        <div className="border-t lg:border-t-0 lg:border-l">
          <Section title="Cited domains">
            <CitedDomains domains={detail.domains} />
          </Section>
        </div>
      </div>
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

function BrandMentions({ detail }: { detail: PromptDetail }) {
  const [app, setApp] = useState<"all" | TrackingEngine>("all");
  const others = detail.brands.filter((b) => !b.you);
  const own = detail.brands.find((b) => b.you);
  const charted = [
    ...others.slice(0, otherSeries.length).map((b, i) => ({ ...b, series: otherSeries[i]! })),
    ...(own ? [{ ...own, series: ownSeries }] : []),
  ];
  const appTabs = detail.brands[0]?.engines.map((e) => e.engine) ?? [];
  const shown = app !== "all" && appTabs.includes(app) ? app : "all";
  const lines = charted.map((b) => ({
    name: b.name,
    series: b.series,
    own: b.you,
    points: shown === "all" ? b.days : (b.engines.find((e) => e.engine === shown)?.days ?? []),
  }));
  return (
    <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[1fr_240px]">
      <Section
        title="Brand mentions over time"
        aside={
          appTabs.length > 1 && (
            <ToggleGroup
              aria-label="AI app"
              value={[shown]}
              onValueChange={(values) => {
                const next = appTabs.find((engine) => engine === values[0]);
                if (values[0]) setApp(next ?? "all");
              }}
            >
              <Toggle value="all">All</Toggle>
              {appTabs.map((engine) => (
                <Toggle key={engine} value={engine}>
                  {engineLabel(engine)}
                </Toggle>
              ))}
            </ToggleGroup>
          )
        }
      >
        <ShareChart
          from={detail.from}
          to={detail.to}
          lines={lines.map((l) => ({
            ...l,
            points: l.points.map((p) => ({ day: p.day, value: p.share })),
          }))}
          label="Brand mentions"
          period={periodDays(detail.from, detail.to).length}
        />
      </Section>
      <div className="border-t lg:border-t-0 lg:border-l">
        <Section
          title="Brand mentions"
          aside={<span className="text-xs text-muted-foreground">Share</span>}
        >
          <ol className="flex flex-col divide-y text-sm">
            {detail.brands.map((b) => {
              const series = charted.find((c) => c.name === b.name)?.series;
              return (
                <li key={b.name} className="flex items-center gap-2 py-2">
                  <span
                    className={cn(
                      "size-2 shrink-0 rounded-full",
                      series?.dot ?? "bg-muted-foreground/40",
                    )}
                  />
                  <span className={cn("min-w-0 flex-1 truncate", b.you && "font-medium")}>
                    {b.name}
                  </span>
                  {b.you && <Badge variant="info">you</Badge>}
                  <span className="tabular-nums">{b.share.toFixed(1)}%</span>
                </li>
              );
            })}
          </ol>
        </Section>
      </div>
    </div>
  );
}

const cellStyles = {
  hit: "bg-primary",
  miss: "bg-muted-foreground/25",
  failed: "bg-warning",
  none: "border border-dashed",
};
const cellKind = (check: Check | undefined) =>
  !check
    ? "none"
    : check.status !== "answered"
      ? "failed"
      : check.named || check.citations > 0
        ? "hit"
        : "miss";

/** One cell per app and day of the period: named or cited, not named, could not check, or no check. */
function DayGrid({ detail, apps }: { detail: PromptDetail; apps: readonly TrackingEngine[] }) {
  const columns = periodDays(detail.from, detail.to);
  const byDay = new Map(detail.days.map((d) => [d.day, d.checks]));
  const template = { gridTemplateColumns: `repeat(${columns.length}, minmax(0.5rem, 1fr))` };
  const [hover, setHover] = useState<string | null>(null);
  return (
    <div className="overflow-x-auto">
      <div
        role="group"
        aria-label="Results by day"
        className="flex min-w-md flex-col gap-1.5"
        onMouseLeave={() => setHover(null)}
      >
        {apps.map((engine) => (
          <div key={engine} className="flex items-center gap-3">
            <span className="flex w-36 shrink-0 items-center gap-2 text-sm">
              <AppLogo engine={engine} />
              <span className="truncate">{engineLabel(engine)}</span>
            </span>
            <div className="grid flex-1 gap-0.5" style={template}>
              {columns.map((day) => {
                const check = byDay.get(day)?.find((c) => c.engine === engine);
                const label = `${engineLabel(engine)}, ${dayLabel(day)}: ${
                  check ? checkLabel(check) : "No check"
                }`;
                return (
                  <span
                    key={day}
                    role="img"
                    aria-label={label}
                    onMouseEnter={() => setHover(label)}
                    className={cn("h-5 rounded-sm", cellStyles[cellKind(check)])}
                  />
                );
              })}
            </div>
          </div>
        ))}
        <div className="flex gap-3 text-xs text-muted-foreground">
          <span className="w-36 shrink-0" />
          <span className="flex flex-1 justify-between">
            <span>{dayLabel(detail.from)}</span>
            <span>{dayLabel(detail.to)}</span>
          </span>
        </div>
        {/* The hovered cell, for pointers; screen readers read each cell's name. */}
        <p aria-hidden className="min-h-4 text-xs">
          {hover}
        </p>
      </div>
      <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {(
          [
            ["hit", "Named or cited"],
            ["miss", "Not named"],
            ["failed", "Could not check"],
            ["none", "No check"],
          ] as const
        ).map(([kind, label]) => (
          <span key={kind} className="flex items-center gap-1.5">
            <span aria-hidden className={cn("size-2.5 rounded-sm", cellStyles[kind])} />
            {label}
          </span>
        ))}
      </div>
    </div>
  );
}

function CitedDomains({ domains }: { domains: PromptDetail["domains"] }) {
  if (!domains.length) return <p className="text-sm text-muted-foreground">–</p>;
  const top = Math.max(1, ...domains.map((d) => d.count));
  return (
    <ol className="flex flex-col gap-2.5 text-sm">
      {/* The most cited few keep this column about as tall as the day grid beside it. */}
      {domains.slice(0, 6).map((d) => (
        <li key={d.domain} className="flex flex-col gap-1">
          <span className="flex items-center gap-2">
            <span className={cn("min-w-0 flex-1 truncate", d.you && "font-medium")}>
              {d.domain}
            </span>
            {d.you && <Badge variant="info">you</Badge>}
            <span className="tabular-nums">{d.count}</span>
          </span>
          <span className="h-1 rounded-full bg-muted">
            <span
              className={cn(
                "block h-full rounded-full",
                d.you ? "bg-primary" : "bg-muted-foreground/50",
              )}
              style={{ width: `${(d.count / top) * 100}%` }}
            />
          </span>
        </li>
      ))}
    </ol>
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
