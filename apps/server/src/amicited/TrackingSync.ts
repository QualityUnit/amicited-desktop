import { toolData, type CloudClient } from "@amicited/cloud-client";
import {
  SYNC_BATCH,
  SYNC_WINDOW_MS,
  itemDisposition,
  localResultKey,
  syncBackoff,
  syncMessages,
  syncProblem,
  uploadOutcomes,
  type LocalResult,
  type SyncProblem,
} from "@amicited/cloud-client/localResults";
import type { TrackingSync } from "@amicited/cloud-client/tracking";
import * as Clock from "effect/Clock";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import * as SqlClient from "effect/sql/SqlClient";

const decodeResult = Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown));
const encodeResult = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
const HOUR = 3_600_000;
/** Plan, role and domain refusals do not change by retrying; the next run or six hours retries. */
const BLOCKED_RETRY = 6 * HOUR;
const MAX_BATCHES = 20;
const iso = (ms: number) => DateTime.formatIso(DateTime.makeUnsafe(ms));
class SyncUploadError extends Schema.TaggedError<SyncUploadError>()("SyncUploadError", {
  message: Schema.String,
}) {}

interface OutboxRow {
  key: string;
  prompt: string;
  payload: string;
  attempts: number;
}

/** A prompt's cloud id, learned from the cloud's prompt list or an upload's reply. */
export interface CloudPromptId {
  readonly prompt: string;
  readonly promptId: string;
}
const promptKey = (prompt: string) => prompt.trim().replace(/\s+/g, " ").toLowerCase();

/**
 * Outbox to the AmICited workspace, the only place answers are kept. One row per prompt ×
 * engine × country × UTC day, like the cloud's ledger; only conflicts, partial writes and
 * unreachable servers retry. A settled row keeps its outcome but not the answer.
 */
export const makeTrackingSync = Effect.fn("TrackingSync.make")(function* (
  cloud: CloudClient,
  onPromptIds: (projectId: string, ids: readonly CloudPromptId[]) => Effect.Effect<void> = () =>
    Effect.void,
) {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_tracking_sync_migrations (migration_id INTEGER PRIMARY KEY)`;
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (
        (yield* sql`SELECT 1 FROM amicited_tracking_sync_migrations WHERE migration_id = 1`).length
      )
        return;
      yield* sql`CREATE TABLE amicited_tracking_outbox (project_id TEXT NOT NULL, key TEXT NOT NULL, prompt TEXT NOT NULL, payload TEXT NOT NULL, answered INTEGER NOT NULL, state TEXT NOT NULL, outcome TEXT, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0, solo INTEGER NOT NULL DEFAULT 0, checked_at TEXT NOT NULL, PRIMARY KEY (project_id, key))`;
      yield* sql`CREATE TABLE amicited_tracking_sync (project_id TEXT PRIMARY KEY, problem TEXT, synced_at TEXT, attempts INTEGER NOT NULL DEFAULT 0, retry_at INTEGER NOT NULL DEFAULT 0)`;
      yield* sql`INSERT INTO amicited_tracking_sync_migrations VALUES (1)`;
    }),
  );
  yield* sql.withTransaction(
    Effect.gen(function* () {
      if (
        (yield* sql`SELECT 1 FROM amicited_tracking_sync_migrations WHERE migration_id = 2`).length
      )
        return;
      // Answers live in AmICited once it has them; settled rows keep only their outcome.
      yield* sql`UPDATE amicited_tracking_outbox SET payload = '' WHERE state != 'pending'`;
      yield* sql`INSERT INTO amicited_tracking_sync_migrations VALUES (2)`;
    }),
  );
  const lock = yield* Semaphore.make(1);
  const domains = () =>
    Effect.promise(async () => (await cloud.domains?.metadata().catch(() => [])) ?? []);

  const setProblem = Effect.fn("TrackingSync.setProblem")(function* (
    projectId: string,
    problem: SyncProblem | "not_linked" | null,
    retryAt: number,
    attempts: number,
  ) {
    const [before] = yield* sql<{
      problem: string | null;
    }>`SELECT problem FROM amicited_tracking_sync WHERE project_id = ${projectId}`;
    yield* sql`INSERT INTO amicited_tracking_sync (project_id, problem, attempts, retry_at) VALUES (${projectId}, ${problem}, ${attempts}, ${retryAt}) ON CONFLICT(project_id) DO UPDATE SET problem = excluded.problem, attempts = excluded.attempts, retry_at = excluded.retry_at`;
    return (before?.problem ?? null) !== problem;
  });

  const enqueue = Effect.fn("TrackingSync.enqueue")(function* (
    projectId: string,
    items: readonly LocalResult[],
  ) {
    let added = false;
    for (const item of items) {
      const key = localResultKey(item);
      const answered = item.status === "answered" ? 1 : 0;
      const payload = yield* encodeResult(item);
      const [row] = yield* sql<{
        state: string;
        answered: number;
      }>`SELECT state, answered FROM amicited_tracking_outbox WHERE project_id = ${projectId} AND key = ${key}`;
      if (!row) {
        yield* sql`INSERT INTO amicited_tracking_outbox (project_id, key, prompt, payload, answered, state, checked_at) VALUES (${projectId}, ${key}, ${promptKey(item.prompt)}, ${payload}, ${answered}, 'pending', ${item.checked_at})`;
        added = true;
      } else if (row.state !== "dropped" && !row.answered && answered) {
        // The cloud stores an answer over an earlier failed check of the same day.
        yield* sql`UPDATE amicited_tracking_outbox SET payload = ${payload}, answered = 1, state = 'pending', outcome = NULL, attempts = 0, next_at = 0, solo = 0, checked_at = ${item.checked_at} WHERE project_id = ${projectId} AND key = ${key}`;
        added = true;
      } else if (row.state === "pending" && !row.answered) {
        yield* sql`UPDATE amicited_tracking_outbox SET payload = ${payload} WHERE project_id = ${projectId} AND key = ${key}`;
      }
    }
    // New answers retry a paused domain now: the plan or role may have changed since.
    if (added)
      yield* sql`UPDATE amicited_tracking_sync SET retry_at = 0, attempts = 0 WHERE project_id = ${projectId}`;
    return added;
  });

  const call = Effect.fn("TrackingSync.call")(function* (
    client: CloudClient,
    tool: string,
    args: Record<string, unknown>,
  ) {
    const response = yield* Effect.result(
      Effect.tryPromise({
        try: () => client.call(tool, args),
        catch: (error) =>
          new SyncUploadError({ message: error instanceof Error ? error.message : String(error) }),
      }),
    );
    if (Result.isFailure(response)) {
      const connection = client.connectionSnapshot();
      if (connection.state === "error" && connection.kind === "auth")
        return { problem: "signed_out" as const };
      return { problem: syncProblem(response.failure.message) };
    }
    if (response.success.isError) return { problem: syncProblem(response.success) };
    return { result: response.success };
  });

  // Workspaces whose plan or credits refused the paid upload use the free daily pass instead.
  const free = new Set<string>();
  const passes = new Map<string, { result: unknown; pass: string }>();
  const dayPass = Effect.fn("TrackingSync.dayPass")(function* (
    client: CloudClient,
    workspaceId: string,
    day: string,
  ) {
    const cached = passes.get(`${workspaceId}|${day}`);
    if (cached) return cached;
    const issued = yield* call(client, "issue_local_results_pass", { day });
    if (issued.problem) return { problem: issued.problem };
    const pass = (toolData(issued.result) as { day_pass?: unknown } | undefined)?.day_pass;
    if (typeof pass !== "string") return { problem: "error" as const };
    const value = { result: issued.result, pass };
    passes.set(`${workspaceId}|${day}`, value);
    return value;
  });

  /**
   * Finds the cloud prompts with the same text, so an answer joins the prompt the user
   * already tracks (whatever its country) instead of creating a Desktop copy of it.
   */
  const cloudPromptIds = Effect.fn("TrackingSync.cloudPromptIds")(function* (
    client: CloudClient,
    domainId: string,
    results: readonly LocalResult[],
    ids: Map<string, string | null>,
  ) {
    const texts = [
      ...new Set(
        results.filter((r) => !r.prompt_id && !ids.has(promptKey(r.prompt))).map((r) => r.prompt),
      ),
    ];
    for (const text of texts) {
      const response = yield* call(client, "list_prompts", {
        domain_id: domainId,
        search: text,
        limit: 50,
      });
      if (response.problem) break;
      const rows = (toolData(response.result) as { prompts?: unknown } | undefined)?.prompts;
      const matches = (Array.isArray(rows) ? rows : []).filter(
        (row): row is { prompt_id: string; content: string; country?: string | null } =>
          typeof row?.prompt_id === "string" &&
          typeof row?.content === "string" &&
          promptKey(row.content) === promptKey(text),
      );
      const country = results.find((r) => r.prompt === text)?.country;
      const match = matches.find((m) => m.country === country) ?? matches[0];
      ids.set(promptKey(text), match?.prompt_id ?? null);
    }
  });

  // Check one accepted answer per website and UTC day. Upload acceptance precedes report indexing.
  const reports = new Map<
    string,
    {
      domainId: string;
      workspaceId: string;
      promptId: string;
      engine: string;
      checkedAt: string;
      attempts: number;
      visible: boolean;
    }
  >();
  const checkReports = Effect.fn("TrackingSync.checkReports")(function* () {
    if (!reports.size || !cloud.account) return false;
    const sites = yield* domains();
    let changed = false;
    for (const [projectId, report] of reports) {
      if (
        !sites.some(
          (d) =>
            d.projectId === projectId &&
            d.domainId === report.domainId &&
            d.workspaceId === report.workspaceId,
        )
      ) {
        reports.delete(projectId);
        continue;
      }
      if (report.visible || report.attempts >= 15) continue;
      report.attempts++;
      const day = report.checkedAt.slice(0, 10);
      const response = yield* call(
        cloud.account.client(report.workspaceId),
        "list_prompt_responses",
        {
          domain_id: report.domainId,
          prompt_id: report.promptId,
          since: day,
          until: day,
          limit: 20,
        },
      );
      if (response.problem) {
        if (!["offline", "rate_limited", "error"].includes(response.problem)) report.attempts = 15;
        continue;
      }
      const runs = (toolData(response.result) as { runs?: unknown } | null)?.runs;
      if (
        Array.isArray(runs) &&
        runs.some(
          (row) =>
            row?.collector === "desktop" &&
            row.provider === report.engine &&
            typeof row.run_at === "string" &&
            Date.parse(row.run_at) === Date.parse(report.checkedAt) &&
            typeof row.answer === "string" &&
            row.answer.trim(),
        )
      ) {
        report.visible = true;
        changed = true;
      }
    }
    return changed;
  });

  const upload = Effect.fn("TrackingSync.upload")(function* (
    projectId: string,
    client: CloudClient,
    workspaceId: string,
    submission: { domain_id: string; day_pass?: string },
    tool: string,
    rows: readonly OutboxRow[],
    known: Map<string, string | null>,
  ) {
    const decoded: LocalResult[] = [];
    for (const row of rows) decoded.push((yield* decodeResult(row.payload)) as LocalResult);
    yield* cloudPromptIds(client, submission.domain_id, decoded, known);
    const results = decoded.map((r) => {
      const id = r.prompt_id ?? known.get(promptKey(r.prompt));
      return id ? { ...r, prompt_id: id } : r;
    });
    const response = yield* call(client, tool, {
      submission: { ...submission, collector: "desktop", results },
    });
    if (response.problem) return response.problem;
    const outcomes = uploadOutcomes(toolData(response.result));
    if (!outcomes) return syncProblem("AmICited sent an unreadable reply.");
    const now = yield* Clock.currentTimeMillis;
    const stopped = new Set<string>();
    let accepted = false;
    const learned = new Map<string, string>(
      results.flatMap((r) => (r.prompt_id ? [[promptKey(r.prompt), r.prompt_id] as const] : [])),
    );
    for (const [index, row] of rows.entries()) {
      const outcome =
        outcomes.find((o) => (o as { index?: unknown } | null)?.index === index) ?? outcomes[index];
      const next = itemDisposition(outcome, now, row.attempts);
      if (next.state === "done") accepted = true;
      const promptId = (outcome as { prompt_id?: unknown } | null)?.prompt_id;
      if (next.state === "done" && typeof promptId === "string")
        learned.set(promptKey(results[index]!.prompt), promptId);
      const item = results[index]!;
      const id = learned.get(promptKey(item.prompt));
      const prior = reports.get(projectId);
      if (
        next.state === "done" &&
        id &&
        item.status === "answered" &&
        (!prior ||
          prior.domainId !== submission.domain_id ||
          prior.workspaceId !== workspaceId ||
          prior.checkedAt.slice(0, 10) < item.checked_at.slice(0, 10))
      ) {
        reports.set(projectId, {
          domainId: submission.domain_id,
          workspaceId,
          promptId: id,
          engine: item.engine,
          checkedAt: item.checked_at,
          attempts: 0,
          visible: false,
        });
      }
      const payload = next.state === "pending" ? yield* encodeResult(results[index]) : "";
      yield* sql`UPDATE amicited_tracking_outbox SET state = ${next.state}, outcome = ${next.outcome}, payload = ${payload}, attempts = attempts + ${next.state === "pending" ? 1 : 0}, next_at = ${next.state === "pending" ? next.at : 0} WHERE project_id = ${projectId} AND key = ${row.key}`;
      if (next.state === "dropped" && next.stopPrompt) stopped.add(row.prompt);
    }
    for (const prompt of stopped)
      yield* sql`UPDATE amicited_tracking_outbox SET state = 'dropped', outcome = 'prompt_limit_reached', payload = '' WHERE project_id = ${projectId} AND prompt = ${prompt} AND state = 'pending'`;
    yield* sql`INSERT INTO amicited_tracking_sync (project_id, synced_at) VALUES (${projectId}, ${accepted ? iso(now) : null}) ON CONFLICT(project_id) DO UPDATE SET problem = NULL, synced_at = COALESCE(excluded.synced_at, synced_at), attempts = 0, retry_at = 0`;
    if (learned.size)
      yield* onPromptIds(
        projectId,
        [...learned].map(([prompt, id]) => ({ prompt, promptId: id })),
      );
    return null;
  });

  const pause = Effect.fn("TrackingSync.pause")(function* (
    projectId: string,
    problem: SyncProblem | "not_linked",
  ) {
    const now = yield* Clock.currentTimeMillis;
    const [state] = yield* sql<{
      attempts: number;
    }>`SELECT attempts FROM amicited_tracking_sync WHERE project_id = ${projectId}`;
    const attempts = state?.attempts ?? 0;
    const wait =
      problem === "offline" ||
      problem === "signed_out" ||
      problem === "error" ||
      problem === "pass_invalid"
        ? syncBackoff(attempts)
        : problem === "rate_limited"
          ? Math.min(HOUR, syncBackoff(attempts))
          : BLOCKED_RETRY;
    yield* setProblem(projectId, problem, now + wait, attempts + 1);
    return true;
  });

  const drainProject = Effect.fn("TrackingSync.drainProject")(function* (projectId: string) {
    const domain = (yield* domains()).find((d) => d.projectId === projectId);
    if (!cloud.account || !domain?.workspaceId)
      return yield* setProblem(projectId, "not_linked", 0, 0);
    const workspaceId = domain.workspaceId;
    const client = cloud.account.client(workspaceId);
    const today = () => Clock.currentTimeMillis.pipe(Effect.map((now) => iso(now).slice(0, 10)));
    let domainId = domain.domainId;
    if (!domainId) {
      // The day pass lists the workspace's domains, which a free workspace cannot list otherwise.
      const pass = yield* dayPass(client, workspaceId, yield* today());
      if ("problem" in pass) return yield* pause(projectId, pass.problem);
      yield* Effect.promise(() => cloud.domains!.rememberDomain(projectId, pass.result));
      domainId = (yield* domains()).find((d) => d.projectId === projectId)?.domainId;
      if (!domainId) return yield* pause(projectId, "not_linked");
    }
    let changed = false;
    let renewed = false;
    const known = new Map<string, string | null>();
    for (let batch = 0; batch < MAX_BATCHES; batch++) {
      const now = yield* Clock.currentTimeMillis;
      // Answers the cloud refused as a malformed batch go one at a time, after the rest.
      const due = (day: string, solo: number) =>
        sql<OutboxRow>`SELECT key, prompt, payload, attempts FROM amicited_tracking_outbox WHERE project_id = ${projectId} AND state = 'pending' AND next_at <= ${now} AND substr(checked_at, 1, 10) LIKE ${day} AND solo = ${solo} ORDER BY checked_at, rowid LIMIT ${solo ? 1 : SYNC_BATCH}`;
      let day = "%";
      if (free.has(workspaceId)) {
        // A pass covers today or yesterday, so older answers can no longer reach a free workspace.
        const yesterday = iso(now - 24 * HOUR).slice(0, 10);
        yield* sql`UPDATE amicited_tracking_outbox SET state = 'dropped', outcome = 'pass_expired', payload = '' WHERE project_id = ${projectId} AND state = 'pending' AND substr(checked_at, 1, 10) < ${yesterday}`;
        const [first] = [...(yield* due("%", 0)), ...(yield* due("%", 1))];
        if (!first) break;
        day = ((yield* decodeResult(first.payload)) as LocalResult).checked_at.slice(0, 10);
      }
      let rows = yield* due(day, 0);
      if (!rows.length) rows = yield* due(day, 1);
      if (!rows.length) break;
      let problem: SyncProblem | null;
      if (free.has(workspaceId)) {
        const pass = yield* dayPass(client, workspaceId, day);
        problem =
          "problem" in pass
            ? pass.problem
            : yield* upload(
                projectId,
                client,
                workspaceId,
                { domain_id: domainId, day_pass: pass.pass },
                "submit_free_local_results",
                rows,
                known,
              );
        // A refused pass must not pin a workspace to free uploads after its plan recovers.
        if (problem === "no_plan" || problem === "no_credits") free.delete(workspaceId);
        if (problem === "pass_invalid" && !renewed) {
          passes.delete(`${workspaceId}|${day}`);
          renewed = true;
          continue;
        }
      } else {
        problem = yield* upload(
          projectId,
          client,
          workspaceId,
          { domain_id: domainId },
          "submit_local_results",
          rows,
          known,
        );
        if (problem === "no_plan" || problem === "no_credits") {
          free.add(workspaceId);
          continue;
        }
      }
      changed = true;
      if (problem === "malformed") {
        // One bad answer fails the whole batch; send them one by one, and drop one that fails alone.
        for (const row of rows)
          yield* rows.length > 1
            ? sql`UPDATE amicited_tracking_outbox SET solo = 1 WHERE project_id = ${projectId} AND key = ${row.key}`
            : sql`UPDATE amicited_tracking_outbox SET state = 'dropped', outcome = 'malformed', payload = '' WHERE project_id = ${projectId} AND key = ${row.key}`;
        continue;
      }
      if (problem) return yield* pause(projectId, problem);
    }
    return changed;
  });

  /** Uploads every due answer; true when anything a viewer sees changed. */
  const drain = Effect.fn("TrackingSync.drain")(function* () {
    return yield* lock.withPermits(1)(
      Effect.gen(function* () {
        const now = yield* Clock.currentTimeMillis;
        // An hour's margin keeps an answer from crossing the cloud's cutoff in flight.
        const expired = iso(now - SYNC_WINDOW_MS + HOUR);
        yield* sql`UPDATE amicited_tracking_outbox SET state = 'dropped', outcome = 'too_old', payload = '' WHERE state = 'pending' AND checked_at < ${expired}`;
        yield* sql`DELETE FROM amicited_tracking_outbox WHERE state != 'pending' AND checked_at < ${iso(now - SYNC_WINDOW_MS - 7 * 24 * HOUR)}`;
        const projects = yield* sql<{
          project_id: string;
        }>`SELECT DISTINCT o.project_id FROM amicited_tracking_outbox o LEFT JOIN amicited_tracking_sync s ON s.project_id = o.project_id WHERE o.state = 'pending' AND o.next_at <= ${now} AND COALESCE(s.retry_at, 0) <= ${now}`;
        let changed = false;
        for (const { project_id } of projects)
          changed = (yield* drainProject(project_id)) || changed;
        return changed;
      }),
    );
  });

  const status = Effect.fn("TrackingSync.status")(function* () {
    const rows = yield* sql<{
      project_id: string;
      pending: number;
      skipped: number;
      over_limit: number;
      problem: SyncProblem | "not_linked" | null;
      synced_at: string | null;
    }>`SELECT o.project_id, SUM(o.state = 'pending') AS pending, SUM(o.state = 'dropped') AS skipped, COUNT(DISTINCT CASE WHEN o.state = 'dropped' AND o.outcome = 'prompt_limit_reached' THEN o.prompt END) AS over_limit, s.problem, s.synced_at FROM amicited_tracking_outbox o LEFT JOIN amicited_tracking_sync s ON s.project_id = o.project_id GROUP BY o.project_id`;
    return rows.map((r): TrackingSync => {
      const problem =
        r.problem === "malformed" || r.problem === "pass_invalid" ? "error" : r.problem;
      const pending = Number(r.pending);
      return {
        projectId: r.project_id,
        ...(reports.get(r.project_id)?.visible
          ? { visibleAnswerAt: reports.get(r.project_id)!.checkedAt }
          : {}),
        state: problem ?? (pending ? "pending" : r.synced_at ? "synced" : "error"),
        message: problem
          ? syncMessages[problem]
          : pending
            ? `${pending} ${pending === 1 ? "result" : "results"} waiting to upload to AmICited.`
            : r.synced_at
              ? "Synced to AmICited."
              : "No results were uploaded to AmICited.",
        lastSyncedAt: r.synced_at,
        pending,
        skipped: Number(r.skipped),
        overLimit: Number(r.over_limit),
      };
    });
  });

  return { enqueue, drain, status, checkReports };
});
export type TrackingSyncEngine = Effect.Success<ReturnType<typeof makeTrackingSync>>;
