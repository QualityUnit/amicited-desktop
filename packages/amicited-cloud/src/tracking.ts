import { timezoneCountries } from "./timezoneCountries.ts";
import { engines } from "@amicited/visibility/engines";
import { EngineId, engineIds, type VisibilityResult } from "@amicited/visibility/result";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { type ConnectionsSnapshot, VerificationStep } from "./connectionsRpc.ts";
import type { ExtractedBrand } from "./localResults.ts";
export const TrackingEngine = EngineId;
export type TrackingEngine = typeof TrackingEngine.Type;
export function engineLabel(engine: TrackingEngine) {
  return engines[engine].label;
}
export function trackingBrowserThread(projectId: string) {
  return `amicited-visibility:${projectId}`;
}
export function engineConnection(engine: TrackingEngine) {
  return engines[engine].site;
}
/** Whether tracking this engine waits for the user to connect its site. */
export function engineNeedsConnect(engine: TrackingEngine) {
  return engines[engine].requiresLogin;
}
/** Keep the legacy Google AI Mode id readable in history. New checks run only in the cloud. */
const unsupportedEngines: readonly TrackingEngine[] = ["google"];
/** The AI apps AmICited offers and tracks, in order; saved configs drop the rest when read. */
export const supportedEngines: readonly TrackingEngine[] = engineIds.filter(
  (engine) => !unsupportedEngines.includes(engine),
);
export function isSupportedEngine(engine: TrackingEngine) {
  return supportedEngines.includes(engine);
}
/** Engines that answer signed out are on by default; the rest need their site connected or the app verified. */
export function availableEngines(
  connections: readonly {
    readonly id: string;
    readonly status: string;
    readonly verifications?:
      | { readonly [E in TrackingEngine]?: { readonly status: string } | undefined }
      | undefined;
  }[],
): TrackingEngine[] {
  return supportedEngines.filter((engine) => {
    if (!engineNeedsConnect(engine)) return true;
    const row = connections.find((c) => c.id === engineConnection(engine));
    return (
      row?.status === "connected" ||
      (row?.status === "not_set_up" && row.verifications?.[engine]?.status === "passed")
    );
  });
}
export class TrackingFailure extends Schema.TaggedError<TrackingFailure>()("TrackingFailure", {
  message: Schema.String,
}) {}
export const TrackedPrompt = Schema.Struct({
  id: Schema.String,
  text: Schema.String,
  enabled: Schema.Boolean,
  created: Schema.String,
  /** The prompt's id in the AmICited workspace, once an upload or the cloud's list named it. */
  cloudId: Schema.optionalKey(Schema.String),
});
export const TrackingConfig = Schema.Struct({
  threadId: Schema.optionalKey(Schema.String),
  projectId: Schema.String,
  country: Schema.String,
  time: Schema.String.check(Schema.isPattern(/^([01]\d|2[0-3]):[0-5]\d$/)),
  engines: Schema.Array(TrackingEngine),
  prompts: Schema.Array(TrackedPrompt),
});
export type TrackingConfig = typeof TrackingConfig.Type;
/**
 * How one ask of a run ended. The answer itself goes to AmICited and is read there; this
 * keeps only what the run's progress, its Issues and the next run need.
 */
export const TrackingAnswer = Schema.Struct({
  promptId: Schema.String,
  prompt: Schema.String,
  engine: TrackingEngine,
  status: Schema.Literals(["answered", "needs_sign_in", "blocked", "failed", "budget_exhausted"]),
  /** The tracked brand or its domain is named in the answer. */
  mentioned: Schema.Boolean,
  /** The brand's rank among the brands the answer names, 1 = first. */
  position: Schema.NullOr(Schema.Number),
  /** The tracked domain is among the answer's sources. */
  cited: Schema.optionalKey(Schema.Boolean),
  /** Other brands the answer offers, in its order. */
  competitorsMentioned: Schema.Array(Schema.String),
  reason: Schema.optionalKey(Schema.String),
  capturedAt: Schema.optionalKey(Schema.String),
  country: Schema.optionalKey(Schema.String),
  /** Which browser captured the answer: the user's own, or the AmICited browser. */
  browser: Schema.optionalKey(Schema.String),
});
export type TrackingAnswer = typeof TrackingAnswer.Type;
/** Passing a verification can clear a challenge even when the app works signed out. */
export function recoveryToken(answer: TrackingAnswer, rows: ConnectionsSnapshot["connections"]) {
  const site = engineConnection(answer.engine);
  const row = rows.find((r) => r.id === site);
  const check = row?.verifications?.[answer.engine];
  const verified = check?.status === "passed" ? check.finishedAt : undefined;
  const connected = row?.status === "connected" ? row.reconnectedAt : undefined;
  const stamp = verified && (!connected || verified > connected) ? verified : connected;
  return stamp && (!answer.capturedAt || stamp > answer.capturedAt)
    ? `${site}:${stamp}`
    : undefined;
}

/** The ask a running check is on. Live only: never persisted, absent between asks. */
export const TrackingCurrentAsk = Schema.Struct({
  promptId: Schema.String,
  engine: TrackingEngine,
  /** The same steps AI app verification shows. */
  step: VerificationStep,
  /** When this ask started, ISO. */
  startedAt: Schema.String,
});
export type TrackingCurrentAsk = typeof TrackingCurrentAsk.Type;
export const TrackingRun = Schema.Struct({
  id: Schema.String,
  current: Schema.optionalKey(TrackingCurrentAsk),
  /** Started with Run and watch, so its asks show in a live page; other runs use hidden windows. */
  watched: Schema.optionalKey(Schema.Boolean),
  engines: Schema.optionalKey(Schema.Array(TrackingEngine)),
  fixes: Schema.optionalKey(Schema.Array(Schema.String)),
  fixesSource: Schema.optionalKey(Schema.Literals(["assistant", "template"])),
  fixesLabel: Schema.optionalKey(Schema.String),
  reconnectAttempts: Schema.optionalKey(Schema.Array(Schema.String)),
  configKey: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
  outcome: Schema.optionalKey(Schema.Literals(["ok", "partial", "failed"])),
  answered: Schema.optionalKey(Schema.Number),
  visibility: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  projectId: Schema.String,
  day: Schema.String,
  status: Schema.Literals(["running", "complete", "missed", "interrupted", "stopped"]),
  total: Schema.Number,
  answers: Schema.Array(TrackingAnswer),
});
export type TrackingRun = typeof TrackingRun.Type;
export const TrackingUsage = Schema.Struct({
  configured: Schema.optionalKey(Schema.Number),
  askedToday: Schema.optionalKey(Schema.Number),
  consumed: Schema.optionalKey(Schema.Number),
  used: Schema.Number,
  limit: Schema.Number,
  domains: Schema.Array(
    Schema.Struct({
      projectId: Schema.String,
      hostname: Schema.String,
      workspaceId: Schema.String,
      count: Schema.Number,
    }),
  ),
});
export type TrackingUsage = typeof TrackingUsage.Type;
/** Whether a domain's local answers reached its AmICited workspace. */
export const TrackingSync = Schema.Struct({
  projectId: Schema.String,
  state: Schema.Literals([
    "synced",
    "pending",
    "not_linked",
    "signed_out",
    "no_plan",
    "no_credits",
    "no_edit_rights",
    "domain_missing",
    "unsupported",
    "rate_limited",
    "offline",
    "error",
  ]),
  message: Schema.String,
  visibleAnswerAt: Schema.optionalKey(Schema.String),
  lastSyncedAt: Schema.NullOr(Schema.String),
  pending: Schema.Number,
  /** Answers the cloud refused for good, such as a prompt over the plan's cap. */
  skipped: Schema.Number,
  /** Prompts the workspace's plan has no room for, so the dashboard never shows them. */
  overLimit: Schema.optionalKey(Schema.Number),
});
export type TrackingSync = typeof TrackingSync.Type;
export const TrackingSnapshot = Schema.Struct({
  sync: Schema.optionalKey(Schema.Array(TrackingSync)),
  dismissals: Schema.optionalKey(Schema.Array(Schema.String)),
  country: Schema.String,
  configs: Schema.Array(TrackingConfig),
  runs: Schema.Array(TrackingRun),
  usage: TrackingUsage,
});
export type TrackingSnapshot = typeof TrackingSnapshot.Type;
export const SaveTrackingResult = Schema.Union([
  Schema.Struct({ status: Schema.Literal("saved") }),
  Schema.Struct({ status: Schema.Literal("limit_reached"), usage: TrackingUsage }),
  Schema.Struct({ status: Schema.Literal("cloud") }),
]);
export type SaveTrackingResult = typeof SaveTrackingResult.Type;
export const trackingRpcs = [
  Rpc.make("amicited.tracking.subscribe", {
    success: TrackingSnapshot,
    error: TrackingFailure,
    stream: true,
  }),
  Rpc.make("amicited.tracking.detail", {
    payload: {
      runId: Schema.optionalKey(Schema.String),
      threadId: Schema.optionalKey(Schema.String),
    },
    success: Schema.NullOr(TrackingRun),
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.save", {
    payload: { config: TrackingConfig, replacePromptId: Schema.optionalKey(Schema.String) },
    success: SaveTrackingResult,
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.suggest", {
    payload: {
      projectId: Schema.String,
      category: Schema.optionalKey(Schema.String),
      /** The page to read; the website's home page by default. */
      url: Schema.optionalKey(Schema.String),
      /** Prompts already tracked or suggested, left out of the result. */
      avoid: Schema.optionalKey(Schema.Array(Schema.String)),
    },
    success: Schema.Array(Schema.String),
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.reportIssue", {
    payload: { runId: Schema.String },
    /** The Issue id; the same run always files the same Issue. */
    success: Schema.String,
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.dismiss", {
    payload: { key: Schema.String, mode: Schema.Literals(["later", "dismiss", "restore"]) },
    success: Schema.Void,
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.checkMissing", {
    payload: { runId: Schema.String },
    success: Schema.String,
    error: TrackingFailure,
  }),
  Rpc.make("amicited.tracking.run", {
    payload: {
      projectId: Schema.String,
      threadId: Schema.optionalKey(Schema.String),
      stop: Schema.optionalKey(Schema.Boolean),
      watch: Schema.optionalKey(Schema.Boolean),
    },
    success: Schema.String,
    error: TrackingFailure,
  }),
];
export function detectCountry(
  locale = Intl.DateTimeFormat().resolvedOptions().locale,
  timezone = Intl.DateTimeFormat().resolvedOptions().timeZone,
) {
  void locale;
  return timezoneCountries[timezone] ?? "ZZ";
}
const statuses = {
  answered: "answered",
  logged_out: "needs_sign_in",
  blocked: "blocked",
  failed: "failed",
} as const;
/**
 * How an engine result ended, for the run. `brands` is the model's reading of the answer;
 * without one the brand counts as named only where its name or domain appears.
 */
export function trackingAnswer(
  promptId: string,
  result: VisibilityResult,
  browser?: string,
  brands?: readonly ExtractedBrand[] | null,
): TrackingAnswer {
  const tracked = brands?.findIndex((b) => b.tracked) ?? -1;
  return {
    promptId,
    prompt: result.prompt,
    engine: result.engine,
    status: statuses[result.status],
    mentioned: tracked >= 0 || result.brand.mentioned || result.domain.mentioned,
    position: tracked >= 0 ? tracked + 1 : brands ? null : result.brand.listPosition,
    cited: result.domain.citedAt.length > 0,
    competitorsMentioned: (brands ?? []).filter((b) => !b.tracked).map((b) => b.name),
    ...(result.reason ? { reason: result.reason } : {}),
    capturedAt: result.capturedAt,
    country: result.country,
    ...(browser ? { browser } : {}),
  };
}
export function trackingFindings(
  answers: readonly TrackingAnswer[],
  previous: readonly TrackingAnswer[],
) {
  const findings = answers.flatMap<{
    questions: string[];
    fingerprint: string;
    report: string;
    effort: "small";
    kind: "connect" | "fix";
    priority: "high" | "medium";
    title: string;
    body: string;
  }>((a) => {
    const old = previous.find((p) => p.promptId === a.promptId && p.engine === a.engine);
    const base = {
      questions: [a.prompt],
      fingerprint: `tracking:${a.engine}:${old?.mentioned ? "dropped" : "competitor"}`,
      report: "AI visibility",
      effort: "small" as const,
    };
    if (a.status === "needs_sign_in" || a.status === "blocked") {
      const connection = engineConnection(a.engine);
      const labels: Record<string, string> = {
        google: "Google",
        chatgpt: "ChatGPT",
        claude: "Claude",
        perplexity: "Perplexity",
      };
      const label = labels[connection] ?? connection;
      return [
        {
          ...base,
          kind: "connect" as const,
          priority: "high" as const,
          fingerprint: `tracking:connection:${connection}`,
          title:
            a.status === "blocked"
              ? `${label} asks you to complete a CAPTCHA`
              : `${label} needs your sign-in`,
          body: a.prompt,
        },
      ];
    }
    if (a.status !== "answered" || a.mentioned) return [];
    if (!old?.mentioned && !a.competitorsMentioned.length) return [];
    return [
      {
        ...base,
        kind: "fix" as const,
        priority: old?.mentioned ? ("high" as const) : ("medium" as const),
        title: old?.mentioned
          ? `Visibility dropped on ${engineLabel(a.engine)}`
          : `${engineLabel(a.engine)} recommends ${a.competitorsMentioned[0]} instead`,
        body: a.prompt,
      },
    ];
  });
  const groups = new Map<string, (typeof findings)[number]>();
  for (const finding of findings) {
    const group = groups.get(finding.fingerprint);
    if (group) group.questions.push(...finding.questions);
    else groups.set(finding.fingerprint, { ...finding });
  }
  return [...groups.values()].map((f) => {
    const questions = [...new Set(f.questions)];
    return {
      ...f,
      questions,
      affectedPromptCount: questions.length,
      body: `${questions.length} affected prompts:\n${questions.join("\n")}`,
    };
  });
}
