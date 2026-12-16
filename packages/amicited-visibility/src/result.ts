import * as Schema from "effect/Schema";

export const engineIds = [
  "chatgpt",
  "perplexity",
  "gemini",
  "claude",
  "google",
  "google_overviews",
] as const;
export const EngineId = Schema.Literals(engineIds);
export type EngineId = typeof EngineId.Type;

/** `blocked` is a CAPTCHA or bot challenge; `logged_out` is a site that needs the user's sign-in. */
export const ResultStatus = Schema.Literals(["answered", "blocked", "logged_out", "failed"]);
export type ResultStatus = typeof ResultStatus.Type;

export const Source = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  domain: Schema.String,
  /** 1-based, in the order the answer shows its links. */
  position: Schema.Number,
});
export type Source = typeof Source.Type;

export const BrandMention = Schema.Struct({
  mentioned: Schema.Boolean,
  /** Character offsets into `text`. */
  offsets: Schema.Array(Schema.Number),
  /** Rank of the first list item that names the brand, if the answer is a list. */
  listPosition: Schema.NullOr(Schema.Number),
});
export const DomainMention = Schema.Struct({
  mentioned: Schema.Boolean,
  offsets: Schema.Array(Schema.Number),
  /** Positions of `sources` on the brand's domain. */
  citedAt: Schema.Array(Schema.Number),
});

export const OrganicResult = Schema.Struct({
  /** 1-based among organic results; ads and feature packs are not counted. */
  position: Schema.Number,
  /** The result's page, or its site's origin when Google links it only through a redirect. */
  url: Schema.String,
  title: Schema.String,
  /** Empty when Google shows no site for the result. */
  domain: Schema.String,
});
/** The search results page around an answer, for search engines. */
export const SearchResults = Schema.Struct({
  /** Whether an AI Overview was shown; `text` and `sources` are the overview. */
  overview: Schema.Boolean,
  organic: Schema.Array(OrganicResult),
  /** Organic positions on the brand's domain. */
  domainAt: Schema.Array(Schema.Number),
});

export const VisibilityResult = Schema.Struct({
  engine: EngineId,
  prompt: Schema.String,
  /** ISO timestamp of the capture. */
  capturedAt: Schema.String,
  /** ISO country the capture ran from. */
  country: Schema.String,
  status: ResultStatus,
  /** Why the result is not an answer; null exactly when answered. */
  reason: Schema.NullOr(Schema.String),
  text: Schema.String,
  sources: Schema.Array(Source),
  brand: BrandMention,
  domain: DomainMention,
  competitors: Schema.Array(Schema.String),
  /** The page's own sign-in state at capture time. */
  session: Schema.Literals(["logged_in", "logged_out", "unknown"]),
  pageUrl: Schema.NullOr(Schema.String),
  search: Schema.optionalKey(SearchResults),
  /** Whether the engine searched the web for this answer, for engines that show it. */
  webSearch: Schema.optionalKey(Schema.Boolean),
  /** The web searches the engine ran for this answer (its query fan-out), where it exposes them. */
  searchQueries: Schema.optionalKey(Schema.Array(Schema.String)),
});
export type VisibilityResult = typeof VisibilityResult.Type;

export interface RawAnswer {
  readonly text: string;
  readonly links: readonly { readonly url: string; readonly title?: string }[];
  /** For search engines: whether an AI Overview showed, and organic results in page order. */
  readonly search?: {
    readonly overview: boolean;
    readonly organic: readonly {
      readonly url: string;
      readonly title: string;
      readonly domain: string;
    }[];
  };
  readonly webSearch?: boolean;
  readonly searchQueries?: readonly string[];
}
export interface Subject {
  readonly brand: string;
  readonly domain: string;
  readonly competitors?: readonly string[] | undefined;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const wordPattern = (terms: readonly string[]) =>
  new RegExp(
    `(?<![\\p{L}\\p{N}])(?:${terms.filter(Boolean).map(escape).join("|")})(?![\\p{L}\\p{N}])`,
    "giu",
  );
const offsets = (text: string, terms: readonly string[]) =>
  terms.some(Boolean) ? [...text.matchAll(wordPattern(terms))].map((m) => m.index) : [];
const bareDomain = (host: string) => host.toLowerCase().replace(/^www\./, "");

function googleNavigation(url: URL, title: string) {
  if (url.hostname === "policies.google.com")
    return /^\/(?:privacy|terms)(?:\/|$)/.test(url.pathname);
  if (url.hostname !== "support.google.com") return false;
  return (
    /^\/(?:websearch|gemini|bard)(?:\/|$)/.test(url.pathname) &&
    /^(?:help|learn more|about (?:this result|ai overviews)|feedback|send feedback|report a problem|další informace|nápověda)?$/i.test(
      title.trim(),
    )
  );
}

/** Keeps http(s) links in order, unwraps Google redirects, drops text fragments and repeats. */
export function normalizeSources(links: RawAnswer["links"], engine?: EngineId): Source[] {
  const seen = new Set<string>();
  const sources: Source[] = [];
  for (const link of links) {
    let url: URL;
    try {
      url = new URL(link.url);
      if (/(^|\.)google\.[a-z.]+$/.test(url.hostname) && url.pathname === "/url") {
        const target = url.searchParams.get("q") ?? url.searchParams.get("url");
        if (target) url = new URL(target);
      }
    } catch {
      continue;
    }
    if (!/^https?:$/.test(url.protocol)) continue;
    if (
      (engine === "google_overviews" || engine === "gemini" || engine === "google") &&
      googleNavigation(url, link.title ?? "")
    )
      continue;
    if (url.hash.startsWith("#:~:")) url.hash = "";
    if (seen.has(url.href)) continue;
    seen.add(url.href);
    sources.push({
      url: url.href,
      title: link.title?.trim() ?? "",
      domain: bareDomain(url.hostname),
      position: sources.length + 1,
    });
  }
  return sources;
}

const listItem = /^\s*(?:(\d+)[.)]|[-*•])\s+/;
const depth = (line: string) => line.length - line.trimStart().length;
/** Rank of a list line within its own list, so feature bullets elsewhere in the answer do not count. */
function rankInList(lines: readonly string[], at: number) {
  let rank = 1;
  for (let i = at - 1; i >= 0; i--) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    const item = listItem.test(line);
    if (!item && depth(line) <= depth(lines[at]!)) break;
    if (item && depth(line) === depth(lines[at]!)) rank++;
  }
  return rank;
}
/** Finds where the brand, its domain and competitors appear in an answer. */
export function analyzeAnswer(answer: RawAnswer, subject: Subject, engine?: EngineId) {
  const text = answer.text;
  const domain = bareDomain(subject.domain);
  const sources = normalizeSources(answer.links, engine);
  const brandOffsets = offsets(text, [subject.brand]);
  const domainOffsets = offsets(text, [domain]);
  const names = [subject.brand.trim(), domain].filter(Boolean);
  const named = (line: string) =>
    names.length > 0 && new RegExp(wordPattern(names).source, "iu").test(line);
  const lines = text.split("\n");
  const listed = lines.filter((line) => listItem.test(line));
  const index = lines.findIndex((line) => listItem.test(line) && named(line));
  const numbered = index < 0 ? undefined : listItem.exec(lines[index]!)?.[1];
  const known = (subject.competitors ?? []).filter(
    (name) => name.trim() && offsets(text, [name]).length,
  );
  const guessed = listed
    .filter((line) => !named(line))
    .flatMap((line) => {
      const name =
        // A name of up to four words, then bold's end or a dash: "**Acme**: …", "Acme – …".
        /^\s*(?:\d+[.)]|[-*•])\s+(?:\*\*)?([\p{L}\p{N}][\p{L}\p{N}.&'-]*(?: [\p{L}\p{N}.&'-]+){0,3}?)(?:\*\*| [–—-] )/u
          .exec(line)?.[1]
          ?.trim();
      return name ? [name] : [];
    });
  const brand = subject.brand.trim().toLowerCase();
  const onDomain = (host: string) => host === domain || host.endsWith(`.${domain}`);
  const organic = answer.search?.organic.map((r, i) => ({
    position: i + 1,
    url: r.url,
    title: r.title.trim(),
    domain: bareDomain(r.domain),
  }));
  return {
    text,
    sources,
    brand: {
      mentioned: brandOffsets.length > 0,
      offsets: brandOffsets,
      listPosition: index < 0 ? null : numbered ? Number(numbered) : rankInList(lines, index),
    },
    domain: {
      mentioned: domainOffsets.length > 0,
      offsets: domainOffsets,
      citedAt: sources.filter((s) => onDomain(s.domain)).map((s) => s.position),
    },
    competitors: [...new Set([...known, ...guessed])].filter((n) => n.toLowerCase() !== brand),
    ...(answer.search && organic
      ? {
          search: {
            overview: answer.search.overview,
            organic,
            domainAt: organic.filter((r) => r.domain && onDomain(r.domain)).map((r) => r.position),
          },
        }
      : {}),
  };
}

/** Trimmed, case-insensitively unique search queries, in the order the engine ran them. */
export function uniqueQueries(queries: readonly unknown[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const query of queries) {
    if (typeof query !== "string") continue;
    const text = query.replace(/\s+/g, " ").trim();
    if (!text || text.length > 2000 || seen.has(text.toLowerCase())) continue;
    seen.add(text.toLowerCase());
    out.push(text);
  }
  return out.slice(0, 100);
}

export interface ResultBase {
  readonly engine: EngineId;
  readonly prompt: string;
  readonly capturedAt: string;
  readonly country: string;
  readonly session?: VisibilityResult["session"];
  readonly pageUrl?: string | null;
}
const empty = {
  text: "",
  sources: [],
  brand: { mentioned: false, offsets: [], listPosition: null },
  domain: { mentioned: false, offsets: [], citedAt: [] },
  competitors: [],
};
/** The only constructors for results, so every result satisfies the model's invariants. */
export function answeredResult(
  base: ResultBase,
  answer: RawAnswer,
  subject: Subject,
): VisibilityResult {
  return {
    engine: base.engine,
    prompt: base.prompt,
    capturedAt: base.capturedAt,
    country: base.country,
    session: base.session ?? "unknown",
    pageUrl: base.pageUrl ?? null,
    status: "answered",
    reason: null,
    ...analyzeAnswer(answer, subject, base.engine),
    ...(answer.webSearch === undefined ? {} : { webSearch: answer.webSearch }),
    ...(answer.searchQueries?.length ? { searchQueries: uniqueQueries(answer.searchQueries) } : {}),
  };
}
export function unansweredResult(
  base: ResultBase,
  status: Exclude<ResultStatus, "answered">,
  reason: string,
): VisibilityResult {
  return {
    engine: base.engine,
    prompt: base.prompt,
    capturedAt: base.capturedAt,
    country: base.country,
    session: base.session ?? (status === "logged_out" ? "logged_out" : "unknown"),
    pageUrl: base.pageUrl ?? null,
    status,
    reason: reason.trim() || "The answer could not be collected.",
    ...empty,
  };
}
