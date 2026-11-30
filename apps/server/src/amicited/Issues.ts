import * as MarketingTools from "@amicited/tools/service";
import type { Domain } from "@amicited/cloud-client/domains";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import {
  Issue,
  LocalAudit,
  auditFindings,
  auditFindingVerdict,
  IssueEvidence,
  type IssueAudit,
  IssueFailure,
  type IssueEffort,
  type IssueKind,
  type IssuePriority,
  type IssueResolution,
  type IssueStatus,
  type IssuesSnapshot,
} from "@amicited/cloud-client/issues";
import {
  ProjectId,
  ScheduledTaskId,
  type ModelSelection,
  type ScheduledTask,
  type ThreadId,
} from "@t3tools/contracts";
import * as NodeSqliteClient from "@t3tools/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schedule from "effect/Schedule";
import * as Semaphore from "effect/Semaphore";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import * as EventSink from "../orchestration-v2/EventSink.ts";
import * as ProjectService from "../project/ProjectService.ts";
import * as ProviderInstanceRegistry from "../provider/ProviderInstanceRegistry.ts";
import type { ProviderInstance } from "@t3tools/provider-core/server/driver";
import * as ScheduledTasks from "../scheduledTasks/ScheduledTaskService.ts";
import { forkParked } from "../serverActivation.ts";
import * as ServerSettings from "../serverSettings.ts";
import { AmicitedCloud } from "./Cloud.ts";

export interface IssueUpsert {
  readonly evidence?: typeof IssueEvidence.Type;
  readonly fingerprint: string;
  readonly kind: IssueKind;
  readonly title: string;
  readonly body: string;
  readonly report: string;
  readonly priority: IssuePriority;
  readonly effort?: IssueEffort | null | undefined;
}

export interface IssueUpdate {
  readonly id: string;
  readonly status?: IssueStatus | undefined;
  readonly resolution?: IssueResolution | undefined;
  readonly threadId?: string | null | undefined;
}

export interface AuditConfig {
  readonly projectId: string;
  readonly enabled: boolean;
  readonly timeOfDay?: string | undefined;
  readonly instructions?: string | undefined;
}

export class AmicitedIssues extends Context.Service<
  AmicitedIssues,
  {
    readonly snapshot: () => Effect.Effect<IssuesSnapshot, IssueFailure>;
    readonly subscribe: (scoped?: boolean) => Stream.Stream<IssuesSnapshot, IssueFailure>;
    readonly canonicalProject: (projectId: string) => Effect.Effect<string, IssueFailure>;
    readonly localAudit: (input: { projectId: string; issueId?: string }) => Effect.Effect<
      {
        audit: LocalAudit;
        verdict: ReturnType<typeof auditFindingVerdict>;
      },
      IssueFailure
    >;
    readonly addFinding: (input: {
      projectId: string;
      fingerprint: string;
      auditId: string;
    }) => Effect.Effect<Issue, IssueFailure>;
    readonly updateScoped: (input: IssueUpdate) => Effect.Effect<Issue, IssueFailure>;
    readonly list: (
      projectId: string,
      status: IssueStatus | "all",
    ) => Effect.Effect<ReadonlyArray<Issue>, IssueFailure>;
    readonly forThread: (threadId: string) => Effect.Effect<Issue | null, IssueFailure>;
    readonly upsert: (projectId: string, input: IssueUpsert) => Effect.Effect<Issue, IssueFailure>;
    readonly update: (input: IssueUpdate) => Effect.Effect<Issue, IssueFailure>;
    readonly completeSettledIssues: (threadId?: ThreadId) => Effect.Effect<void, IssueFailure>;
    readonly configureAuditScoped: (input: AuditConfig) => Effect.Effect<IssueAudit, IssueFailure>;
    readonly runAuditScoped: (projectId: string) => Effect.Effect<IssueAudit, IssueFailure>;
    readonly configureAudit: (input: AuditConfig) => Effect.Effect<IssueAudit, IssueFailure>;
    readonly runAudit: (projectId: string) => Effect.Effect<IssueAudit, IssueFailure>;
    /** Starts the daily audit for a connected domain that never had one; a turned-off audit stays off. */
    readonly ensureAudit: (projectId: string) => Effect.Effect<void, IssueFailure>;
    /** Audit threads may use every non-destructive AmICited tool without asking. */
    readonly isAuditThread: (threadId: string) => Effect.Effect<boolean, IssueFailure>;
    /** Turns the daily audit on when a domain connects and off when it disconnects. */
    readonly setConnected: (
      projectId: string,
      connected: boolean,
    ) => Effect.Effect<void, IssueFailure>;
    readonly forgetProject: (projectId: string) => Effect.Effect<void, IssueFailure>;
  }
>()("t3/amicited/Issues/AmicitedIssues") {}

const DEFAULT_AUDIT_TIME = "06:00";

// AmICited tables keep their own migration list so upstream migration ids never collide with ours.
const migrations: ReadonlyArray<
  readonly [number, string, (sql: SqlClient.SqlClient) => Effect.Effect<unknown, SqlError.SqlError>]
> = [
  [
    1,
    "Issues",
    (sql) =>
      Effect.all([
        sql`
          CREATE TABLE IF NOT EXISTS amicited_issues (
            issue_id TEXT PRIMARY KEY,
            project_id TEXT NOT NULL,
            fingerprint TEXT NOT NULL,
            kind TEXT NOT NULL,
            title TEXT NOT NULL,
            body TEXT NOT NULL,
            report TEXT NOT NULL,
            priority TEXT NOT NULL,
            effort TEXT,
            status TEXT NOT NULL,
            resolution TEXT,
            thread_id TEXT,
            first_seen_at TEXT NOT NULL,
            last_seen_at TEXT NOT NULL,
            resolved_at TEXT,
            updated_at TEXT NOT NULL,
            UNIQUE (project_id, fingerprint)
          )
        `,
        sql`CREATE INDEX IF NOT EXISTS amicited_issues_thread ON amicited_issues (thread_id)`,
        sql`
          CREATE TABLE IF NOT EXISTS amicited_issue_audits (
            project_id TEXT PRIMARY KEY,
            task_id TEXT NOT NULL,
            instructions TEXT NOT NULL DEFAULT ''
          )
        `,
      ]),
  ],
  [
    2,
    "Audit model",
    // 0 marks audits saved before they had their own model; startup moves those once.
    (sql) => sql`ALTER TABLE amicited_issue_audits ADD COLUMN model_set INTEGER NOT NULL DEFAULT 0`,
  ],
  [3, "Issue evidence", (sql) => sql`ALTER TABLE amicited_issues ADD COLUMN evidence TEXT`],
  [
    4,
    "Local site audits",
    (sql) => sql`
    CREATE TABLE amicited_local_audits (
      project_id TEXT PRIMARY KEY,
      audit_json TEXT NOT NULL
    )
  `,
  ],
  [
    5,
    "Local issue rechecks",
    (sql) =>
      Effect.all([
        sql`ALTER TABLE amicited_issues ADD COLUMN rechecked_at TEXT`,
        sql`ALTER TABLE amicited_issues ADD COLUMN recheck_verdict TEXT`,
      ]),
  ],
];

// Audits read every report and rank the fixes, so they need a flagship model, never a fast one.
const AUDIT_MODELS: Partial<Record<string, ModelSelection["model"]>> = {
  claudeAgent: "claude-opus-5-5",
  codex: "gpt-6.1-sol",
};
const AUDIT_EFFORT_OPTION: Partial<Record<string, string>> = {
  claudeAgent: "effort",
  codex: "reasoningEffort",
};

function auditModelFor(
  instanceId: ModelSelection["instanceId"],
  driverKind: string,
): ModelSelection | undefined {
  const model = AUDIT_MODELS[driverKind];
  const effort = AUDIT_EFFORT_OPTION[driverKind];
  if (!model || !effort) return undefined;
  return { instanceId, model, options: [{ id: effort, value: "high" }] };
}

interface IssueRow {
  readonly evidence: string | null;
  readonly issue_id: string;
  readonly rechecked_at: string | null;
  readonly recheck_verdict: string | null;
  readonly project_id: string;
  readonly fingerprint: string;
  readonly kind: string;
  readonly title: string;
  readonly body: string;
  readonly report: string;
  readonly priority: string;
  readonly effort: string | null;
  readonly status: string;
  readonly resolution: string | null;
  readonly thread_id: string | null;
  readonly first_seen_at: string;
  readonly last_seen_at: string;
  readonly resolved_at: string | null;
  readonly updated_at: string;
}

interface AuditRow {
  readonly project_id: string;
  readonly task_id: string;
  readonly instructions: string;
  readonly model_set: number;
}

function canonicalIssue(issue: Issue, domains: readonly Domain[]) {
  const domain = domainByProject(domains, issue.projectId);
  return domain && domain.projectId !== issue.projectId
    ? { ...issue, projectId: domain.projectId }
    : issue;
}

const encodeProjectAliases = Schema.encodeEffect(
  Schema.fromJsonString(Schema.Array(Schema.Tuple([Schema.String, Schema.String]))),
);
const decodeEvidence = Schema.decodeEffect(Schema.fromJsonString(IssueEvidence));
const encodeEvidence = Schema.encodeEffect(Schema.fromJsonString(IssueEvidence));
const decodeIssue = Schema.decodeUnknownEffect(Issue);
const toIssue = Effect.fn("AmicitedIssues.toIssue")(function* (row: IssueRow) {
  const evidence = row.evidence ? yield* decodeEvidence(row.evidence) : undefined;
  return yield* decodeIssue({
    ...(evidence ? { evidence } : {}),
    ...(row.rechecked_at && row.recheck_verdict
      ? { lastRecheck: { at: row.rechecked_at, verdict: row.recheck_verdict } }
      : {}),
    id: row.issue_id,
    projectId: row.project_id,
    fingerprint: row.fingerprint,
    kind: row.kind,
    title: row.title,
    body: row.body,
    report: row.report,
    priority: row.priority,
    effort: row.effort,
    status: row.status,
    resolution: row.resolution,
    threadId: row.thread_id,
    firstSeenAt: row.first_seen_at,
    lastSeenAt: row.last_seen_at,
    resolvedAt: row.resolved_at,
    updatedAt: row.updated_at,
  });
});

const fail = (message: string) => () => new IssueFailure({ message });

const SETUP_PROMPTS = 5;

function auditPrompt(hostname: string, instructions: string): string {
  const lines = [
    `Daily AmICited audit for ${hostname}.`,
    "",
    "Keep this domain's Issues list complete, current and ranked so the user can fix problems one by one. Every AmICited tool is pre-approved in this thread, so run them without asking.",
    "",
    "1. Call issues_list with status all to see what is already tracked.",
    "2. If it returns no cloud audit issues (ignore Local website audit and local prompt tracking), this is the first audit: set the account up before reading reports. Skip a step that fails and say why in the summary.",
    `   a. Run the free local website audit: marketing_tools_run with seo.site.audit for https://${hostname}.`,
    `   b. Start the free cloud checks for ${hostname} with amicited_cloud_call: free_site_health_start, free_llms_txt_start, free_brand_visibility_start and free_query_fanout_start. Read each schema with describe_tool first.`,
    `   c. AI visibility: call list_prompts for this domain. If it has none, create ${SETUP_PROMPTS} prompts a real buyer would ask an AI assistant when looking for what this business offers, with create_prompt. If the plan refuses prompts, call amicited_tracking with action results instead, and start a run with action run when it has saved prompts.`,
    "   d. Continue with step 3 while they run. Then read each started check with its matching _get tool until it finishes, and turn every real problem it found into an issue as in step 4. If a check is still running once everything else is done, say so; the next audit reads it.",
    "3. Call amicited_cloud_discover with list_toolsets, then go through EVERY AmICited report for this domain. Do not stop early.",
    "4. For a report that is not connected or not set up (for example Search Console, Analytics or prompt tracking), call issue_upsert with kind connect and priority high, saying what connecting unlocks.",
    "5. For a connected report, read it with read-only amicited_cloud_call tools. For each real problem call issue_upsert with kind fix: a concrete title, a body with the evidence (URLs, numbers) and the steps to fix it, the report name, priority and effort.",
    "6. Give each problem a stable fingerprint such as report:check:scope, so a problem seen again updates its issue instead of adding one.",
    "7. For an open issue from a report you read that no longer shows the problem, call issue_set_status with status done and resolution audit. Dismissed issues stay dismissed.",
    "8. Do not edit files, publish, delete anything or change AmICited beyond the setup in step 2. End with a short summary: checks started, reports checked, new issues, fixed issues.",
  ];
  const extra = instructions.trim();
  return extra ? [...lines, "", "Instructions from the user:", extra].join("\n") : lines.join("\n");
}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  const scheduled = yield* ScheduledTasks.ScheduledTaskService;
  const projects = yield* ProjectService.ProjectService;
  const settings = yield* ServerSettings.ServerSettingsService;
  const cloud = yield* AmicitedCloud;
  const tools = yield* MarketingTools.MarketingTools;
  const localAuditLock = yield* Semaphore.make(1);
  const instances = yield* ProviderInstanceRegistry.ProviderInstanceRegistry;
  const changes = yield* PubSub.sliding<void>(1);
  const notify = PubSub.publish(changes, undefined);
  const saveIssue = (write: Effect.Effect<string, IssueFailure>) =>
    sql.withTransaction(write).pipe(
      Effect.catchTags({ SqlError: fail("Could not save the issue.") }),
      Effect.tap(() => notify),
    );

  yield* sql`
    CREATE TABLE IF NOT EXISTS amicited_migrations (
      migration_id INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL
    )
  `;
  const applied = new Set(
    (yield* sql<{ migration_id: number }>`SELECT migration_id FROM amicited_migrations`).map(
      (row) => row.migration_id,
    ),
  );
  for (const [id, name, run] of migrations) {
    if (applied.has(id)) continue;
    const at = DateTime.formatIso(yield* DateTime.now);
    yield* sql.withTransaction(
      run(sql).pipe(
        Effect.andThen(
          sql`INSERT INTO amicited_migrations (migration_id, name, applied_at) VALUES (${id}, ${name}, ${at})`,
        ),
      ),
    );
  }

  const nowIso = DateTime.now.pipe(Effect.map(DateTime.formatIso));

  const issueRows = (where: Effect.Effect<ReadonlyArray<IssueRow>, SqlError.SqlError>) =>
    where.pipe(
      NodeSqliteClient.readOnly,
      Effect.flatMap(Effect.forEach(toIssue)),
      Effect.mapError(fail("Could not read issues.")),
    );

  const findIssue = (id: string) =>
    issueRows(sql<IssueRow>`SELECT * FROM amicited_issues WHERE issue_id = ${id}`).pipe(
      Effect.flatMap(([issue]) =>
        issue
          ? Effect.succeed(issue)
          : Effect.fail(new IssueFailure({ message: "Issue not found." })),
      ),
    );

  const auditRows = sql<AuditRow>`SELECT * FROM amicited_issue_audits`.pipe(
    NodeSqliteClient.readOnly,
    Effect.mapError(fail("Could not read audits.")),
  );

  const toAudit = (row: AuditRow, task: ScheduledTask | undefined): IssueAudit => ({
    projectId: row.project_id,
    taskId: row.task_id,
    enabled: task?.enabled ?? false,
    timeOfDay: task?.schedule.type === "fixed_time" ? task.schedule.timeOfDay : DEFAULT_AUDIT_TIME,
    instructions: row.instructions,
    threadId: task?.threadId ?? null,
    nextRunAt: task?.nextRunAt ?? null,
    lastRunAt: task?.lastRunAt ?? null,
    lastRunStatus: task?.lastRunStatus ?? "never",
    lastRunError: task?.lastRunError ?? null,
  });

  const tasks = scheduled.list().pipe(
    Effect.map((result) => new Map(result.tasks.map((task) => [task.id as string, task]))),
    Effect.mapError((error) => new IssueFailure({ message: error.message })),
  );

  const allDomains = Effect.tryPromise({
    try: async () => (await cloud.domains?.metadata()) ?? [],
    catch: fail("Could not read websites."),
  });
  const scopedDomains = Effect.tryPromise({
    try: async () => {
      const account = await cloud.account?.status();
      if (cloud.account && account?.state !== "signed_in") return [];
      return (await cloud.domains?.scoped()) ?? [];
    },
    catch: fail("Could not read your websites."),
  });
  const encodeProjectIds = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
  const requireDomain = Effect.fn("AmicitedIssues.requireDomain")(function* (projectId: string) {
    const website = domainByProject(yield* scopedDomains, projectId);
    if (!website)
      return yield* fail("This website is unavailable. Sign in to its workspace again.")();
    return website;
  });
  const canonicalProject = Effect.fn("AmicitedIssues.canonicalProject")(function* (
    projectId: string,
  ) {
    return (yield* requireDomain(projectId)).projectId;
  });

  const decodeLocalAudit = Schema.decodeEffect(Schema.fromJsonString(LocalAudit));
  const encodeLocalAudit = Schema.encodeEffect(Schema.fromJsonString(LocalAudit));
  const localAuditRows = sql<{
    audit_json: string;
  }>`SELECT audit_json FROM amicited_local_audits`.pipe(
    NodeSqliteClient.readOnly,
    Effect.flatMap(Effect.forEach((row) => decodeLocalAudit(row.audit_json))),
    Effect.mapError(fail("Could not read local website audits.")),
  );

  const snapshot = Effect.fn("AmicitedIssues.snapshot")(function* (scoped = false) {
    const issues = yield* issueRows(
      sql<IssueRow>`SELECT * FROM amicited_issues ORDER BY first_seen_at`,
    );
    const audits = yield* auditRows;
    const byId = yield* tasks;
    const localAudits = yield* localAuditRows;
    const domains = scoped ? yield* scopedDomains : yield* allDomains;
    const inScope = (projectId: string) =>
      !scoped || domains.some((domain) => domain.projectId === projectId);
    return {
      issues: issues.flatMap((issue) => {
        const canonical = canonicalIssue(issue, domains);
        return inScope(canonical.projectId) ? [canonical] : [];
      }),
      audits: audits
        .filter((row) => inScope(row.project_id))
        .map((row) => toAudit(row, byId.get(row.task_id))),
      localAudits: localAudits.filter(
        (audit) =>
          !scoped ||
          domains.some(
            (domain) => domain.projectId === audit.projectId && domain.hostname === audit.hostname,
          ),
      ),
    };
  });

  const accountChanges = cloud.account
    ? Stream.callback<void>((queue) =>
        Effect.acquireRelease(
          Effect.sync(() =>
            cloud.account!.subscribe(() => {
              Queue.offerUnsafe(queue, undefined);
            }),
          ),
          (unsubscribe) => Effect.sync(unsubscribe),
        ),
      )
    : Stream.empty;

  const subscribe = (scoped = false) =>
    Stream.unwrap(
      Effect.gen(function* () {
        const subscription = yield* PubSub.subscribe(changes);
        // The task list emits once on subscribe, which sends the first snapshot.
        const taskChanges = scheduled.subscribeList().pipe(
          Stream.map(() => undefined),
          Stream.mapError((error) => new IssueFailure({ message: error.message })),
        );
        return Stream.mergeAll(
          [taskChanges, Stream.fromSubscription(subscription), ...(scoped ? [accountChanges] : [])],
          { concurrency: "unbounded" },
        ).pipe(Stream.mapEffect(() => snapshot(scoped)));
      }),
    );

  const list = Effect.fn("AmicitedIssues.list")(function* (
    projectId: string,
    status: IssueStatus | "all",
  ) {
    const domains = yield* allDomains;
    const domain = domainByProject(domains, projectId);
    const projectIds = yield* encodeProjectIds(
      domain
        ? [domain.projectId, ...(domain.chatProjects ?? []).map((project) => project.projectId)]
        : [projectId],
    ).pipe(Effect.mapError(fail("Could not read the website’s chat projects.")));
    const rows = yield* issueRows(sql<IssueRow>`
      SELECT * FROM amicited_issues
      WHERE project_id IN (SELECT value FROM json_each(${projectIds}))
      ${status === "all" ? sql`` : sql`AND status = ${status}`}
    `);
    return rows.map((issue) => canonicalIssue(issue, domains));
  });

  const forThread = Effect.fn("AmicitedIssues.forThread")(function* (threadId: string) {
    const [issue] = yield* issueRows(
      sql<IssueRow>`SELECT * FROM amicited_issues WHERE thread_id = ${threadId} LIMIT 1`,
    );
    return issue ? canonicalIssue(issue, yield* allDomains) : null;
  });

  const upsert = Effect.fn("AmicitedIssues.upsert")(
    function* (projectId: string, input: IssueUpsert) {
      const now = yield* nowIso;
      const sharedConnection = input.fingerprint.startsWith("tracking:connection:");
      const domains = yield* allDomains;
      const website = domainByProject(domains, projectId);
      const related =
        sharedConnection && website
          ? domains.filter((domain) => domain.workspaceId === website.workspaceId)
          : website
            ? [website]
            : [];
      const peerProjects = yield* encodeProjectIds(
        related.flatMap((domain) => [
          domain.projectId,
          ...(domain.chatProjects ?? []).map((project) => project.projectId),
        ]),
      ).pipe(Effect.mapError(fail("Could not read this workspace’s websites.")));
      const [existing] = yield* issueRows(sql<IssueRow>`
        SELECT * FROM amicited_issues WHERE fingerprint = ${input.fingerprint}
          AND (project_id = ${projectId} OR ${sharedConnection && !cloud.domains}
            OR project_id IN (SELECT value FROM json_each(${peerProjects})))
        ORDER BY (project_id = ${projectId}) DESC LIMIT 1
      `);
      const effort = input.effort ?? null;
      let id: string;
      if (existing === undefined) {
        id = `issue:${yield* random.uuidV4().pipe(Effect.mapError(fail("Could not create the issue.")))}`;
        yield* sql`
        INSERT INTO amicited_issues (
          issue_id, project_id, fingerprint, kind, title, body, report, priority, effort,
          status, resolution, thread_id, first_seen_at, last_seen_at, resolved_at, updated_at
        ) VALUES (
          ${id}, ${website?.projectId ?? projectId}, ${input.fingerprint}, ${input.kind}, ${input.title}, ${input.body},
          ${input.report}, ${input.priority}, ${effort}, 'open', NULL, NULL, ${now}, ${now}, NULL, ${now}
        )
      `.pipe(Effect.mapError(fail("Could not save the issue.")));
      } else {
        id = existing.id;
        // A problem seen again is not fixed, but a dismissal is the user's call.
        const reopen = existing.status === "done" && !input.fingerprint.startsWith("local-audit:");
        yield* sql`
        UPDATE amicited_issues
        SET kind = ${input.kind}, title = ${input.title}, body = ${input.body},
            report = ${input.report}, priority = ${input.priority}, effort = ${effort},
            last_seen_at = ${now}, updated_at = ${now},
            status = ${reopen ? "open" : existing.status},
            resolution = ${reopen ? null : existing.resolution},
            resolved_at = ${reopen ? null : existing.resolvedAt}
        WHERE issue_id = ${id}
      `.pipe(Effect.mapError(fail("Could not save the issue.")));
      }
      if (input.evidence) {
        const evidence = yield* encodeEvidence(input.evidence).pipe(
          Effect.mapError(fail("Could not encode issue evidence.")),
        );
        yield* sql`UPDATE amicited_issues SET evidence=${evidence} WHERE issue_id=${id}`.pipe(
          Effect.mapError(fail("Could not save issue evidence.")),
        );
      }
      return id;
    },
    saveIssue,
    Effect.flatMap((id) =>
      Effect.all([findIssue(id), allDomains]).pipe(
        Effect.map(([issue, domains]) => canonicalIssue(issue, domains)),
      ),
    ),
  );

  const update = Effect.fn("AmicitedIssues.update")(
    function* (input: IssueUpdate) {
      const issue = yield* findIssue(input.id);
      const now = yield* nowIso;
      const status = input.status ?? issue.status;
      const closing = status !== "open";
      const statusChanged = status !== issue.status;
      const resolution: IssueResolution | null =
        status === "open"
          ? null
          : status === "dismissed"
            ? "user"
            : (input.resolution ?? (statusChanged ? "user" : issue.resolution));
      const resolvedAt = !closing ? null : statusChanged ? now : issue.resolvedAt;
      const threadId = input.threadId === undefined ? issue.threadId : input.threadId;
      yield* sql`
      UPDATE amicited_issues
      SET status = ${status}, resolution = ${resolution}, resolved_at = ${resolvedAt},
          thread_id = ${threadId}, updated_at = ${now}
      WHERE issue_id = ${issue.id}
    `.pipe(Effect.mapError(fail("Could not update the issue.")));
      return issue.id;
    },
    saveIssue,
    Effect.flatMap(findIssue),
  );

  const updateScoped = Effect.fn("AmicitedIssues.updateScoped")(function* (input: IssueUpdate) {
    const issue = yield* findIssue(input.id);
    const website = yield* requireDomain(issue.projectId);
    if (input.threadId) {
      const [thread] = yield* sql<{ project_id: string }>`
        SELECT project_id FROM orchestration_v2_projection_threads
        WHERE thread_id = ${input.threadId} AND deleted_at IS NULL
      `.pipe(Effect.mapError(fail("Could not read the issue chat.")));
      if (thread && !domainByProject([website], thread.project_id))
        return yield* new IssueFailure({ message: "This chat belongs to another website." });
    }
    return yield* update(input);
  });

  const localAudit = Effect.fn("AmicitedIssues.localAudit")(function* ({
    projectId,
    issueId,
  }: {
    projectId: string;
    issueId?: string;
  }) {
    const website = yield* requireDomain(projectId);
    const issue = issueId ? yield* findIssue(issueId) : undefined;
    if (
      issue &&
      (issue.projectId !== website.projectId || !issue.fingerprint.startsWith("local-audit:"))
    )
      return yield* new IssueFailure({ message: "This issue does not support a local recheck." });
    const url = `https://${website.hostname}`;
    if (issue && issue.body.split("\n", 1)[0] !== `Page: ${url}/`)
      return yield* new IssueFailure({
        message: "This finding was recorded for a different website address.",
      });
    const result = yield* tools.run("seo.site.audit", { url });
    const findings = result.status === "success" ? auditFindings(result.output) : null;
    if (!findings)
      return yield* new IssueFailure({
        message: "Could not check the website. Check that it is reachable and try again.",
      });
    const current = yield* requireDomain(projectId);
    if (current.hostname !== website.hostname)
      return yield* new IssueFailure({ message: "The website address changed during the audit." });
    const audit = {
      projectId: website.projectId,
      hostname: website.hostname,
      checkedAt: result.startedAt,
      result: { ...result },
    };
    const json = yield* encodeLocalAudit(audit).pipe(
      Effect.mapError(fail("Could not encode the website audit.")),
    );
    const verdict: ReturnType<typeof auditFindingVerdict> = issue
      ? auditFindingVerdict(findings, issue.fingerprint)
      : "unknown";
    const checkedAt = yield* nowIso;
    yield* sql
      .withTransaction(
        Effect.gen(function* () {
          yield* sql`
          INSERT INTO amicited_local_audits (project_id, audit_json) VALUES (${website.projectId}, ${json})
          ON CONFLICT (project_id) DO UPDATE SET audit_json = excluded.audit_json
        `.pipe(Effect.mapError(fail("Could not save the website audit.")));
          if (issue) {
            yield* sql`
            UPDATE amicited_issues SET
              status = CASE WHEN ${verdict} = 'clear' THEN 'done' WHEN ${verdict} = 'present' THEN 'open' ELSE status END,
              resolution = CASE WHEN ${verdict} = 'clear' THEN 'audit' WHEN ${verdict} = 'present' THEN NULL ELSE resolution END,
              resolved_at = CASE WHEN ${verdict} = 'clear' THEN ${audit.checkedAt} WHEN ${verdict} = 'present' THEN NULL ELSE resolved_at END,
              last_seen_at = CASE WHEN ${verdict} = 'present' THEN ${audit.checkedAt} ELSE last_seen_at END,
              updated_at = ${checkedAt},
              rechecked_at = ${audit.checkedAt}, recheck_verdict = ${verdict}
            WHERE issue_id = ${issue.id} AND status != 'dismissed' AND updated_at = ${issue.updatedAt}
          `.pipe(Effect.mapError(fail("Could not save the issue recheck.")));
          }
        }),
      )
      .pipe(Effect.mapError(fail("Could not save the website audit.")));
    yield* notify;
    return { audit, verdict } as const;
  }, localAuditLock.withPermits(1));

  const addFinding = Effect.fn("AmicitedIssues.addFinding")(function* ({
    projectId,
    fingerprint,
    auditId,
  }: {
    projectId: string;
    fingerprint: string;
    auditId: string;
  }) {
    const website = yield* requireDomain(projectId);
    const [row] = yield* sql<{ audit_json: string }>`
      SELECT audit_json FROM amicited_local_audits WHERE project_id = ${website.projectId}
    `.pipe(NodeSqliteClient.readOnly, Effect.mapError(fail("Could not read the website audit.")));
    const audit = row
      ? yield* decodeLocalAudit(row.audit_json).pipe(
          Effect.mapError(fail("Could not read the website audit.")),
        )
      : undefined;
    if (!audit || audit.result.id !== auditId || audit.hostname !== website.hostname)
      return yield* new IssueFailure({ message: "Open the latest website audit and try again." });
    const findings = auditFindings(audit.result.output)?.filter(
      (finding) =>
        finding.fingerprint === fingerprint &&
        (finding.status === "fail" || finding.status === "warn"),
    );
    if (!findings?.length)
      return yield* new IssueFailure({ message: "This finding has no confirmed issue." });
    const finding = findings[0]!;
    return yield* upsert(website.projectId, {
      fingerprint,
      title: finding.title,
      body: `Page: https://${website.hostname}/

${finding.why}

${[...new Set(findings.map((entry) => entry.fix))].join("\n\n")}`,
      report: "Local website audit",
      kind: "fix",
      priority: findings.some((entry) => entry.status === "fail") ? "high" : "medium",
    });
  }, localAuditLock.withPermits(1));

  const completeSettledIssues = Effect.fn("AmicitedIssues.completeSettledIssues")(function* (
    threadId?: ThreadId,
  ) {
    const domains = yield* allDomains;
    const aliases = yield* encodeProjectAliases(
      domains.flatMap((domain) =>
        (domain.chatProjects ?? []).map(
          (project) => [domain.projectId, project.projectId] as const,
        ),
      ),
    ).pipe(Effect.mapError(fail("Could not read websites for settled chats.")));
    // A thread may have been resumed or the issue reopened before this worker catches up.
    const completed = yield* sql<{ readonly issue_id: string }>`
      UPDATE amicited_issues AS issue
      SET status = 'done', resolution = 'settled',
          resolved_at = settlement.occurred_at, updated_at = settlement.occurred_at
      FROM orchestration_v2_projection_threads AS thread
      JOIN orchestration_events AS settlement ON settlement.sequence = (
        SELECT event.sequence
        FROM orchestration_events AS event
        WHERE event.stream_id = thread.thread_id
          AND event.aggregate_kind = 'thread' AND event.application_event_version = 2
          AND event.event_type = 'thread.settled'
        ORDER BY event.sequence DESC LIMIT 1
      )
      JOIN orchestration_command_receipts AS command ON command.command_id = settlement.command_id
      WHERE issue.thread_id = thread.thread_id AND (
        issue.project_id = thread.project_id OR EXISTS (
          SELECT 1 FROM json_each(${aliases}) AS alias
          WHERE json_extract(alias.value, '$[0]') = issue.project_id
            AND json_extract(alias.value, '$[1]') = thread.project_id
        )
      )
        AND issue.status = 'open' AND issue.updated_at <= settlement.occurred_at
        AND thread.deleted_at IS NULL AND json_extract(thread.payload_json, '$.settledOverride') = 'settled'
        AND command.command_type = 'thread.settle'
        ${threadId === undefined ? sql`` : sql`AND issue.thread_id = ${threadId}`}
      RETURNING issue_id
    `.pipe(Effect.mapError(fail("Could not complete issues for settled threads.")));
    if (completed.length > 0) yield* notify;
  });

  const auditRow = (projectId: string) =>
    sql<AuditRow>`SELECT * FROM amicited_issue_audits WHERE project_id = ${projectId}`.pipe(
      Effect.map(([row]) => row),
      Effect.mapError(fail("Could not read the audit.")),
    );

  // A provider still on its first check at startup is probed now instead of being skipped.
  const canRun = Effect.fn("AmicitedIssues.canRun")(function* (instance: ProviderInstance) {
    let snapshot = yield* instance.snapshot.getSnapshot;
    if (!snapshot.installed && snapshot.status === "warning" && snapshot.auth.status === "unknown")
      snapshot = yield* instance.snapshot.refresh;
    return (
      instance.enabled &&
      snapshot.enabled &&
      snapshot.installed &&
      snapshot.status !== "disabled" &&
      snapshot.status !== "error" &&
      snapshot.auth.status !== "unauthenticated"
    );
  });

  const resolveModel = Effect.fn("AmicitedIssues.resolveModel")(function* (projectId: string) {
    const project = yield* projects
      .getById(ProjectId.make(projectId))
      .pipe(Effect.mapError(fail("This domain no longer exists.")));
    if (Option.isNone(project))
      return yield* new IssueFailure({ message: "This domain no longer exists." });
    const current = yield* settings.getSettings.pipe(
      Effect.mapError(fail("Could not read settings.")),
    );
    const selection: ModelSelection =
      project.value.defaultModelSelection ??
      current.defaultModelSelection ??
      current.textGenerationModelSelection;
    return selection;
  });

  // The user's own assistant goes first when it can run; otherwise Claude, then Codex.
  const auditModel = Effect.fn("AmicitedIssues.auditModel")(function* (projectId: string) {
    const preferred = yield* resolveModel(projectId);
    const usable: Array<ModelSelection> = [];
    for (const instance of yield* instances.listInstances) {
      const selection = auditModelFor(instance.instanceId, instance.driverKind);
      if (selection && (yield* canRun(instance))) usable.push(selection);
    }
    return (
      usable.find((selection) => selection.instanceId === preferred.instanceId) ??
      usable.find((selection) => selection.model === AUDIT_MODELS.claudeAgent) ??
      usable[0] ??
      preferred
    );
  });

  // The audit reads AmICited reports, so without a connection it has nothing to check.
  const requireConnection = Effect.fn("AmicitedIssues.requireConnection")(function* (
    projectId: string,
  ) {
    const connection = yield* Effect.tryPromise({
      try: async () => {
        // Loads the domain list, which maps a project to the connection it shares.
        await cloud.domains?.metadata();
        return cloud.forProject(projectId).status();
      },
      catch: () => new IssueFailure({ message: "Could not read the domain connection." }),
    });
    if (connection.state !== "connected")
      return yield* new IssueFailure({ message: "Connect AmICited to this domain first." });
  });

  const configureAudit = Effect.fn("AmicitedIssues.configureAudit")(function* (input: AuditConfig) {
    if (input.enabled) yield* requireConnection(input.projectId);
    const existing = yield* auditRow(input.projectId);
    const byId = yield* tasks;
    const task = existing ? byId.get(existing.task_id) : undefined;
    const instructions = input.instructions ?? existing?.instructions ?? "";
    const timeOfDay =
      input.timeOfDay ??
      (task?.schedule.type === "fixed_time" ? task.schedule.timeOfDay : DEFAULT_AUDIT_TIME);
    const domain = domainByProject(yield* allDomains, input.projectId);
    const host = domain?.hostname ?? "this domain";
    const chatProjectId = domain?.chatProjectId ?? input.projectId;
    const modelSelection =
      task && existing?.model_set ? task.modelSelection : yield* auditModel(input.projectId);
    const result = yield* sql
      .withTransaction(
        Effect.gen(function* () {
          const result = yield* scheduled
            .upsert({
              ...(task ? { id: task.id } : {}),
              title: `Daily audit · ${host}`,
              prompt: auditPrompt(host, instructions),
              enabled: input.enabled,
              schedule: { type: "fixed_time", timeOfDay, catchUp: true },
              projectId: ProjectId.make(chatProjectId),
              threadMode: "fresh_session",
              workspaceStrategy: { type: "root" },
              modelSelection,
              runtimeMode: "approval-required",
              interactionMode: "default",
            })
            .pipe(Effect.mapError((error) => new IssueFailure({ message: error.message })));
          yield* sql`
      INSERT INTO amicited_issue_audits (project_id, task_id, instructions, model_set)
      VALUES (${input.projectId}, ${result.task.id}, ${instructions}, 1)
      ON CONFLICT (project_id) DO UPDATE SET task_id = excluded.task_id, instructions = excluded.instructions, model_set = 1
    `.pipe(Effect.mapError(fail("Could not save the audit.")));
          return result;
        }),
      )
      .pipe(
        Effect.mapError((error) =>
          error._tag === "IssueFailure" ? error : fail("Could not save the audit.")(),
        ),
      );
    yield* notify;
    // The first audit runs right away so a new connection is not an empty list until tomorrow.
    if (task === undefined && input.enabled)
      yield* scheduled.runNow({ id: result.task.id }).pipe(Effect.ignoreCause({ log: true }));
    return toAudit(
      { project_id: input.projectId, task_id: result.task.id, instructions, model_set: 1 },
      (yield* tasks).get(result.task.id) ?? result.task,
    );
  });

  const runAudit = Effect.fn("AmicitedIssues.runAudit")(function* (projectId: string) {
    yield* requireConnection(projectId);
    const row = yield* auditRow(projectId);
    if (!row) return yield* configureAudit({ projectId, enabled: true });
    yield* scheduled
      .runNow({ id: ScheduledTaskId.make(row.task_id) })
      .pipe(Effect.mapError((error) => new IssueFailure({ message: error.message })));
    return toAudit(row, (yield* tasks).get(row.task_id));
  });

  // Status reads arrive together for every domain; one at a time keeps a domain to one audit task.
  const ensureLock = yield* Semaphore.make(1);
  const ensureAudit = Effect.fn("AmicitedIssues.ensureAudit")(function* (projectId: string) {
    yield* ensureLock.withPermits(1)(
      Effect.gen(function* () {
        if (cloud.setup) {
          const setup = yield* Effect.tryPromise({
            try: () => cloud.setup!.read(),
            catch: fail("Could not read website setup."),
          });
          if (!setup.finished || setup.automaticCloudAudit === false) return;
        }
        const websiteId = cloud.account ? yield* canonicalProject(projectId) : projectId;
        if (yield* auditRow(websiteId)) return;
        yield* configureAudit({ projectId: websiteId, enabled: true });
      }),
    );
  });

  const isAuditThread = Effect.fn("AmicitedIssues.isAuditThread")(function* (threadId: string) {
    const rows = yield* auditRows;
    if (rows.length === 0) return false;
    const byId = yield* tasks;
    return rows.some((row) => byId.get(row.task_id)?.threadId === threadId);
  });

  const setConnected = Effect.fn("AmicitedIssues.setConnected")(function* (
    projectId: string,
    connected: boolean,
  ) {
    yield* ensureLock.withPermits(1)(
      Effect.gen(function* () {
        const row = yield* auditRow(projectId);
        if (!row && !connected) return;
        const task = row ? (yield* tasks).get(row.task_id) : undefined;
        if (task?.enabled === connected) return;
        yield* configureAudit({ projectId, enabled: connected });
      }),
    );
  });

  const forgetProject = Effect.fn("AmicitedIssues.forgetProject")(function* (projectId: string) {
    const row = yield* auditRow(projectId);
    if (row)
      yield* scheduled
        .delete({ id: ScheduledTaskId.make(row.task_id) })
        .pipe(Effect.ignoreCause({ log: true }));
    yield* sql
      .withTransaction(
        Effect.all([
          sql`DELETE FROM amicited_issue_audits WHERE project_id = ${projectId}`,
          sql`DELETE FROM amicited_issues WHERE project_id = ${projectId}`,
          sql`DELETE FROM amicited_local_audits WHERE project_id = ${projectId}`,
        ]),
      )
      .pipe(Effect.mapError(fail("Could not remove this domain's issues.")));
    yield* notify;
  });

  // Audits saved before they had their own model may still run on the fast background model.
  const moveOldAudits = Effect.gen(function* () {
    const rows = yield* sql<AuditRow>`SELECT * FROM amicited_issue_audits WHERE model_set = 0`;
    const byId = yield* tasks;
    const move = Effect.fn("AmicitedIssues.moveOldAudit")(function* (row: AuditRow) {
      const task = byId.get(row.task_id);
      if (task?.schedule.type === "fixed_time") {
        const modelSelection = yield* auditModel(row.project_id);
        // Retried next start, once a Claude or Codex assistant is ready.
        if (!Object.values(AUDIT_MODELS).includes(modelSelection.model)) return;
        yield* scheduled.upsert({
          id: task.id,
          requireExisting: true,
          title: task.title,
          prompt: task.prompt,
          enabled: task.enabled,
          schedule: task.schedule,
          projectId: task.projectId,
          threadMode: "fresh_session",
          workspaceStrategy: task.workspaceStrategy,
          modelSelection,
          runtimeMode: task.runtimeMode,
          interactionMode: task.interactionMode,
        });
      }
      yield* sql`UPDATE amicited_issue_audits SET model_set = 1 WHERE project_id = ${row.project_id}`;
    });
    yield* Effect.forEach(rows, (row) => move(row).pipe(Effect.ignoreCause({ log: true })), {
      discard: true,
    });
  });
  // Forked so provider checks never hold up server startup.
  yield* moveOldAudits.pipe(Effect.ignoreCause({ log: true }), Effect.forkScoped);

  return AmicitedIssues.of({
    snapshot,
    subscribe,
    canonicalProject,
    updateScoped,
    localAudit,
    addFinding,
    list,
    forThread,
    upsert,
    update,
    completeSettledIssues,
    configureAudit,
    runAudit,
    ensureAudit,
    isAuditThread,
    configureAuditScoped: Effect.fn("AmicitedIssues.configureAuditScoped")(function* (
      input: AuditConfig,
    ) {
      return yield* configureAudit({
        ...input,
        projectId: yield* canonicalProject(input.projectId),
      });
    }),
    runAuditScoped: Effect.fn("AmicitedIssues.runAuditScoped")(function* (projectId: string) {
      return yield* runAudit(yield* canonicalProject(projectId));
    }),
    setConnected,
    forgetProject,
  });
});

export const layer = Layer.effect(AmicitedIssues, make);

export const layerSettlementWorker = Layer.effectDiscard(
  Effect.gen(function* () {
    const issues = yield* AmicitedIssues;
    const events = yield* EventSink.EventSinkV2;
    yield* forkParked(
      Effect.gen(function* () {
        const afterSequence = yield* events.latestSequence();
        yield* issues.completeSettledIssues();
        yield* events
          .stream({ afterSequence, eventType: "thread.settled" })
          .pipe(Stream.runForEach(({ event }) => issues.completeSettledIssues(event.threadId)));
      }).pipe(
        Effect.tapError((cause) => Effect.logWarning("Issue settlement worker failed", { cause })),
        Effect.retry(Schedule.spaced("5 seconds")),
      ),
    );
  }),
);
