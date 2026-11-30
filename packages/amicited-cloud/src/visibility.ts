import * as Schema from "effect/Schema";
import { EngineId, engineIds } from "@amicited/visibility/result";
import type { TrackingAnswer, TrackingEngine, TrackingRun } from "./tracking.ts";

export const VisibilityDay = Schema.Struct({
  day: Schema.String,
  shareOfVoice: Schema.NullOr(Schema.Number),
  shareOfCitation: Schema.NullOr(Schema.Number),
});
/** An engine's latest answered check of a prompt in the window. */
export const PromptEngineResult = Schema.Struct({
  engine: EngineId,
  /** The run holding the answer, for `amicited.tracking.detail`. */
  runId: Schema.String,
  day: Schema.String,
  named: Schema.Boolean,
  /** Links to the website's domain in this answer. */
  citations: Schema.Number,
  position: Schema.NullOr(Schema.Number),
});
export const PromptVisibility = Schema.Struct({
  promptId: Schema.String,
  prompt: Schema.String,
  engines: Schema.Array(PromptEngineResult),
  /** Links to the website's domain across `engines`. */
  citations: Schema.Number,
  /** The best list position across `engines`; null when no answer ranked the brand. */
  rank: Schema.NullOr(Schema.Number),
  shareOfVoice: Schema.NullOr(Schema.Number),
  /** Other brands `engines` named, most often first. AI answers carry no competitor ranks. */
  competitors: Schema.Array(Schema.String),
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
  /** The brand's average list position where an answer ranked it; lower is better. */
  position: Schema.NullOr(Schema.Number),
  previousPosition: Schema.NullOr(Schema.Number),
  /** Percent of answered prompts where some answer named the brand or cited the domain. */
  citedPromptShare: Schema.NullOr(Schema.Number),
  previousCitedPromptShare: Schema.NullOr(Schema.Number),
  days: Schema.Array(VisibilityDay),
  brands: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      share: Schema.Number,
      you: Schema.Boolean,
      /** Share of voice per entry of `days`; null on a day with no brand mentions. */
      days: Schema.Array(
        Schema.Struct({ day: Schema.String, share: Schema.NullOr(Schema.Number) }),
      ),
    }),
  ),
  /** The most cited hosts in the window, `www.` dropped. */
  domains: Schema.Array(
    Schema.Struct({ domain: Schema.String, count: Schema.Number, you: Schema.Boolean }),
  ),
  prompts: Schema.Array(PromptVisibility),
});
export type DomainVisibility = typeof DomainVisibility.Type;
export type PromptVisibility = typeof PromptVisibility.Type;

/** One app's check of a prompt on one day. */
export const PromptCheck = Schema.Struct({
  engine: EngineId,
  status: Schema.Literals(["answered", "needs_sign_in", "blocked", "failed", "budget_exhausted"]),
  named: Schema.Boolean,
  position: Schema.NullOr(Schema.Number),
  /** Links to the website's domain. */
  citations: Schema.Number,
});
const BrandDay = Schema.Struct({ day: Schema.String, share: Schema.NullOr(Schema.Number) });
/** One prompt's results over a window, measured like `DomainVisibility`. */
export const PromptDetail = Schema.Struct({
  projectId: Schema.String,
  promptId: Schema.String,
  from: Schema.String,
  to: Schema.String,
  /** Answered checks counted: the latest answer per app and day. */
  answers: Schema.Number,
  lastDay: Schema.NullOr(Schema.String),
  /** When the newest check in the window finished, answered or not. */
  lastCheckedAt: Schema.NullOr(Schema.String),
  shareOfVoice: Schema.NullOr(Schema.Number),
  position: Schema.NullOr(Schema.Number),
  /** Links to the website's domain across the answers, and how many answers had one. */
  citations: Schema.Number,
  citedAnswers: Schema.Number,
  /** Apps that answered in the window, and those where an answer named or cited the website. */
  appsAnswered: Schema.Number,
  appsCited: Schema.Number,
  /** Days with a check, oldest first; per app its latest answer, else its latest failed check. */
  days: Schema.Array(Schema.Struct({ day: Schema.String, checks: Schema.Array(PromptCheck) })),
  /** Brands the answers named, most often first; empty when no answer named any. */
  brands: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      share: Schema.Number,
      you: Schema.Boolean,
      /** Share of the day's brand mentions, per day with an answer; null with none. */
      days: Schema.Array(BrandDay),
      /** The same, counted within each app's answers. */
      engines: Schema.Array(Schema.Struct({ engine: EngineId, days: Schema.Array(BrandDay) })),
    }),
  ),
  domains: Schema.Array(
    Schema.Struct({ domain: Schema.String, count: Schema.Number, you: Schema.Boolean }),
  ),
  /** Per app: its latest answer in the window, else its latest failed check. */
  latest: Schema.Array(
    Schema.Struct({
      ...PromptCheck.fields,
      /** The run holding the full answer, for `amicited.tracking.detail`. */
      runId: Schema.String,
      day: Schema.String,
      capturedAt: Schema.NullOr(Schema.String),
      reason: Schema.NullOr(Schema.String),
      /** The answer's opening, at most `excerptLength` characters. */
      excerpt: Schema.String,
      sources: Schema.Array(Schema.Struct({ url: Schema.String, domain: Schema.String })),
    }),
  ),
});
export type PromptDetail = typeof PromptDetail.Type;
const excerptLength = 600;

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
const average = (values: readonly number[]) =>
  values.length ? Math.round((values.reduce((a, b) => a + b, 0) / values.length) * 10) / 10 : null;
const shiftDay = (day: string, days: number) => {
  const date = new Date(`${day}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
};
const ranked = (counts: Map<string, number>) =>
  [...counts.entries()].toSorted((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));

interface Tally {
  mentions: number;
  allMentions: number;
  citations: number;
  allCitations: number;
  positions: number[];
  /** Per prompt: whether any of its answers named or cited the website. */
  prompts: Map<string, boolean>;
}
interface PromptEntry {
  day: string;
  runId: string;
  answer: TrackingAnswer;
  named: boolean;
  citations: number;
  others: string[];
}
const empty = (): Tally => ({
  mentions: 0,
  allMentions: 0,
  citations: 0,
  allCitations: 0,
  positions: [],
  prompts: new Map(),
});

/** What one answer says about the website: named, the other brands, its links and those on the domain. */
function reading(answer: TrackingAnswer, brand: string, onDomain: (host: string) => boolean) {
  const named = answerNamesBrand(answer);
  const others = [...new Set(answer.competitorsMentioned)].filter(
    (name) => name.trim() && name.toLowerCase() !== brand.toLowerCase(),
  );
  const links = answer.sources
    ? answer.sources.map((s) => bare(s.domain || hostOf(s.url)))
    : answer.citations.map(hostOf);
  return { named, others, links, own: links.filter(onDomain).length };
}
const subjectOf = (subject: { brand: string; hostname: string }) => {
  const domain = bare(subject.hostname);
  return {
    brand: subject.brand.trim() || subject.hostname,
    onDomain: (host: string) => !!host && (host === domain || host.endsWith(`.${domain}`)),
  };
};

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
  const { brand, onDomain } = subjectOf(subject);
  type Entry = { day: string; runId: string; answer: TrackingAnswer };
  const latest = new Map<string, Entry>();
  const plans = new Map<string, number>();
  const record = new Map<string, Entry>();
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
      const entry = { day: run.day, runId: run.id, answer };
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
  const brandsByDay = new Map<string, Map<string, number>>();
  const domains = new Map<string, number>();
  const byPrompt = new Map<
    string,
    { mentions: number; allMentions: number; engines: Map<string, PromptEntry> }
  >();
  for (const { day, runId, answer } of latest.values()) {
    const { named, others, links, own } = reading(answer, brand, onDomain);
    const add = (tally: Tally) => {
      tally.mentions += named ? 1 : 0;
      tally.allMentions += (named ? 1 : 0) + others.length;
      tally.citations += own;
      tally.allCitations += links.length;
      if (answer.position !== null) tally.positions.push(answer.position);
      tally.prompts.set(
        answer.promptId,
        (tally.prompts.get(answer.promptId) ?? false) || named || own > 0,
      );
    };
    if (day < from) {
      add(previous);
      continue;
    }
    add(current);
    add(byDay.get(day) ?? byDay.set(day, empty()).get(day)!);
    const dayBrands = brandsByDay.get(day) ?? brandsByDay.set(day, new Map()).get(day)!;
    for (const name of named ? [brand, ...others] : others) {
      brands.set(name, (brands.get(name) ?? 0) + 1);
      dayBrands.set(name, (dayBrands.get(name) ?? 0) + 1);
    }
    for (const host of links) if (host) domains.set(host, (domains.get(host) ?? 0) + 1);
    const prompt =
      byPrompt.get(answer.promptId) ??
      byPrompt
        .set(answer.promptId, { mentions: 0, allMentions: 0, engines: new Map() })
        .get(answer.promptId)!;
    prompt.mentions += named ? 1 : 0;
    prompt.allMentions += (named ? 1 : 0) + others.length;
    const seen = prompt.engines.get(answer.engine);
    if (!seen || seen.day <= day)
      prompt.engines.set(answer.engine, { day, runId, answer, named, citations: own, others });
  }
  const sortedDays = [...byDay.entries()].toSorted(([a], [b]) => a.localeCompare(b));
  const days = sortedDays.map(([day, t]) => ({
    day,
    shareOfVoice: pct(t.mentions, t.allMentions),
    shareOfCitation: pct(t.citations, t.allCitations),
  }));
  const coverage = (t: Tally) =>
    pct([...t.prompts.values()].filter(Boolean).length, t.prompts.size);
  const prompts = [...byPrompt.entries()].map(([promptId, p]): PromptVisibility => {
    const entries = [...p.engines.values()].toSorted(
      (a, b) => engineIds.indexOf(a.answer.engine) - engineIds.indexOf(b.answer.engine),
    );
    const positions = entries.flatMap((e) =>
      e.answer.position === null ? [] : [e.answer.position],
    );
    const competitors = new Map<string, number>();
    for (const e of entries)
      for (const name of e.others) competitors.set(name, (competitors.get(name) ?? 0) + 1);
    return {
      promptId,
      prompt: entries.toSorted((a, b) => b.day.localeCompare(a.day))[0]!.answer.prompt,
      engines: entries.map((e) => ({
        engine: e.answer.engine,
        runId: e.runId,
        day: e.day,
        named: e.named,
        citations: e.citations,
        position: e.answer.position,
      })),
      citations: entries.reduce((sum, e) => sum + e.citations, 0),
      rank: positions.length ? Math.min(...positions) : null,
      shareOfVoice: pct(p.mentions, p.allMentions),
      competitors: ranked(competitors).map(([name]) => name),
    };
  });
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
    position: average(current.positions),
    previousPosition: average(previous.positions),
    citedPromptShare: coverage(current),
    previousCitedPromptShare: coverage(previous),
    days,
    brands: ranked(brands)
      .slice(0, 5)
      .map(([name, count]) => ({
        name,
        share: pct(count, current.allMentions) ?? 0,
        you: name === brand,
        days: sortedDays.map(([day, t]) => ({
          day,
          share: pct(brandsByDay.get(day)?.get(name) ?? 0, t.allMentions),
        })),
      })),
    domains: ranked(domains)
      .slice(0, 10)
      .map(([host, count]) => ({ domain: host, count, you: onDomain(host) })),
    prompts: prompts.toSorted((a, b) => a.prompt.localeCompare(b.prompt)),
  };
}

/**
 * One prompt's checks in the window, counted like `domainVisibility`: the latest answer per app
 * and day counts once, only answered checks count toward shares, and nothing measured is null.
 */
export function promptDetail(
  projectId: string,
  promptId: string,
  runs: readonly TrackingRun[],
  subject: { brand: string; hostname: string },
  today: string,
  windowDays = 30,
): PromptDetail {
  const from = shiftDay(today, 1 - windowDays);
  const { brand, onDomain } = subjectOf(subject);
  const order = (engine: TrackingAnswer["engine"]) => engineIds.indexOf(engine);
  // An answer beats a failure on the same day; otherwise the later check wins.
  const checks = new Map<string, { day: string; runId: string; answer: TrackingAnswer }>();
  let lastCheckedAt: string | null = null;
  for (const run of runs) {
    if (run.day < from || run.day > today) continue;
    for (const answer of run.answers) {
      if (answer.promptId !== promptId) continue;
      if (answer.capturedAt && (!lastCheckedAt || answer.capturedAt > lastCheckedAt))
        lastCheckedAt = answer.capturedAt;
      const key = `${run.day}|${answer.engine}`;
      const seen = checks.get(key);
      if (!seen || answer.status === "answered" || seen.answer.status !== "answered")
        checks.set(key, { day: run.day, runId: run.id, answer });
    }
  }
  const sorted = [...checks.values()].toSorted(
    (a, b) => a.day.localeCompare(b.day) || order(a.answer.engine) - order(b.answer.engine),
  );

  let mentions = 0;
  let allMentions = 0;
  let citations = 0;
  let citedAnswers = 0;
  const positions: number[] = [];
  const answeredApps = new Set<TrackingAnswer["engine"]>();
  const citedApps = new Set<TrackingAnswer["engine"]>();
  const brands = new Map<string, number>();
  /** Brand mentions per `day` and per `day|engine`, with `""` holding the total. */
  const dayBrands = new Map<string, Map<string, number>>();
  const domains = new Map<string, number>();
  const days = new Map<string, (typeof PromptCheck.Type)[]>();
  const latest = new Map<string, PromptDetail["latest"][number]>();
  const answeredLatest = new Set<TrackingAnswer["engine"]>();
  for (const { day, runId, answer } of sorted) {
    const { named, others, links, own } = reading(answer, brand, onDomain);
    const answered = answer.status === "answered";
    const check = {
      engine: answer.engine,
      status: answer.status,
      named: answered && named,
      position: answered ? answer.position : null,
      citations: answered ? own : 0,
    };
    (days.get(day) ?? days.set(day, []).get(day)!).push(check);
    if (answered || !answeredLatest.has(answer.engine)) {
      if (answered) answeredLatest.add(answer.engine);
      const sources = answer.sources
        ? answer.sources.map((s) => ({ url: s.url, domain: bare(s.domain || hostOf(s.url)) }))
        : answer.citations.map((url) => ({ url, domain: hostOf(url) }));
      latest.set(answer.engine, {
        ...check,
        runId,
        day,
        capturedAt: answer.capturedAt ?? null,
        reason: answer.reason ?? null,
        excerpt: (answer.text || answer.excerpt).slice(0, excerptLength),
        sources: [...new Map(sources.map((s) => [s.url, s])).values()],
      });
    }
    if (!answered) continue;
    mentions += named ? 1 : 0;
    allMentions += (named ? 1 : 0) + others.length;
    citations += own;
    citedAnswers += own > 0 ? 1 : 0;
    if (answer.position !== null) positions.push(answer.position);
    answeredApps.add(answer.engine);
    if (named || own > 0) citedApps.add(answer.engine);
    for (const key of [day, `${day}|${answer.engine}`]) {
      const counts = dayBrands.get(key) ?? dayBrands.set(key, new Map([["", 0]])).get(key)!;
      for (const name of named ? [brand, ...others] : others) {
        counts.set(name, (counts.get(name) ?? 0) + 1);
        counts.set("", counts.get("")! + 1);
      }
    }
    for (const name of named ? [brand, ...others] : others)
      brands.set(name, (brands.get(name) ?? 0) + 1);
    for (const host of links) if (host) domains.set(host, (domains.get(host) ?? 0) + 1);
  }
  const answeredDays = [...days.keys()].filter((day) => dayBrands.has(day));
  const shareOn = (key: string, name: string) => {
    const counts = dayBrands.get(key)!;
    return pct(counts.get(name) ?? 0, counts.get("")!);
  };
  const top = ranked(brands);
  const shown = top.slice(0, 10);
  const own = top.find(([name]) => name === brand);
  if (own && !shown.includes(own)) shown.push(own);
  return {
    projectId,
    promptId,
    from,
    to: today,
    answers: sorted.filter((c) => c.answer.status === "answered").length,
    lastDay: [...days.keys()].at(-1) ?? null,
    lastCheckedAt,
    shareOfVoice: pct(mentions, allMentions),
    position: average(positions),
    citations,
    citedAnswers,
    appsAnswered: answeredApps.size,
    appsCited: citedApps.size,
    days: [...days.entries()].map(([day, list]) => ({ day, checks: list })),
    brands: shown.map(([name, count]) => ({
      name,
      share: pct(count, allMentions) ?? 0,
      you: name === brand,
      days: answeredDays.map((day) => ({ day, share: shareOn(day, name) })),
      engines: [...answeredApps]
        .toSorted((a, b) => order(a) - order(b))
        .map((engine) => ({
          engine,
          days: answeredDays
            .filter((day) => dayBrands.has(`${day}|${engine}`))
            .map((day) => ({ day, share: shareOn(`${day}|${engine}`, name) })),
        })),
    })),
    domains: ranked(domains)
      .slice(0, 10)
      .map(([host, count]) => ({ domain: host, count, you: onDomain(host) })),
    latest: [...latest.values()].toSorted((a, b) => order(a.engine) - order(b.engine)),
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
