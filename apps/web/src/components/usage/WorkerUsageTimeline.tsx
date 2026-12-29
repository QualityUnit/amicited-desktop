import { Link } from "@tanstack/react-router";
import type { WorkerDay } from "@amicited/cloud-client/workers";
import { formatDuration } from "@t3tools/shared/orchestrationTiming";
import {
  enumerateDays,
  formatCount,
  formatDayShort,
  formatHourShort,
  makeWindow,
} from "@t3tools/shared/usageFormat";
import { useState } from "react";
import { formatCredits } from "~/amicited/workers/workerPresentation";
import { usageLinePath } from "./UsageProviderChart";
import { Button, InlineButton } from "../ui/button";

const outcomes = [
  ["completed", "Completed", "text-success-foreground"],
  ["failed", "Failed", "text-destructive-foreground"],
  ["unavailable", "Source unavailable", "text-warning-foreground"],
  ["cancelled", "Cancelled", "text-muted-foreground"],
] as const;

type Value = number | undefined;
type Series = { label: string; color: string; values: Value[] };
const sum = (values: Value[]) => values.reduce<number>((total, value) => total + (value ?? 0), 0);
const duration = (ms: number) => (ms === 0 ? "0ms" : formatDuration(ms));

export function WorkerUsageTimeline({
  daily,
  communityEnabled,
  hourly = [],
  now,
  offline,
}: {
  communityEnabled: boolean;
  daily: readonly WorkerDay[];
  hourly?: readonly WorkerDay[];
  now: string;
  offline: boolean;
}) {
  const [range, setRange] = useState(30);
  const byHour = range === 1;
  const { sinceDay, untilDay } = makeWindow(range, new Date(now));
  const hourMs = 3_600_000;
  const currentHour = Math.floor(Date.parse(now) / hourMs) * hourMs;
  const periods = byHour
    ? Array.from({ length: 24 }, (_, i) => new Date(currentHour - (23 - i) * hourMs).toISOString())
    : enumerateDays(sinceDay, untilDay);
  const byPeriod = new Map((byHour ? hourly : daily).map((row) => [row.day, row]));
  const rows = periods.map((period) => byPeriod.get(period));
  const days = periods.map((period) =>
    byHour ? formatHourShort(period, undefined, false) : formatDayShort(period),
  );
  const activity = outcomes.map(([key, label, color]) => ({
    label,
    color,
    values: rows.map((row) => row?.[key] ?? 0),
  }));
  const total = sum(activity.map((item) => sum(item.values)));
  const measured = sum(rows.map((row) => row?.measured));
  const elapsed = sum(rows.map((row) => row?.durationMs));
  const averages = rows.map((row) => (row?.measured ? row.durationMs / row.measured : undefined));
  const credits = rows.map((row) => row?.earned);
  const synced = credits.filter((value) => value !== undefined).length;

  return (
    <section aria-label="Worker trends" className="min-w-0 space-y-4 rounded-xl border p-4 sm:p-5">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-semibold">Worker trends</h3>
          <p className="text-xs text-muted-foreground">
            {byHour
              ? "Last 24 hours · Current hour in progress"
              : `${formatDayShort(sinceDay)} – ${formatDayShort(untilDay)}`}{" "}
            · Local time
          </p>
        </div>
        <div role="group" aria-label="Timeline range" className="flex gap-1">
          {[1, 7, 14, 30].map((n) => (
            <Button
              key={n}
              size="compact"
              variant={n === range ? "default" : "ghost"}
              aria-pressed={n === range}
              onClick={() => setRange(n)}
            >
              {n === 1 ? "24 hours" : `${n} days`}
            </Button>
          ))}
        </div>
      </header>
      {offline && (
        <p role="status" className="text-xs text-muted-foreground">
          Showing last reported activity.
        </p>
      )}
      <Trend
        title="Task activity"
        summary={formatCount(total) + " tasks"}
        series={activity}
        byHour={byHour}
        days={days}
        format={formatCount}
        counts
      />
      <Trend
        title="Average processing time"
        summary={measured ? duration(elapsed / measured) : "–"}
        byHour={byHour}
        days={days}
        series={[{ label: "Average per task", color: "text-info-foreground", values: averages }]}
        format={duration}
        description={formatCount(measured) + " of " + formatCount(total) + " tasks measured"}
      />
      <Trend
        title="Credits earned"
        showCommunityPrompt={!communityEnabled}
        summary={synced ? formatCredits(sum(credits)) : "–"}
        byHour={byHour}
        days={days}
        series={[{ label: "Earned", color: "text-success-foreground", values: credits }]}
        format={formatCredits}
        description={
          byHour
            ? `Released credits · ${synced} of 24 hours synced`
            : `Last reported daily totals · ${synced} of ${range} days synced`
        }
      />
    </section>
  );
}

function paths(values: Value[], max: number) {
  const segments: { line: string; area: string }[] = [];
  let points: { x: number; y: number }[] = [];
  for (const [i, value] of values.entries()) {
    if (value === undefined) continue;
    const y = 100 - (100 * value) / max;
    if (!points.length) points.push({ x: i, y });
    points.push({ x: i + 0.5, y });
    if (values[i + 1] !== undefined) continue;
    points.push({ x: i + 1, y });
    const line = usageLinePath(points);
    segments.push({ line, area: `${line} V100 H${points[0]!.x} Z` });
    points = [];
  }
  return segments;
}

function Trend({
  byHour,
  title,
  summary,
  description,
  days,
  series,
  format,
  counts = false,
  showCommunityPrompt = false,
}: {
  byHour: boolean;
  title: string;
  summary: string;
  description?: string;
  days: readonly string[];
  series: Series[];
  format: (v: number) => string;
  counts?: boolean;
  showCommunityPrompt?: boolean;
}) {
  const [selected, setSelected] = useState<number | null>(null);
  const index = selected === null ? null : Math.min(selected, days.length - 1);
  const values = series.flatMap((item) => item.values).filter((v) => v !== undefined);
  const peak = Math.max(0, ...values);
  const max = peak || 1;
  const ticks =
    peak === 0
      ? [0]
      : counts && peak < 2
        ? [peak, 0]
        : [peak, counts ? Math.round(peak / 2) : peak / 2, 0];
  const visible = series.filter((item) => !counts || sum(item.values) > 0);
  const detail = (i: number) =>
    series
      .map((item) => {
        const value = item.values[i];
        return item.label + " " + (value === undefined ? "–" : format(value));
      })
      .join(" · ");
  return (
    <section aria-label={title} className="space-y-2 border-t pt-4">
      <header className="flex items-baseline justify-between gap-2">
        <h4 className="text-sm font-medium">{title}</h4>
        <strong className="text-base tabular-nums">{summary}</strong>
      </header>
      <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
        {description ??
          series.map((item) => (
            <span key={item.label} className="inline-flex items-center gap-1.5">
              <span className={item.color}>
                <span className="block h-0.5 w-3 bg-current" />
              </span>
              {item.label}{" "}
              <span className="font-medium tabular-nums text-foreground">
                {format(sum(item.values))}
              </span>
            </span>
          ))}
      </div>
      {showCommunityPrompt && (
        <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1 rounded-lg bg-muted/50 px-3 py-3 text-center text-sm">
          <span>Community tasks are off. Turn them on to earn credits.</span>
          <InlineButton render={<Link to="/settings/general" hash="background-workers" />}>
            Open worker settings
          </InlineButton>
        </div>
      )}
      {showCommunityPrompt && !peak ? null : !values.length || !visible.length ? (
        <p className="rounded-lg bg-muted/40 py-6 text-center text-xs text-muted-foreground">
          {counts
            ? "No tasks recorded in this period."
            : "No measurements recorded in this period."}
        </p>
      ) : (
        <div className="pb-5 pt-4 ps-16 pe-1">
          <div className="relative h-32">
            {ticks.map((tick) => (
              <div
                key={tick}
                style={{ bottom: (100 * tick) / max + "%" }}
                className="absolute inset-x-0 border-t border-dashed"
              >
                <span className="absolute end-full me-2 -translate-y-1/2 whitespace-nowrap text-caption tabular-nums text-muted-foreground">
                  {format(tick)}
                </span>
              </div>
            ))}
            <svg
              aria-hidden="true"
              viewBox={`0 0 ${days.length} 100`}
              preserveAspectRatio="none"
              className="absolute size-full overflow-visible"
            >
              {visible.map((item) => {
                const segments = paths(item.values, max);
                return (
                  <g key={item.label} className={item.color}>
                    <path
                      d={segments.map((segment) => segment.area).join(" ")}
                      fill="currentColor"
                      fillOpacity={0.12}
                    />
                    <path
                      d={segments.map((segment) => segment.line).join(" ")}
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2}
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                );
              })}
            </svg>
            {[0, 0.25, 0.5, 0.75, 1].map((f) => (
              <span
                key={f}
                style={{ left: 100 * f + "%", transform: `translateX(-${100 * f}%)` }}
                className={`absolute top-full mt-1 whitespace-nowrap text-caption text-muted-foreground ${f === 0.25 || f === 0.75 ? "hidden sm:block" : ""}`}
              >
                {days[Math.round(f * (days.length - 1))]}
              </span>
            ))}
            <input
              type="range"
              min={0}
              max={days.length - 1}
              aria-label={title + (byHour ? " by hour" : " by day")}
              aria-valuetext={
                days[index ?? days.length - 1] + " · " + detail(index ?? days.length - 1)
              }
              className="absolute inset-0 size-full cursor-crosshair opacity-0"
              value={index ?? days.length - 1}
              onChange={(event) => setSelected(event.currentTarget.valueAsNumber)}
              onPointerMove={(event) => {
                const rect = event.currentTarget.getBoundingClientRect();
                setSelected(
                  Math.max(
                    0,
                    Math.min(
                      days.length - 1,
                      Math.floor(((event.clientX - rect.left) / rect.width) * days.length),
                    ),
                  ),
                );
              }}
              onFocus={() => setSelected(selected ?? days.length - 1)}
              onBlur={() => setSelected(null)}
              onPointerLeave={(event) => {
                if (!event.currentTarget.matches(":focus")) setSelected(null);
              }}
            />
            {index !== null && (
              <div
                className="pointer-events-none absolute inset-y-0 border-s border-foreground/50"
                style={{ left: (100 * (index + 0.5)) / days.length + "%" }}
              >
                <div
                  className={`absolute top-0 z-10 rounded-md border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-sm ${index < days.length / 2 ? "left-1" : "right-1"}`}
                >
                  <p className="font-semibold">{days[index]}</p>
                  {series.map((item) => (
                    <p
                      key={item.label}
                      className="mt-1 flex justify-between gap-3 whitespace-nowrap tabular-nums"
                    >
                      <span className={item.color}>{item.label}</span>
                      {item.values[index] === undefined ? "–" : format(item.values[index])}
                    </p>
                  ))}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
