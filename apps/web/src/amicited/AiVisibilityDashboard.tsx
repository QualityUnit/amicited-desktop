import { useState, type ReactNode } from "react";
import { ChevronRightIcon, SparklesIcon } from "lucide-react";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import type { DomainVisibility } from "@amicited/cloud-client/visibility";
import { analyzeVisibilityPrompt } from "@amicited/cloud-client/issues";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { Badge } from "../components/ui/badge";
import { Button } from "../components/ui/button";
import { cn } from "../lib/utils";

type Metric = "shareOfVoice" | "shareOfCitation";

/** Line and dot classes per chart series: the website first, then competitors by share. */
export const ownSeries = { stroke: "stroke-primary", fill: "fill-primary", dot: "bg-primary" };
export const otherSeries = [
  { stroke: "stroke-teal-500", fill: "fill-teal-500", dot: "bg-teal-500" },
  { stroke: "stroke-amber-500", fill: "fill-amber-500", dot: "bg-amber-500" },
  { stroke: "stroke-rose-500", fill: "fill-rose-500", dot: "bg-rose-500" },
  { stroke: "stroke-violet-500", fill: "fill-violet-500", dot: "bg-violet-500" },
  { stroke: "stroke-lime-500", fill: "fill-lime-500", dot: "bg-lime-500" },
];
type Series = (typeof otherSeries)[number];

export const percent = (value: number | null) => (value === null ? "–" : `${value.toFixed(1)}%`);
export const rank = (value: number | null) =>
  value === null ? "–" : `#${Number.isInteger(value) ? value : value.toFixed(1)}`;

/** The change against the previous period, or nothing when either side was not measured. */
function Change({
  value,
  previous,
  unit,
  lowerIsBetter = false,
}: {
  value: number | null;
  previous: number | null;
  unit: string;
  lowerIsBetter?: boolean;
}) {
  if (value === null || previous === null) return null;
  const diff = Math.round((value - previous) * 10) / 10;
  const better = lowerIsBetter ? diff < 0 : diff > 0;
  return (
    <span
      className={cn(
        "text-xs tabular-nums",
        diff === 0
          ? "text-muted-foreground"
          : better
            ? "text-success-foreground"
            : "text-destructive-foreground",
      )}
    >
      {diff > 0 ? "+" : ""}
      {diff} {unit}
    </span>
  );
}

export function AiVisibilityDashboard({
  environmentId,
  hostname,
  visibility,
  loading,
  failed,
  onRetry,
  trackedPromptIds,
  running,
  brand,
  onAddPrompts,
  onManagePrompts,
  onOpenPrompt,
  onOpenRun,
}: {
  environmentId: EnvironmentId;
  hostname: string;
  visibility: DomainVisibility | null;
  /** No result has arrived for this website and period yet. */
  loading: boolean;
  failed: boolean;
  onRetry(): void;
  /** Answers of deleted prompts still count in the totals, but only tracked prompts are listed. */
  trackedPromptIds: readonly string[];
  running: boolean;
  brand: string;
  onAddPrompts(): void;
  onManagePrompts(): void;
  onOpenPrompt(promptId: string): void;
  onOpenRun(runId: string): void;
}) {
  if (trackedPromptIds.length === 0)
    return (
      <EmptyState>
        <span>No prompts yet</span>
        <Button size="sm" onClick={onAddPrompts}>
          Add prompts
        </Button>
      </EmptyState>
    );
  if (failed && !visibility)
    return (
      <EmptyState>
        <span role="alert">Could not load results</span>
        <Button variant="outline" size="sm" onClick={onRetry}>
          Retry
        </Button>
      </EmptyState>
    );
  if (loading)
    return (
      <EmptyState>
        <span role="status">Loading results…</span>
      </EmptyState>
    );
  if (!visibility || visibility.answers === 0)
    return running ? (
      <EmptyState>
        <span role="status">Checking now · results appear as answers arrive</span>
      </EmptyState>
    ) : (
      <div className="flex flex-col gap-3">
        <EmptyState>
          <span>No answers yet</span>
          {visibility?.lastCheckDay && <Coverage visibility={visibility} />}
        </EmptyState>
        {visibility && <CheckHistory visibility={visibility} onOpenRun={onOpenRun} />}
      </div>
    );
  return (
    <DashboardResults
      environmentId={environmentId}
      hostname={hostname}
      visibility={visibility}
      brand={brand}
      trackedPromptIds={trackedPromptIds}
      failed={failed}
      onRetry={onRetry}
      onManagePrompts={onManagePrompts}
      onOpenPrompt={onOpenPrompt}
      onOpenRun={onOpenRun}
    />
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** How many planned checks this computer ran and answered, so a gap is not read as "not named". */
function Coverage({ visibility }: { visibility: DomainVisibility }) {
  const { answers, namedAnswers, planned, checked, lastCheckDay } = visibility;
  return (
    <span className="text-xs text-muted-foreground">
      {namedAnswers !== undefined && answers > 0
        ? `Brand named in ${namedAnswers} of ${answers} collected answers`
        : `${answers} collected answers`}
      {planned !== undefined && ` · ${answers} of ${planned} planned checks returned an answer`}
      {checked !== undefined && planned !== undefined && checked < planned
        ? ` · ${plural(planned - checked, "check")} missing`
        : ""}
      {lastCheckDay && ` · last check ${dayLabel(lastCheckDay)}`}
    </span>
  );
}

/** Each check in the period, opening its answers in the Prompts tab. */
function CheckHistory({
  visibility,
  onOpenRun,
}: {
  visibility: DomainVisibility;
  onOpenRun(runId: string): void;
}) {
  if (!visibility.history?.length) return null;
  return (
    <details className="group text-sm">
      <summary className="flex cursor-pointer items-center gap-1 text-muted-foreground hover:text-foreground">
        <ChevronRightIcon aria-hidden className="size-4 group-open:rotate-90" />
        Answers by check
      </summary>
      <ul className="mt-2 flex max-h-52 flex-col gap-1 overflow-auto">
        {visibility.history.map((run) => (
          <li key={run.id}>
            <Button size="xs" variant="ghost" onClick={() => onOpenRun(run.id)}>
              {dayLabel(run.day)} · {run.answers} of {run.total} answered
            </Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function EmptyState({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-3 rounded-xl border bg-card p-5 text-sm text-muted-foreground">
      {children}
    </div>
  );
}

/** Starts a chat that reads this website's answers and files Issues, then opens it. */
function AnalyzeButton({
  environmentId,
  projectId,
  hostname,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  hostname: string;
}) {
  const newThread = useNewThreadHandler();
  const [state, setState] = useState<"idle" | "starting" | "failed">("idle");
  const analyze = async () => {
    setState("starting");
    const opened = await newThread(scopeProjectRef(environmentId, ProjectId.make(projectId)), {
      prompt: analyzeVisibilityPrompt(hostname),
      sendImmediately: true,
    }).catch(() => null);
    setState(opened ? "idle" : "failed");
  };
  return (
    <div className="ml-auto flex min-w-0 items-center gap-3">
      {state === "failed" && (
        <span role="alert" className="truncate text-destructive">
          Could not start the chat
        </span>
      )}
      <Button size="sm" disabled={state === "starting"} onClick={() => void analyze()}>
        <SparklesIcon />
        {state === "starting" ? "Starting…" : "Analyze with agent"}
      </Button>
    </div>
  );
}

function DashboardResults({
  environmentId,
  hostname,
  visibility,
  brand,
  trackedPromptIds,
  failed,
  onRetry,
  onManagePrompts,
  onOpenPrompt,
  onOpenRun,
}: {
  environmentId: EnvironmentId;
  hostname: string;
  visibility: DomainVisibility;
  brand: string;
  trackedPromptIds: readonly string[];
  failed: boolean;
  onRetry(): void;
  onManagePrompts(): void;
  onOpenPrompt(promptId: string): void;
  onOpenRun(runId: string): void;
}) {
  const [metric, setMetric] = useState<Metric>("shareOfVoice");
  const promptRows = visibility.prompts.filter((p) => trackedPromptIds.includes(p.promptId));
  const others = visibility.brands.filter((b) => !b.you);
  const own = visibility.brands.find((b) => b.you);
  const legend = [
    ...others.map((b, i) => ({ ...b, series: otherSeries[i % otherSeries.length]! })),
    ...(own
      ? [{ ...own, series: ownSeries }]
      : visibility.shareOfVoice === null
        ? []
        : [{ name: brand, share: visibility.shareOfVoice, you: true, series: ownSeries }]),
  ].toSorted((a, b) => b.share - a.share);
  const ownLine = {
    name: brand,
    series: ownSeries,
    own: true,
    points: visibility.days.map((d) => ({ day: d.day, value: d[metric] })),
  };
  const lines =
    metric === "shareOfVoice"
      ? [
          ...others.map((b, i) => ({
            name: b.name,
            series: otherSeries[i % otherSeries.length]!,
            own: false,
            points: b.days.map((d) => ({ day: d.day, value: d.share })),
          })),
          ownLine,
        ]
      : [ownLine];
  const tiles = [
    {
      key: "shareOfVoice" as const,
      label: "Share of voice",
      value: percent(visibility.shareOfVoice),
      change: (
        <Change
          value={visibility.shareOfVoice}
          previous={visibility.previousShareOfVoice}
          unit="pp"
        />
      ),
    },
    {
      key: "shareOfCitation" as const,
      label: "Share of citation",
      value: percent(visibility.shareOfCitation),
      change: (
        <Change
          value={visibility.shareOfCitation}
          previous={visibility.previousShareOfCitation}
          unit="pp"
        />
      ),
    },
    {
      key: null,
      label: "Position",
      value: rank(visibility.position),
      change: (
        <Change
          value={visibility.position}
          previous={visibility.previousPosition}
          unit="rank"
          lowerIsBetter
        />
      ),
    },
    {
      key: null,
      label: "Cited on your prompts",
      value: percent(visibility.citedPromptShare),
      change: (
        <Change
          value={visibility.citedPromptShare}
          previous={visibility.previousCitedPromptShare}
          unit="pp"
        />
      ),
    },
  ];
  const label = tiles.find((t) => t.key === metric)!.label;
  const topDomain = Math.max(1, ...visibility.domains.map((d) => d.count));
  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <Coverage visibility={visibility} />
        {failed && (
          <>
            <span role="alert">Could not refresh results</span>
            <Button variant="outline" size="xs" onClick={onRetry}>
              Retry
            </Button>
          </>
        )}
        <AnalyzeButton
          environmentId={environmentId}
          projectId={visibility.projectId}
          hostname={hostname}
        />
      </div>
      <section className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[1fr_240px]">
        <div className="flex min-w-0 flex-col">
          <div className="grid grid-cols-2 border-b md:grid-cols-4">
            {tiles.map((tile) => {
              const body = (
                <>
                  <span className="block text-xs text-muted-foreground">{tile.label}</span>
                  <span className="mt-1 flex items-baseline gap-2">
                    <span className="text-2xl font-semibold tabular-nums">{tile.value}</span>
                    {tile.change}
                  </span>
                </>
              );
              const frame = "border-r p-4 text-left last:border-r-0";
              return tile.key ? (
                <button
                  key={tile.label}
                  type="button"
                  aria-pressed={metric === tile.key}
                  onClick={() => setMetric(tile.key)}
                  className={cn(
                    frame,
                    "border-b-2 border-b-transparent hover:bg-accent/40 aria-pressed:border-b-primary",
                  )}
                >
                  {body}
                </button>
              ) : (
                <div key={tile.label} className={frame}>
                  {body}
                </div>
              );
            })}
          </div>
          <div className="p-4">
            <ShareChart
              from={visibility.from}
              to={visibility.to}
              lines={lines}
              label={label}
              period={visibility.days.length}
            />
          </div>
        </div>
        <div className="border-t p-4 lg:border-t-0 lg:border-l">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Top brands</h2>
            <span className="text-xs text-muted-foreground">Share</span>
          </div>
          {legend.length ? (
            <ol className="flex flex-col divide-y text-sm">
              {legend.map((b) => (
                <li key={b.name} className="flex items-center gap-2 py-2">
                  <span className={cn("size-2 shrink-0 rounded-full", b.series.dot)} />
                  <span className={cn("min-w-0 flex-1 truncate", b.you && "font-medium")}>
                    {b.name}
                  </span>
                  {b.you && <Badge variant="info">you</Badge>}
                  <span className="tabular-nums">{b.share.toFixed(1)}%</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">–</p>
          )}
        </div>
      </section>
      <div className="grid gap-6 md:grid-cols-2">
        <section className="rounded-xl border bg-card p-5">
          <h2 className="mb-3 text-sm font-semibold">Top domains in AI answers</h2>
          {visibility.domains.length ? (
            <ol className="flex flex-col gap-2.5 text-sm">
              {visibility.domains.map((d) => (
                <li
                  key={d.domain}
                  className="grid grid-cols-[minmax(0,9rem)_1fr_3rem] items-center gap-3"
                >
                  <span className={cn("truncate", d.you && "font-medium")}>{d.domain}</span>
                  <span className="h-1 rounded-full bg-muted">
                    <span
                      className={cn(
                        "block h-full rounded-full",
                        d.you ? "bg-primary" : "bg-muted-foreground/50",
                      )}
                      style={{ width: `${(d.count / topDomain) * 100}%` }}
                    />
                  </span>
                  <span className="text-right tabular-nums">{d.count}</span>
                </li>
              ))}
            </ol>
          ) : (
            <p className="text-sm text-muted-foreground">–</p>
          )}
        </section>
        <section className="rounded-xl border bg-card p-5">
          <div className="mb-3 flex items-baseline justify-between">
            <h2 className="text-sm font-semibold">Who ranks on your prompts</h2>
            <Button variant="link" size="xs" onClick={onManagePrompts}>
              Manage
            </Button>
          </div>
          {promptRows.length ? (
            <ul className="flex flex-col divide-y text-sm">
              {promptRows.slice(0, 6).map((p) => (
                <li key={p.promptId}>
                  <button
                    type="button"
                    className="flex w-full items-center gap-2 py-2.5 text-left outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset [&:hover>span:first-child]:underline"
                    onClick={() => onOpenPrompt(p.promptId)}
                  >
                    <span className="min-w-0 flex-1 truncate underline-offset-4">{p.prompt}</span>
                    {p.rank !== null ? (
                      <Badge variant="info">{rank(p.rank)}</Badge>
                    ) : p.citations > 0 || p.engines.some((e) => e.named) ? (
                      <Badge variant="success">Cited</Badge>
                    ) : (
                      <Badge variant="secondary">Not cited</Badge>
                    )}
                    {p.competitors.length > 0 && (
                      <span className="max-w-[40%] truncate text-xs text-muted-foreground">
                        {p.competitors.slice(0, 2).join(", ")}
                      </span>
                    )}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-sm text-muted-foreground">–</p>
          )}
        </section>
      </div>
      <CheckHistory visibility={visibility} onOpenRun={onOpenRun} />
    </div>
  );
}

export const dayLabel = (day: string) =>
  new Date(`${day}T12:00:00`).toLocaleDateString(undefined, { month: "short", day: "numeric" });
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
/** The smallest round ceiling at or above the highest value, so small shares stay readable. */
const ceiling = (max: number) => [4, 8, 12, 20, 40, 60, 80, 100].find((c) => max <= c) ?? 100;

interface Line {
  name: string;
  series: Series;
  own: boolean;
  points: { day: string; value: number | null }[];
}

/** Daily shares over the period, one line per series, the website's own line on top. */
export function ShareChart({
  from,
  to,
  lines,
  label,
  period,
}: {
  from: string;
  to: string;
  lines: Line[];
  label: string;
  period: number;
}) {
  const [hover, setHover] = useState<string | null>(null);
  const width = 640;
  const height = 220;
  const pad = { left: 36, right: 12, top: 10, bottom: 24 };
  const span = Math.max(1, daysBetween(from, to));
  const top = ceiling(Math.max(0, ...lines.flatMap((l) => l.points.map((p) => p.value ?? 0))));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => Math.round(top * f * 10) / 10);
  const x = (day: string) =>
    pad.left + (daysBetween(from, day) / span) * (width - pad.left - pad.right);
  const y = (value: number) => pad.top + (1 - value / top) * (height - pad.top - pad.bottom);
  const measured = lines.map((l) => ({
    ...l,
    points: l.points.flatMap((p) => (p.value === null ? [] : [{ ...p, value: p.value }])),
  }));
  const days = [...new Set(measured.flatMap((l) => l.points.map((p) => p.day)))].toSorted();
  const readout = hover
    ? measured.flatMap((l) => {
        const point = l.points.find((p) => p.day === hover);
        return point ? [`${l.name} ${point.value.toFixed(1)}%`] : [];
      })
    : [];
  return (
    <figure className="m-0">
      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full text-muted-foreground"
        role="img"
        aria-label={`${label} by day, last ${period} days`}
        onMouseLeave={() => setHover(null)}
      >
        {ticks.map((tick) => (
          <g key={tick}>
            <line
              x1={pad.left}
              x2={width - pad.right}
              y1={y(tick)}
              y2={y(tick)}
              stroke="currentColor"
              strokeOpacity={tick === 0 ? 0.4 : 0.12}
            />
            <text
              x={pad.left - 6}
              y={y(tick) + 4}
              textAnchor="end"
              fontSize="10"
              fill="currentColor"
            >
              {tick}%
            </text>
          </g>
        ))}
        {[from, to].map((day, i) => (
          <text
            key={day}
            x={x(day)}
            y={height - 6}
            textAnchor={i ? "end" : "start"}
            fontSize="10"
            fill="currentColor"
          >
            {dayLabel(day)}
          </text>
        ))}
        {hover && (
          <line
            x1={x(hover)}
            x2={x(hover)}
            y1={pad.top}
            y2={height - pad.bottom}
            stroke="currentColor"
            strokeOpacity={0.3}
          />
        )}
        {measured.map((l) => (
          <g key={l.name} className={l.series.stroke}>
            {l.points.length > 1 && (
              <polyline
                points={l.points.map((p) => `${x(p.day)},${y(p.value)}`).join(" ")}
                fill="none"
                strokeWidth={l.own ? 2.5 : 1.5}
                strokeOpacity={l.own ? 1 : 0.8}
                strokeLinejoin="round"
                strokeLinecap="round"
              />
            )}
            {(l.own || l.points.length === 1) &&
              l.points.map((p) => (
                <circle
                  key={p.day}
                  cx={x(p.day)}
                  cy={y(p.value)}
                  r={hover === p.day ? 4.5 : 3}
                  className={cn(l.series.fill, "stroke-background")}
                  strokeWidth={1.5}
                />
              ))}
          </g>
        ))}
        {days.map((day) => (
          <rect
            key={day}
            x={x(day) - 10}
            y={pad.top}
            width={20}
            height={height - pad.top - pad.bottom}
            fill="transparent"
            onMouseEnter={() => setHover(day)}
          />
        ))}
      </svg>
      <figcaption className="min-h-4 text-xs text-muted-foreground" aria-live="polite">
        {hover ? `${dayLabel(hover)} · ${readout.join(" · ")}` : ""}
      </figcaption>
    </figure>
  );
}
