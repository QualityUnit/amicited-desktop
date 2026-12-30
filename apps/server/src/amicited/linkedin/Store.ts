import * as SecureRandom from "effect/crypto/SecureRandom";
import {
  LinkedInAsset,
  LinkedInFailure,
  LinkedInJob,
  LinkedInSessionAction,
} from "@amicited/cloud-client/linkedin";
import { LinkedInAccount, LinkedInId } from "@amicited/cloud-client/linkedinDirectory";
import { assistedIdentity } from "@amicited/cloud-client/linkedinMember";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type { Session } from "./Directory.ts";

export const Profile = Schema.Struct({
  account: LinkedInAccount,
  identity_id: LinkedInId,
  profile_id: LinkedInId,
  label: Schema.String,
  kind: Schema.Literals(["assisted", "member_api"]),
  consent: Schema.Boolean,
  revoking: Schema.optionalKey(Schema.Boolean),
  restricted_until: Schema.NullOr(Schema.Number),
});
export type Profile = typeof Profile.Type;
const StoredJob = Schema.Struct({
  ...LinkedInJob.fields,
  project_id: Schema.NullOr(Schema.String),
  thread_id: Schema.NullOr(Schema.String),
  dispatch_id: LinkedInId,
  profile_id: LinkedInId,
  task_id: Schema.NullOr(LinkedInId),
  receipt: Schema.NullOr(Schema.String),
});
export type StoredJob = typeof StoredJob.Type;
const Prompt = Schema.Union([
  Schema.Struct({ job_id: LinkedInId, thread_id: Schema.optionalKey(Schema.String) }),
  Schema.Struct({
    account_id: LinkedInId,
    action: LinkedInSessionAction,
    thread_id: Schema.optionalKey(Schema.String),
  }),
]);
type Prompt = typeof Prompt.Type;
const encodeProfile = Schema.encodeEffect(Schema.fromJsonString(Profile));
const decodeProfile = Schema.decodeUnknownEffect(Schema.fromJsonString(Profile));
const encodeJob = Schema.encodeEffect(Schema.fromJsonString(StoredJob));
const decodeJob = Schema.decodeUnknownEffect(Schema.fromJsonString(StoredJob));
const encodePrompt = Schema.encodeEffect(Schema.fromJsonString(Prompt));
const decodePrompt = Schema.decodeUnknownEffect(Schema.fromJsonString(Prompt));
const key = (scope: Session) => `${scope.id}:${scope.email}`;
const conflict = () => new LinkedInFailure({ message: "STALE_REVISION" });

function isArticleImage(data: Buffer, mime: LinkedInAsset["mime"]) {
  const fits = (width: number, height: number) =>
    width > 0 && height > 0 && width * height <= 40_000_000;
  if (mime === "image/png") {
    return (
      data.length >= 57 &&
      data.subarray(0, 16).toString("hex") === "89504e470d0a1a0a0000000d49484452" &&
      data.subarray(-12).toString("hex") === "0000000049454e44ae426082" &&
      data.includes("IDAT", 33) &&
      fits(data.readUInt32BE(16), data.readUInt32BE(20))
    );
  }
  if (
    data.length < 16 ||
    data.readUInt16BE() !== 0xffd8 ||
    data.readUInt16BE(data.length - 2) !== 0xffd9
  )
    return false;
  let validSize = false;
  for (let offset = 2; offset + 4 < data.length;) {
    if (data[offset] !== 0xff) return false;
    if (data[offset + 1] === 0xff) {
      offset++;
      continue;
    }
    const marker = data[offset + 1]!;
    const length = data.readUInt16BE(offset + 2);
    if (length < 2 || offset + 2 + length > data.length - 2) return false;
    if (marker === 0xda) return validSize && length >= 6;
    if (marker >= 0xc0 && marker <= 0xc3) {
      if (length < 8 || !fits(data.readUInt16BE(offset + 7), data.readUInt16BE(offset + 5)))
        return false;
      validSize = true;
    }
    offset += 2 + length;
  }
  return false;
}

export const makeStore = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const random = yield* SecureRandom.SecureRandom;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_host (id INTEGER PRIMARY KEY, device_id TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_cooldown (id INTEGER PRIMARY KEY, until_ms INTEGER NOT NULL)`;
  const checkCooldown = Effect.fn("LinkedIn.checkCooldown")(function* (now: number) {
    const [active] = yield* sql<{
      until_ms: number;
    }>`SELECT until_ms FROM amicited_linkedin_cooldown WHERE id=1 AND until_ms>${now}`;
    if (active)
      return yield* new LinkedInFailure({
        message: "RATE_LIMITED",
        retryAfter: Math.ceil((active.until_ms - now) / 1000),
      });
  });
  const coolDown = (until: number) =>
    sql`INSERT INTO amicited_linkedin_cooldown VALUES(1,${until}) ON CONFLICT(id) DO UPDATE SET until_ms=max(until_ms,excluded.until_ms)`;
  yield* sql`INSERT OR IGNORE INTO amicited_linkedin_host VALUES(1, ${yield* random.uuidV4()})`;
  const [host] = yield* sql<{
    device_id: string;
  }>`SELECT device_id FROM amicited_linkedin_host WHERE id=1`;
  if (!host) return yield* new LinkedInFailure({ message: "STORAGE_UNAVAILABLE" });
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_namespace (id INTEGER PRIMARY KEY, namespace TEXT NOT NULL)`;
  yield* sql`INSERT OR IGNORE INTO amicited_linkedin_namespace VALUES(1, ${yield* random.uuidV4()})`;
  const [local] = yield* sql<{
    namespace: string;
  }>`SELECT namespace FROM amicited_linkedin_namespace WHERE id=1`;
  if (!local) return yield* new LinkedInFailure({ message: "STORAGE_UNAVAILABLE" });
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_profiles (owner TEXT NOT NULL, account_id TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(owner,account_id))`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_retired (owner TEXT NOT NULL, profile_id TEXT PRIMARY KEY)`;
  const retired = Effect.fn("LinkedIn.retired")(function* (scope: Session) {
    const rows = yield* sql<{
      profile_id: string;
    }>`SELECT profile_id FROM amicited_linkedin_retired WHERE owner=${key(scope)}`;
    return rows.map((p) => p.profile_id);
  });
  const cleared = (scope: Session, id: string) =>
    sql`DELETE FROM amicited_linkedin_retired WHERE owner=${key(scope)} AND profile_id=${id}`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_jobs (owner TEXT NOT NULL, job_id TEXT NOT NULL, revision INTEGER NOT NULL, run_at INTEGER NOT NULL, state TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY(owner,job_id))`;
  yield* sql`CREATE INDEX IF NOT EXISTS amicited_linkedin_due ON amicited_linkedin_jobs(owner,state,run_at)`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_attempts (task_id TEXT PRIMARY KEY, job_id TEXT NOT NULL, attempt INTEGER NOT NULL, UNIQUE(job_id,attempt))`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_requests (owner TEXT NOT NULL, request_id TEXT NOT NULL, digest TEXT NOT NULL, result TEXT NOT NULL, PRIMARY KEY(owner,request_id))`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_prompts (owner TEXT PRIMARY KEY,value TEXT NOT NULL)`;
  yield* sql`CREATE TABLE IF NOT EXISTS amicited_linkedin_assets (owner TEXT NOT NULL,asset_id TEXT NOT NULL,thread_id TEXT,mime TEXT NOT NULL,bytes INTEGER NOT NULL,data TEXT NOT NULL,PRIMARY KEY(owner,asset_id))`;
  const profiles = Effect.fn("LinkedIn.profiles")(function* (scope: Session) {
    const rows = yield* sql<{
      value: string;
    }>`SELECT value FROM amicited_linkedin_profiles WHERE owner=${key(scope)}`;
    return yield* Effect.forEach(rows, (row) => decodeProfile(row.value));
  });
  const putProfile = Effect.fn("LinkedIn.putProfile")(function* (scope: Session, p: Profile) {
    const value = yield* encodeProfile(p);
    yield* sql`INSERT INTO amicited_linkedin_profiles VALUES(${key(scope)},${p.account.account_id},${value}) ON CONFLICT(owner,account_id) DO UPDATE SET value=excluded.value`;
  });
  const dropProfile = Effect.fn("LinkedIn.dropProfile")(function* (scope: Session, p: Profile) {
    if (p.kind === "assisted")
      yield* sql`INSERT OR IGNORE INTO amicited_linkedin_retired VALUES(${key(scope)},${p.profile_id})`;
    yield* sql`DELETE FROM amicited_linkedin_profiles WHERE owner=${key(scope)} AND account_id=${p.account.account_id}`;
  });
  const jobs = Effect.fn("LinkedIn.jobs")(function* (scope: Session, due?: number) {
    const rows =
      due === undefined
        ? yield* sql<{
            value: string;
          }>`SELECT value FROM amicited_linkedin_jobs WHERE owner=${key(scope)} ORDER BY run_at,job_id`
        : yield* sql<{
            value: string;
          }>`SELECT value FROM amicited_linkedin_jobs WHERE owner=${key(scope)} AND ((state IN ('queued','awaiting_member','awaiting_approval') AND run_at<=${due}) OR state='sending') ORDER BY run_at,job_id`;
    return yield* Effect.forEach(rows, (row) => decodeJob(row.value));
  });
  const putJob = Effect.fn("LinkedIn.putJob")(function* (scope: Session, job: StoredJob) {
    const value = yield* encodeJob(job);
    const owner = key(scope);
    const at = Date.parse(job.run_at);
    if (job.revision === 1) {
      yield* sql`INSERT INTO amicited_linkedin_jobs VALUES(${owner},${job.job_id},1,${at},${job.state},${value})`;
    } else {
      const updated =
        yield* sql`UPDATE amicited_linkedin_jobs SET revision=${job.revision},run_at=${at},state=${job.state},value=${value} WHERE owner=${owner} AND job_id=${job.job_id} AND revision=${job.revision - 1} RETURNING job_id`;
      if (!updated.length) return yield* conflict();
    }
    return job;
  });
  const claim = Effect.fn("LinkedIn.claim")(function* (
    scope: Session,
    job: StoredJob,
    task: string,
  ) {
    return yield* sql.withTransaction(
      Effect.gen(function* () {
        const inserted =
          yield* sql`INSERT OR IGNORE INTO amicited_linkedin_attempts VALUES(${task},${job.job_id},${job.attempt}) RETURNING task_id`;
        if (!inserted.length) return yield* conflict();
        return yield* putJob(scope, {
          ...job,
          revision: job.revision + 1,
          task_id: task,
          state: job.delivery === "assisted" ? "awaiting_member" : "sending",
          reason: null,
          retry_at: null,
        });
      }),
    );
  });
  const removeJob = Effect.fn("LinkedIn.removeJob")(function* (scope: Session, job: StoredJob) {
    const removed =
      yield* sql`DELETE FROM amicited_linkedin_jobs WHERE owner=${key(scope)} AND job_id=${job.job_id} AND revision=${job.revision} RETURNING job_id`;
    if (!removed.length) return yield* conflict();
  });
  const prompt = Effect.fn("LinkedIn.prompt")(function* (scope: Session) {
    const [row] = yield* sql<{
      value: string;
    }>`SELECT value FROM amicited_linkedin_prompts WHERE owner=${key(scope)}`;
    return row ? yield* decodePrompt(row.value) : undefined;
  });
  const setPrompt = Effect.fn("LinkedIn.setPrompt")(function* (
    scope: Session,
    prompt: Prompt | null,
  ) {
    if (prompt)
      yield* sql`INSERT INTO amicited_linkedin_prompts VALUES(${key(scope)},${yield* encodePrompt(prompt)}) ON CONFLICT(owner) DO UPDATE SET value=excluded.value`;
    else yield* sql`DELETE FROM amicited_linkedin_prompts WHERE owner=${key(scope)}`;
  });

  const decodeResult = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
  const encodeResult = Schema.encodeEffect(Schema.fromJsonString(Schema.Unknown));
  const replay = Effect.fn("LinkedIn.replay")(function* (
    scope: Session,
    id: string,
    digest: string,
  ) {
    const [row] = yield* sql<{
      digest: string;
      result: string;
    }>`SELECT digest,result FROM amicited_linkedin_requests WHERE owner=${key(scope)} AND request_id=${id}`;
    if (!row) return undefined;
    if (row.digest !== digest) return yield* new LinkedInFailure({ message: "REQUEST_CONFLICT" });
    return yield* decodeResult(row.result);
  });
  const record = Effect.fn("LinkedIn.record")(function* (
    scope: Session,
    id: string,
    digest: string,
    result: unknown,
  ) {
    yield* sql`INSERT INTO amicited_linkedin_requests VALUES(${key(scope)},${id},${digest},${yield* encodeResult(result)})`;
  });
  const assets = Effect.fn("LinkedIn.assets")(function* (scope: Session, thread?: string) {
    const rows = yield* sql<
      LinkedInAsset & { thread_id: string | null }
    >`SELECT asset_id,thread_id,mime,bytes FROM amicited_linkedin_assets WHERE owner=${key(scope)} ORDER BY rowid DESC`;
    return rows
      .filter((a) => !thread || a.thread_id === thread)
      .map(({ asset_id, mime, bytes }) => ({ asset_id, mime, bytes }));
  });
  const putAsset = Effect.fn("LinkedIn.putAsset")(function* (
    scope: Session,
    file: { data: string; mime: LinkedInAsset["mime"]; thread_id?: string },
  ) {
    const data = Buffer.from(file.data, "base64");
    if (
      data.length > 8388608 ||
      data.toString("base64") !== file.data ||
      !isArticleImage(data, file.mime)
    )
      return yield* new LinkedInFailure({ message: "INVALID_IMAGE" });
    yield* sql`INSERT INTO amicited_linkedin_assets VALUES(${key(scope)},${yield* random.uuidV4()},${file.thread_id ?? null},${file.mime},${data.length},${file.data})`;
  });
  const asset = Effect.fn("LinkedIn.asset")(function* (scope: Session, id: string) {
    const [row] = yield* sql<{
      data: string;
    }>`SELECT data FROM amicited_linkedin_assets WHERE owner=${key(scope)} AND asset_id=${id}`;
    if (!row) return yield* new LinkedInFailure({ message: "ASSET_UNAVAILABLE" });
    return row.data;
  });
  const removeAsset = Effect.fn("LinkedIn.removeAsset")(function* (scope: Session, id: string) {
    yield* sql`DELETE FROM amicited_linkedin_assets WHERE owner=${key(scope)} AND asset_id=${id}`;
  });
  return {
    deviceId: host.device_id,
    assistedId: (scope: Session, label: string) =>
      assistedIdentity(local.namespace, scope.id, label),
    checkCooldown,
    coolDown,
    profiles,
    putProfile,
    dropProfile,
    retired,
    cleared,
    jobs,
    putJob,
    claim,
    removeJob,
    prompt,
    setPrompt,
    replay,
    record,
    assets,
    putAsset,
    asset,
    removeAsset,
    transaction: sql.withTransaction,
  };
});
export type Store = Effect.Success<typeof makeStore>;
