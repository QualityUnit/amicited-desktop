import * as Schema from "effect/Schema";
import type { TrackingAnswer, TrackingEngine, TrackingRun } from "./tracking.ts";

export const VisibilityDay = Schema.Struct({
  day: Schema.String,
  shareOfVoice: Schema.NullOr(Schema.Number),
  shareOfCitation: Schema.NullOr(Schema.Number),
});
/** One domain's AI visibility from this computer's checks, measured like the AmICited dashboard. */
export const DomainVisibility = Schema.Struct({
  projectId: Schema.String,
  /** The window's first and last local day, inclusive. */
  from: Schema.String,
  to: Schema.String,
  answers: Schema.Number,
  lastDay: Schema.NullOr(Schema.String),
  namedAnswers: Schema.optionalKey(Schema.Number),
  checked: Schema.optionalKey(Schema.Number),
  planned: Schema.optionalKey(Schema.Number),
  lastCheckDay: Schema.optionalKey(Schema.NullOr(Schema.String)),
  history: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        id: Schema.String,
        day: Schema.String,
        answers: Schema.Number,
        total: Schema.Number,
      }),
    ),
  ),
  shareOfVoice: Schema.NullOr(Schema.Number),
  previousShareOfVoice: Schema.NullOr(Schema.Number),
  shareOfCitation: Schema.NullOr(Schema.Number),
  previousShareOfCitation: Schema.NullOr(Schema.Number),
  days: Schema.Array(VisibilityDay),
  brands: Schema.Array(
    Schema.Struct({ name: Schema.String, share: Schema.Number, you: Schema.Boolean }),
  ),
});
export type DomainVisibility = typeof DomainVisibility.Type;

export const answerNamesBrand = (answer: TrackingAnswer) =>
  answer.status === "answered" && (answer.brand?.mentioned ?? answer.mentioned);

const bare = (host: string) => host.toLowerCase().replace(/^www\./, "");
const hostOf = (url: string) => {
  try {
    return bare(new URL(url).hostname);
  } catch {
    return "";
  }
};
/** A percentage with one decimal, or null when nothing was measured: no mention is not 0%. */
const pct = (part: number, whole: number) =>
  whole ? Math.round((part / whole) * 1000) / 10 : null;
const shiftDay = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};

interface Tally {
  mentions: number;
  allMentions: number;
  citations: number;
  allCitations: number;
}
const empty = (): Tally => ({ mentions: 0, allMentions: 0, citations: 0, allCitations: 0 });

/**
 * Share of voice is the brand's mentions over every brand mention; share of citation is the
 * links on the brand's domain over every cited link. The latest answer per prompt, engine and
 * day counts once, and only answered checks count.
 */
export function domainVisibility(
  projectId: string,
  runs: readonly TrackingRun[],
  subject: { brand: string; hostname: string },
  today: string,
  windowDays = 30,
): DomainVisibility {
  const from = shiftDay(today, 1 - windowDays);
  const previousFrom = shiftDay(from, -windowDays);
  const domain = bare(subject.hostname);
  const onDomain = (host: string) => !!host && (host === domain || host.endsWith(`.${domain}`));
  const brand = subject.brand.trim() || subject.hostname;
  const latest = new Map<string, { day: string; answer: TrackingAnswer }>();
  const plans = new Map<string, number>();
  const record = new Map<string, { day: string; answer: TrackingAnswer }>();
  const history = [];
  for (const run of runs) {
    if (
      run.projectId !== projectId ||
      run.status === "missed" ||
      run.day < previousFrom ||
      run.day > today
    )
      continue;
    if (run.day >= from) plans.set(run.day, Math.max(plans.get(run.day) ?? 0, run.total));
    history.push({
      id: run.id,
      day: run.day,
      answers: run.answers.filter((answer) => answer.status === "answered").length,
      total: run.total,
    });
    for (const answer of run.answers) {
      const key = JSON.stringify([run.day, answer.promptId, answer.engine]);
      const entry = { day: run.day, answer };
      const newer = (previous?: TrackingAnswer) =>
        !previous?.capturedAt || !answer.capturedAt || answer.capturedAt >= previous.capturedAt;
      if (newer(record.get(key)?.answer)) record.set(key, entry);
      // A failed rerun adds coverage evidence without erasing a collected answer.
      if (answer.status === "answered" && newer(latest.get(key)?.answer)) latest.set(key, entry);
    }
  }
  const checkedByDay = new Map<string, number>();
  for (const { day } of record.values())
    if (day >= from) checkedByDay.set(day, (checkedByDay.get(day) ?? 0) + 1);

  const current = empty();
  const previous = empty();
  const byDay = new Map<string, Tally>();
  const brands = new Map<string, number>();
  for (const { day, answer } of latest.values()) {
    const named = answerNamesBrand(answer);
    const others = [...new Set(answer.competitorsMentioned)].filter(
      (name) => name.trim() && name.toLowerCase() !== brand.toLowerCase(),
    );
    const links = answer.sources
      ? answer.sources.map((s) => s.domain || hostOf(s.url))
      : answer.citations.map(hostOf);
    const add = (tally: Tally) => {
      tally.mentions += named ? 1 : 0;
      tally.allMentions += (named ? 1 : 0) + others.length;
      tally.citations += links.filter(onDomain).length;
      tally.allCitations += links.length;
    };
    if (day < from) {
      add(previous);
      continue;
    }
    add(current);
    add(byDay.get(day) ?? byDay.set(day, empty()).get(day)!);
    if (named) brands.set(brand, (brands.get(brand) ?? 0) + 1);
    for (const name of others) brands.set(name, (brands.get(name) ?? 0) + 1);
  }
  const days = [...byDay.entries()]
    .toSorted(([a], [b]) => a.localeCompare(b))
    .map(([day, t]) => ({
      day,
      shareOfVoice: pct(t.mentions, t.allMentions),
      shareOfCitation: pct(t.citations, t.allCitations),
    }));
  return {
    projectId,
    from,
    to: today,
    answers: [...latest.values()].filter((v) => v.day >= from).length,
    lastDay: days.at(-1)?.day ?? null,
    namedAnswers: current.mentions,
    checked: [...checkedByDay.values()].reduce((sum, count) => sum + count, 0),
    planned: [...plans].reduce(
      (sum, [day, total]) => sum + Math.max(total, checkedByDay.get(day) ?? 0),
      0,
    ),
    lastCheckDay: [...plans.keys()].sort().at(-1) ?? null,
    history: history.reverse(),
    shareOfVoice: pct(current.mentions, current.allMentions),
    previousShareOfVoice: pct(previous.mentions, previous.allMentions),
    shareOfCitation: pct(current.citations, current.allCitations),
    previousShareOfCitation: pct(previous.citations, previous.allCitations),
    days,
    brands: [...brands.entries()]
      .toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        share: pct(count, current.allMentions) ?? 0,
        you: name === brand,
      })),
  };
}

export type EngineVisibility = { engine: TrackingEngine; named: number; answered: number };
export type EngineVisibilitySummary = {
  engines: readonly EngineVisibility[];
  namedEngines: number;
  checkedEngines: number;
};

export function engineVisibility(
  run: TrackingRun,
  engines: readonly TrackingEngine[],
): EngineVisibilitySummary {
  const rows = engines.map((engine) => {
    const answered = run.answers.filter((a) => a.engine === engine && a.status === "answered");
    return { engine, named: answered.filter(answerNamesBrand).length, answered: answered.length };
  });
  return {
    engines: rows,
    namedEngines: rows.filter((r) => r.named > 0).length,
    checkedEngines: rows.filter((r) => r.answered > 0).length,
  };
}

/** The newest complete run by local day with an answered check, else the newest partial one, so a
 * check in progress does not replace the last full result. On a tie the earlier entry wins, since
 * the tracking snapshot lists runs newest first. */
export function latestVisibilityRun(
  runs: readonly TrackingRun[],
  projectId: string,
): TrackingRun | undefined {
  let complete: TrackingRun | undefined;
  let partial: TrackingRun | undefined;
  for (const run of runs) {
    if (
      run.projectId !== projectId ||
      run.status === "missed" ||
      !run.answers.some((a) => a.status === "answered")
    )
      continue;
    if (run.status !== "complete") partial = !partial || run.day > partial.day ? run : partial;
    else if (!complete || run.day > complete.day) complete = run;
  }
  return complete ?? partial;
}
