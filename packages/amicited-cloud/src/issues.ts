import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";

export const IssueKind = Schema.Literals(["connect", "fix"]);
export type IssueKind = typeof IssueKind.Type;
export const IssuePriority = Schema.Literals(["high", "medium", "low"]);
export type IssuePriority = typeof IssuePriority.Type;
export const IssueEffort = Schema.Literals(["small", "medium", "large"]);
export type IssueEffort = typeof IssueEffort.Type;
/** In progress and review are read from the linked thread, so only these are stored. */
export const IssueStatus = Schema.Literals(["open", "done", "dismissed"]);
export type IssueStatus = typeof IssueStatus.Type;
/** Who closed it; `audit` means a later audit no longer found the problem. */
export const IssueResolution = Schema.Literals(["user", "agent", "audit", "settled"]);
export type IssueResolution = typeof IssueResolution.Type;

export const IssueEvidence = Schema.Struct({
  affectedPromptCount: Schema.Number,
  questions: Schema.Array(Schema.String),
  destination: Schema.String,
});
const RecheckVerdict = Schema.Literals(["present", "clear", "unknown"]);

export const Issue = Schema.Struct({
  lastRecheck: Schema.optionalKey(
    Schema.Struct({
      at: Schema.String,
      verdict: RecheckVerdict,
    }),
  ),
  evidence: Schema.optionalKey(IssueEvidence),
  id: Schema.String,
  projectId: Schema.String,
  fingerprint: Schema.String,
  kind: IssueKind,
  title: Schema.String,
  body: Schema.String,
  report: Schema.String,
  priority: IssuePriority,
  effort: Schema.NullOr(IssueEffort),
  status: IssueStatus,
  resolution: Schema.NullOr(IssueResolution),
  threadId: Schema.NullOr(Schema.String),
  firstSeenAt: Schema.String,
  lastSeenAt: Schema.String,
  resolvedAt: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type Issue = typeof Issue.Type;

export const IssueAudit = Schema.Struct({
  projectId: Schema.String,
  taskId: Schema.String,
  enabled: Schema.Boolean,
  timeOfDay: Schema.String,
  instructions: Schema.String,
  threadId: Schema.NullOr(Schema.String),
  nextRunAt: Schema.NullOr(Schema.String),
  lastRunAt: Schema.NullOr(Schema.String),
  lastRunStatus: Schema.String,
  lastRunError: Schema.NullOr(Schema.String),
});
export type IssueAudit = typeof IssueAudit.Type;

const AuditFinding = Schema.Struct({
  title: Schema.String,
  status: Schema.Literals(["pass", "warn", "fail", "unknown"]),
  why: Schema.String,
  fix: Schema.String,
});
const AuditOutput = Schema.Struct({
  status: Schema.Literals(["checked", "partial", "could_not_check"]),
  groups: Schema.Array(
    Schema.Struct({
      name: Schema.String,
      result: Schema.Struct({ findings: Schema.Array(AuditFinding) }),
    }),
  ),
});
const decodeAudit = Schema.decodeUnknownOption(AuditOutput);

export const LocalAudit = Schema.Struct({
  projectId: Schema.String,
  hostname: Schema.String,
  checkedAt: Schema.String,
  result: Schema.Record(Schema.String, Schema.Unknown),
});
export type LocalAudit = typeof LocalAudit.Type;

export function auditFindings(output: unknown) {
  const audit = decodeAudit(output);
  if (audit._tag === "None" || audit.value.status === "could_not_check") return null;
  return audit.value.groups.flatMap(({ name, result }) => {
    const findings = [...result.findings];
    const confirmed =
      name === "AI crawler access" && findings.some((item) => item.title === "GPTBot")
        ? "Publish robots.txt"
        : findings.some((item) => item.title === "Sitemap pages")
          ? "Publish a sitemap"
          : undefined;
    if (confirmed) findings.push({ title: confirmed, status: "pass", why: "", fix: "" });
    return findings.map((finding) => {
      const check =
        {
          // Every headline variant keeps the fingerprint saved issues already use.
          "Page title is descriptive": "Write a descriptive page title",
          "Add a page title": "Write a descriptive page title",
          "Lengthen the page title": "Write a descriptive page title",
          "Shorten the page title": "Write a descriptive page title",
          "Search description is useful": "Add a search description",
          "Lengthen the search description": "Add a search description",
          "Shorten the search description": "Add a search description",
          "Publish /llms.txt": "/llms.txt",
          "Publish /llms-full.txt": "/llms-full.txt",
        }[finding.title] ?? finding.title;
      return { ...finding, group: name, fingerprint: `local-audit:${name}:${check}` };
    });
  });
}

export function auditFindingVerdict(
  findings: NonNullable<ReturnType<typeof auditFindings>>,
  fingerprint: string,
) {
  const matches = findings.filter((finding) => finding.fingerprint === fingerprint);
  if (matches.some((finding) => finding.status === "fail" || finding.status === "warn"))
    return "present";
  if (matches.length && matches.every((finding) => finding.status === "pass")) return "clear";
  return "unknown";
}

export const IssuesSnapshot = Schema.Struct({
  issues: Schema.Array(Issue),
  audits: Schema.Array(IssueAudit),
  localAudits: Schema.optionalKey(Schema.Array(LocalAudit)),
});
export type IssuesSnapshot = typeof IssuesSnapshot.Type;

export class IssueFailure extends Schema.TaggedError<IssueFailure>()("IssueFailure", {
  message: Schema.String,
}) {}

const TimeOfDay = Schema.String.check(Schema.isPattern(/^([01]?\d|2[0-3]):[0-5]\d$/));

export const issueRpcs = [
  Rpc.make("amicited.issues.subscribe", {
    success: IssuesSnapshot,
    error: IssueFailure,
    stream: true,
  }),
  Rpc.make("amicited.issues.update", {
    payload: {
      id: Schema.String,
      status: Schema.optionalKey(IssueStatus),
      threadId: Schema.optionalKey(Schema.NullOr(Schema.String)),
    },
    success: Issue,
    error: IssueFailure,
  }),
  Rpc.make("amicited.issues.configureAudit", {
    payload: {
      projectId: Schema.String,
      enabled: Schema.Boolean,
      timeOfDay: Schema.optionalKey(TimeOfDay),
      instructions: Schema.optionalKey(Schema.String),
    },
    success: IssueAudit,
    error: IssueFailure,
  }),
  Rpc.make("amicited.issues.localAudit", {
    payload: { projectId: Schema.String, issueId: Schema.optionalKey(Schema.String) },
    success: Schema.Struct({
      audit: LocalAudit,
      verdict: RecheckVerdict,
    }),
    error: IssueFailure,
  }),
  Rpc.make("amicited.issues.addFinding", {
    payload: { projectId: Schema.String, fingerprint: Schema.String, auditId: Schema.String },
    success: Issue,
    error: IssueFailure,
  }),
  Rpc.make("amicited.issues.runAudit", {
    payload: { projectId: Schema.String },
    success: IssueAudit,
    error: IssueFailure,
  }),
] as const;

const priorityRank: Record<IssuePriority, number> = { high: 0, medium: 1, low: 2 };

/** Connect issues first, as an unconnected report hides every problem it would find. */
export function compareIssues(a: Issue, b: Issue): number {
  if (a.kind !== b.kind) return a.kind === "connect" ? -1 : 1;
  const priority = priorityRank[a.priority] - priorityRank[b.priority];
  if (priority !== 0) return priority;
  return a.firstSeenAt < b.firstSeenAt ? -1 : a.firstSeenAt > b.firstSeenAt ? 1 : 0;
}

export function issuePrompt(issue: Pick<Issue, "title" | "body" | "report" | "kind">): string {
  const ask =
    issue.kind === "connect"
      ? "Help me connect this report in AmICited. Explain the steps and do what you can for me."
      : "Fix this issue on my website. Check the current state first, make the changes, and tell me what to review.";
  return [
    ask,
    "",
    `Issue: ${issue.title}`,
    `Found in: ${issue.report}`,
    "",
    issue.body,
    "",
    "Use Markdown headings ‘Affected page’ and ‘Visitor-facing change’ in the final reply. Give the page URL or path and a short summary in plain language. If a local preview is available, give its page URL. Report local edits, saved CMS drafts, or live verification only when you have evidence. If site files are unavailable, use separate headings ‘Copy-ready content’ and ‘CMS steps’. Do not publish.",
  ].join("\n");
}

/** The first message of the Dashboard's "Analyze with agent" chat. */
export function analyzeVisibilityPrompt(hostname: string): string {
  return [
    `Analyze the AI visibility of ${hostname} and file Issues for what to change on the website.`,
    "",
    "The data is this computer's daily answers from AI apps to the website's tracked prompts. Read it with amicited_tracking (action results), and read the existing Issues with issues_list (status all).",
    "",
    "Look at:",
    `- prompts where ${hostname} is not cited or ranks low`,
    "- the domains the answers cite instead",
    "- the competitors the answers name",
    "",
    'Then file three to five concrete Issues with issue_upsert (kind fix, report "AI visibility", fingerprint starting with ai-visibility:). Each one is a change to the website\'s content, with the evidence from the data: the prompts, AI apps, and cited domains or competitors it rests on. Skip anything an existing Issue already covers.',
    "",
    "Use only numbers that are in the data; do not estimate or invent any. Do not change the website yet. End with a short list of the Issues you filed.",
  ].join("\n");
}
