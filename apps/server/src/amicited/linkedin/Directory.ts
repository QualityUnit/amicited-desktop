import { LinkedInFailure } from "@amicited/cloud-client/linkedin";
import {
  LinkedInAccount,
  LinkedInCheck,
  LinkedInDirectory,
  LinkedInId,
  LinkedInTask,
} from "@amicited/cloud-client/linkedinDirectory";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import type { CloudClient } from "@amicited/cloud-client";
import * as Schema from "effect/Schema";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { AmicitedCloud, flowhuntOverride } from "../Cloud.ts";

export type Session = { id: string; email: string };
export type Binding = {
  account_id: string;
  identity_id: string;
  device_id: string;
  revision: number;
};
type Account = {
  workerWorkspace(): Promise<Session | undefined>;
  client(workspaceId: string): { accountAccessToken(): Promise<string> };
};
const errorBody = Schema.Struct({
  error_code: Schema.Literals([
    "AUTH_REQUIRED",
    "FORBIDDEN",
    "DESKTOP_REQUIRED",
    "OPERATOR_REQUIRED",
    "CAPACITY_REACHED",
    "PLAN_REQUIRED",
    "PLAN_LOCKED",
    "CREDIT_REQUIRED",
    "NOT_FOUND",
    "RESERVATION_EXPIRED",
    "REQUEST_RETIRED",
    "STALE_REVISION",
    "REQUEST_CONFLICT",
    "INVALID_STATE",
    "DUPLICATE_IDENTITY",
    "BINDING_MISMATCH",
    "ACCOUNT_PAUSED",
    "INVALID_INPUT",
    "RATE_LIMITED",
    "CHECK_UNAVAILABLE",
  ]),
  retry_after: Schema.optionalKey(Schema.Int),
});
const isId = Schema.is(LinkedInId);
const isFailure = Schema.is(LinkedInFailure);
const decodeError = Schema.decodeUnknownOption(errorBody);
const removal = Schema.Struct({ account_id: LinkedInId, removed: Schema.Literal(true) });
const unavailable = () => new LinkedInFailure({ message: "CLOUD_UNAVAILABLE" });
const access = () => new LinkedInFailure({ message: "SESSION_EXPIRED" });
const checkFields = (binding: Binding) => ({
  device_id: binding.device_id,
  identity_id: binding.identity_id,
  expected_revision: binding.revision,
});

export async function activePublishingWorkspace(
  account: Pick<Account, "workerWorkspace"> | undefined,
  projects: Pick<CloudClient, "domains" | "projects">,
  projectId?: string,
) {
  const current = await account?.workerWorkspace();
  if (!current?.email || !isId(current.id)) throw access();
  if (projectId !== undefined) {
    const domain = domainByProject((await projects.domains?.list()) ?? [], projectId);
    const project = (await projects.projects?.scoped())?.find((p) => p.projectId === projectId);
    if (
      (domain?.workspaceId ?? project?.workspaceId) !== current.id ||
      (domain && project && project.workspaceId !== domain.workspaceId)
    )
      throw new LinkedInFailure({ message: "WORKSPACE_MISMATCH" });
  }
  return current;
}

export class LinkedInDirectoryClient {
  private readonly origin: string;
  private readonly account: Account | undefined;
  private readonly projects: Pick<CloudClient, "domains" | "projects">;
  private readonly send: typeof fetch;
  constructor(
    origin: string,
    account: Account | undefined,
    projects: Pick<CloudClient, "domains" | "projects">,
    send: typeof fetch = fetch,
  ) {
    this.origin = origin;
    this.account = account;
    this.projects = projects;
    this.send = send;
  }

  current(projectId?: string) {
    return activePublishingWorkspace(this.account, this.projects, projectId);
  }

  async confirm(scope: Session) {
    const who = await this.current();
    if (who.id !== scope.id || who.email !== scope.email) throw access();
  }

  private async request<A>(
    scope: Session,
    schema: Schema.Decoder<A>,
    path: string,
    signal: AbortSignal,
    options: { body?: object; query?: Record<string, string>; remove?: boolean } = {},
  ) {
    await this.confirm(scope);
    const token = await this.account
      ?.client(scope.id)
      .accountAccessToken()
      .catch(() => undefined);
    if (!token) throw access();
    await this.confirm(scope);
    const url = new URL(`/v2/amicited/linkedin-accounts${path}`, this.origin);
    url.searchParams.set("workspace_id", scope.id);
    for (const [k, v] of Object.entries(options.query ?? {})) url.searchParams.set(k, v);
    const response = await this.send(url, {
      method: options.remove ? "DELETE" : options.body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body ? { "Content-Type": "application/json" } : {}),
      },
      ...(options.body ? { body: JSON.stringify(options.body) } : {}),
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.body) throw unavailable();
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > (path === "" ? 1_000_000 : 128_000)) throw unavailable();
        chunks.push(value);
      }
    } finally {
      await reader.cancel();
    }
    await this.confirm(scope);
    const data: unknown = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (!response.ok) {
      const error = decodeError(data);
      const code = error._tag === "Some" ? error.value.error_code : "CLOUD_UNAVAILABLE";
      if (response.status === 429) {
        const delay = Math.max(
          Number(response.headers.get("Retry-After")) || 0,
          error._tag === "Some" ? (error.value.retry_after ?? 0) : 0,
        );
        throw new LinkedInFailure({
          message: "RATE_LIMITED",
          retryAfter: Number.isSafeInteger(delay) && delay > 0 ? delay : 3600,
        });
      }
      throw new LinkedInFailure({ message: code });
    }
    return Schema.decodeUnknownSync(schema)(data);
  }

  async list(scope: Session, signal: AbortSignal) {
    const get = (offset: number) =>
      this.request(scope, LinkedInDirectory, "", signal, {
        query: { limit: "50", offset: String(offset) },
      });
    const first = await get(0);
    const items = [...first.items];
    while (items.length < first.total) {
      if (!items.length || items.length >= 10000) throw unavailable();
      const page = await get(items.length);
      if (page.total !== first.total || !page.items.length) throw unavailable();
      items.push(...page.items);
    }
    if (
      items.length !== first.total ||
      items.some((a) => a.workspace_id !== scope.id) ||
      new Set(items.map((a) => a.account_id)).size !== items.length
    )
      throw unavailable();
    return { items, capacity: first.capacity };
  }

  async reserve(scope: Session, requestId: string, signal: AbortSignal) {
    const result = await this.request(scope, LinkedInAccount, "", signal, {
      body: { request_id: requestId },
    });
    if (result.workspace_id !== scope.id) throw unavailable();
    return result;
  }

  async get(scope: Session, id: string, signal: AbortSignal) {
    const result = await this.request(scope, LinkedInAccount, `/${encodeURIComponent(id)}`, signal);
    if (result.workspace_id !== scope.id || result.account_id !== id) throw unavailable();
    return result;
  }

  async bind(
    scope: Session,
    binding: Binding,
    kind: "assisted" | "member_api",
    displayName: string,
    avatar: string | null | undefined,
    signal: AbortSignal,
  ) {
    const result = await this.request(
      scope,
      LinkedInAccount,
      `/${encodeURIComponent(binding.account_id)}/bind`,
      signal,
      {
        body: {
          ...checkFields(binding),
          connection_kind: kind,
          display_name: displayName,
          ...(avatar !== undefined ? { avatar_base64: avatar } : {}),
        },
      },
    );
    if (
      result.workspace_id !== scope.id ||
      result.account_id !== binding.account_id ||
      result.device_id !== binding.device_id ||
      result.connection_kind !== kind ||
      result.display_name !== displayName ||
      (avatar !== undefined && Boolean(result.avatar_base64) !== Boolean(avatar)) ||
      result.state !== "enabled" ||
      result.plan_locked
    )
      throw unavailable();
    return result;
  }

  async check(scope: Session, binding: Binding, signal: AbortSignal) {
    const result = await this.request(
      scope,
      LinkedInCheck,
      `/${encodeURIComponent(binding.account_id)}/check`,
      signal,
      { body: checkFields(binding) },
    );
    if (result.account_id !== binding.account_id || result.revision !== binding.revision)
      throw unavailable();
  }

  async dispatch(scope: Session, binding: Binding, jobId: string, signal: AbortSignal) {
    const result = await this.request(
      scope,
      LinkedInTask,
      `/${encodeURIComponent(binding.account_id)}/dispatch`,
      signal,
      { body: { ...checkFields(binding), job_id: jobId } },
    );
    if (
      result.account_id !== binding.account_id ||
      result.revision !== binding.revision ||
      result.job_id !== jobId ||
      !Number.isFinite(Date.parse(result.expires_at))
    )
      throw unavailable();
    return result;
  }

  async remove(scope: Session, id: string, revision: number, signal: AbortSignal) {
    const result = await this.request(scope, removal, `/${encodeURIComponent(id)}`, signal, {
      remove: true,
      query: { expected_revision: String(revision) },
    });
    if (result.account_id !== id) throw unavailable();
  }
}

export class Directory extends Context.Service<Directory, LinkedInDirectoryClient>()(
  "t3/amicited/linkedin/Directory",
) {}
export const layer = Layer.effect(
  Directory,
  Effect.gen(function* () {
    const root = yield* AmicitedCloud;
    return new LinkedInDirectoryClient(
      (yield* flowhuntOverride()) || "https://api.flowhunt.io",
      root.account,
      root,
    );
  }),
);

export const remote = <A>(run: (signal: AbortSignal) => Promise<A>) =>
  Effect.tryPromise({
    try: run,
    catch: (error) => (isFailure(error) ? error : unavailable()),
  });
