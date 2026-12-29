import { domainByProject } from "./domainModel.ts";
import { formatPlanLabel } from "./formatting.ts";
import { CloudClient, toolData, type SecretStorage } from "./index.ts";
import { CloudDomainError, type DomainConnections } from "./domains.ts";
import * as Schema from "effect/Schema";
import {
  cloudSetupPrompts,
  cloudSetupWebsites,
  domainCreationBlock,
  type DomainCreation,
  canStartOnDesktop,
  domainCreationMessage,
  pageCloudWebsites,
  type DomainPageRequest,
} from "./setup.ts";
import { cloudOnboarding, OnboardingError } from "./onboarding.ts";
export { OnboardingError } from "./onboarding.ts";
import type { SetupAnswers, AccountStatus, AccountWorkspace } from "./rpc.ts";

type Workspace = Schema.Schema.Type<typeof AccountWorkspace>;
type AccountUser = { email: string; name: string; avatarUrl?: string };
type Status = Schema.Schema.Type<typeof AccountStatus>;
export interface SavedAccount {
  workspaces: readonly Workspace[];
  currentWorkspaceId?: string;
}
const ACCOUNT_SECRET = "account";
/** Admins can see every workspace, so sign-in keeps one page and search finds the rest. */
export const WORKSPACE_PAGE_SIZE = 10;
type WorkspaceRow = Pick<Workspace, "id" | "name" | "canCreateDomains" | "ownerEmail">;
/** FlowHunt orders workspaces by name, then id, and resumes after the last one it returned. */
type WorkspaceCursor = { name: string; id: string };
type WorkspaceFilter = {
  name?: string;
  workspaceId?: string;
  after?: WorkspaceCursor;
  limit?: number;
};
const decodeWorkspaceCursor = Schema.decodeUnknownSync(
  Schema.fromJsonString(Schema.Struct({ name: Schema.String, id: Schema.String })),
);

export function accountSignInEnabled(value?: string) {
  return value !== "0";
}

function canCreateDomains(role: unknown) {
  switch (role) {
    case "O":
    case "A":
    case "owner":
    case "admin":
      return true;
    case "E":
    case "G":
    case "M":
    case "T":
    case "editor":
    case "guest":
    case "member":
    case "maintainer":
      return false;
    default:
      return undefined;
  }
}
export function workspaceFromToken(token: string) {
  const claims: unknown = JSON.parse(
    Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
  );
  if (
    !claims ||
    typeof claims !== "object" ||
    !("workspace_id" in claims) ||
    typeof claims.workspace_id !== "string" ||
    !claims.workspace_id.trim()
  )
    throw new Error("The sign-in did not select a workspace.");
  return claims.workspace_id;
}
export function workspaceLabel(email: string) {
  const domain = email.split("@")[1]?.toLowerCase();
  return !domain ||
    /^(gmail.com|googlemail.com|outlook.com|hotmail.com|live.com|yahoo.com|icloud.com|proton.me|protonmail.com|aol.com)$/.test(
      domain,
    )
    ? "Personal workspace"
    : `${domain} workspace`;
}

function workspaceLabels(workspaces: readonly Workspace[]) {
  const counts = new Map<string, number>();
  return workspaces.map(({ name }) => {
    const ordinal = (counts.get(name) ?? 0) + 1;
    counts.set(name, ordinal);
    return ordinal > 1 ? `${name} (${ordinal})` : name;
  });
}

export class AccountConnections {
  private reviews = new Map<
    string,
    { projectId: string; flow: ReturnType<typeof cloudOnboarding>; running: boolean }
  >();
  private saved: SavedAccount = { workspaces: [] };
  private loaded?: Promise<void>;
  private listeners = new Set<() => void>();
  private clients = new Map<string, CloudClient>();
  private catalogPlans = new Set<string>();
  private planRefreshes = new Map<CloudClient, { generation: number; promise: Promise<void> }>();
  private pending: CloudClient | undefined;
  private signInUrl: string | undefined;
  private error: string | undefined;
  private generation = 0;
  private queue: Promise<unknown> = Promise.resolve();
  private readonly options: {
    read(): Promise<SavedAccount>;
    linkedWorkspaceIds?(): Promise<ReadonlySet<string>>;
    write(value: SavedAccount): Promise<void>;
    secrets(id: string): SecretStorage;
    client(
      secrets: SecretStorage,
      open: (url: string) => Promise<void>,
      rejected: () => void,
      target: { endpoint?: string; account?: boolean },
    ): CloudClient;
    /** One FlowHunt sign-in for every workspace, instead of one sign-in per workspace. */
    accountSignIn?: {
      mcpUrl: string;
      workspaces(token: string, filter?: WorkspaceFilter): Promise<ReadonlyArray<WorkspaceRow>>;
      createDomain?(
        token: string,
        workspaceId: string,
        website: string,
        brand: string,
        visibilityOnly: boolean,
      ): ReturnType<typeof createAccountDomain>;
      listDomains(token: string, workspaceId: string): ReturnType<typeof readAccountDomains>;
      workspacePlan(
        token: string,
        workspaceId: string,
      ): ReturnType<typeof readAccountWorkspacePlan>;
    };
    openExternal(url: string): Promise<void>;
    userinfo(token: string): Promise<AccountUser>;
    domains(): DomainConnections | undefined;
  };
  constructor(options: AccountConnections["options"]) {
    this.options = options;
  }
  private async load() {
    await (this.loaded ??= this.options.read().then(async (value) => {
      let workspaces = value.workspaces;
      if (this.options.accountSignIn && workspaces.length > WORKSPACE_PAGE_SIZE) {
        const linked = await this.options.linkedWorkspaceIds?.().catch(() => null);
        if (linked === null) {
          this.saved = value;
          this.error = "Could not read local workspace links. Restart to retry.";
          return;
        }
        workspaces = workspaces.filter(
          (w, index) =>
            index < WORKSPACE_PAGE_SIZE ||
            w.id === value.currentWorkspaceId ||
            w.access !== "unknown" ||
            (w.plan !== "Unknown" && w.plan !== "Free") ||
            w.websites.length > 0 ||
            w.projectIds?.length ||
            linked?.has(w.id),
        );
      }
      this.saved = {
        ...value,
        workspaces: workspaces.map((workspace) =>
          workspace.plan === "Free" && workspace.access === "unknown"
            ? { ...workspace, plan: "Unknown" }
            : workspace,
        ),
      };
      // Plans change in FlowHunt, so an account sign-in rereads them once per launch.
      const selected = value.currentWorkspaceId ?? value.workspaces[0]?.id;
      if (this.options.accountSignIn && selected) void this.refreshPlans(selected);
    }));
  }
  private serial<T>(action: () => Promise<T>) {
    const next = this.queue.then(action);
    this.queue = next.catch(() => {});
    return next;
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  changed() {
    void this.serial(async () => {
      await this.load();
      let modified = false;
      const workspaces = this.saved.workspaces.map((w) => {
        const connection = this.clients.get(w.id)?.connectionSnapshot();
        if (connection?.state !== "connected") return w;
        // A successful MCP read or free upload cannot override the workspace billing catalog.
        if (this.options.accountSignIn && w.access !== "unknown") return w;
        const access =
          connection.access && connection.access !== "unknown" ? connection.access : w.access;
        const plan = this.options.accountSignIn
          ? w.plan
          : (connection.plan ?? (access === w.access ? w.plan : formatPlanLabel(access)));
        if (access === w.access && plan === w.plan) return w;
        modified = true;
        return { ...w, access, plan };
      });
      if (modified) await this.save({ ...this.saved, workspaces });
      else this.notify();
    }).catch(() => {
      this.error = "Could not save account changes. Please try again.";
      this.notify();
    });
  }
  private notify() {
    this.listeners.forEach((listener) => listener());
  }
  private async save(value: SavedAccount) {
    await this.options.write(value);
    this.saved = value;
    this.notify();
  }
  currentId() {
    return this.saved.currentWorkspaceId;
  }
  /** The workspace product usage is counted for: the selected one of a live account sign-in. */
  async usageWorkspace() {
    return (await this.workerWorkspace())?.id;
  }
  async workerWorkspace() {
    if (!this.options.accountSignIn) return undefined;
    await this.load();
    const id = this.saved.currentWorkspaceId ?? this.saved.workspaces[0]?.id;
    const workspace = this.saved.workspaces.find((w) => w.id === id);
    return workspace && !workspace.sessionEnded
      ? { id: workspace.id, email: workspace.email }
      : undefined;
  }
  private secretsFor(id: string) {
    return this.options.secrets(this.options.accountSignIn ? ACCOUNT_SECRET : id);
  }
  client(id: string) {
    let client = this.clients.get(id);
    if (!client) {
      const account = this.options.accountSignIn;
      const target = account ? { endpoint: `${account.mcpUrl}/${id}`, account: true } : {};
      client = this.options.client(
        this.secretsFor(id),
        this.options.openExternal,
        () => {
          void this.serial(async () => {
            await this.load();
            // A client replaced by a new sign-in can still fail late with the old token.
            if (this.clients.get(id) !== client) return;
            // Saving notifies listeners, which re-read status, so an unchanged value would loop.
            if (this.saved.workspaces.find((w) => w.id === id)?.sessionEnded !== false) return;
            await this.save({
              ...this.saved,
              workspaces: this.saved.workspaces.map((w) =>
                w.id === id ? { ...w, sessionEnded: true } : w,
              ),
            });
          });
        },
        target,
      );
      client.plan = () => this.saved.workspaces.find((w) => w.id === id)?.plan;
      this.clients.set(id, client);
    }
    return client;
  }
  async status(): Promise<Status> {
    await this.load();
    const rows = (await this.options.domains()?.metadata()) ?? [];
    let unreadable: string | undefined;
    const shared =
      this.options.accountSignIn && this.saved.workspaces.length
        ? Promise.resolve().then(() => this.options.secrets(ACCOUNT_SECRET).read())
        : undefined;
    const checked = await Promise.all(
      this.saved.workspaces.map(async (w) => {
        let raw: string | undefined;
        try {
          raw = await (shared ?? this.secretsFor(w.id).read());
        } catch (error) {
          unreadable = error instanceof Error ? error.message : String(error);
          return w;
        }
        if (!raw) return { ...w, sessionEnded: true };
        // Only a new sign-in revives an ended session, so its dead token is not retried.
        if (w.sessionEnded) return w;
        // Account workspaces share one token, so only the current one needs a live check.
        if (this.options.accountSignIn && w.id !== this.currentId()) return w;
        const connection = await this.client(w.id).status();
        return connection.state === "disconnected" ? { ...w, sessionEnded: true } : w;
      }),
    );
    await this.queue;
    const byId = new Map(this.saved.workspaces.map((w) => [w.id, w]));
    const usable = checked.flatMap((workspace) => {
      const saved = byId.get(workspace.id);
      return saved
        ? [{ ...saved, sessionEnded: workspace.sessionEnded || saved.sessionEnded }]
        : [];
    });
    const labels = workspaceLabels(usable);
    const linked = new Map<string, Array<(typeof rows)[number]>>();
    for (const row of rows) {
      if (!row.workspaceId) continue;
      const group = linked.get(row.workspaceId);
      if (group) group.push(row);
      else linked.set(row.workspaceId, [row]);
    }
    const current = usable.find((w) => w.id === this.currentId());
    const problem = unreadable ?? this.error;
    return {
      state: !current ? "signed_out" : current.sessionEnded ? "session_ended" : "signed_in",
      workspaces: usable.map((w, index) => ({
        ...w,
        name: labels[index]!,
        plan: formatPlanLabel(w.access, w.plan),
        websites: (linked.get(w.id) ?? []).map((d) => d.hostname),
        projectIds: (linked.get(w.id) ?? []).map((d) => d.projectId),
      })),
      ...(current ? { currentWorkspaceId: current.id } : {}),
      signingIn: !!this.pending,
      accountWide: !!this.options.accountSignIn,
      ...(problem ? { error: problem } : {}),
    };
  }
  async addWorkspace() {
    await this.load();
    if (this.pending) return this.status();
    const generation = ++this.generation;
    let raw: string | undefined;
    const temporary: SecretStorage = {
      read: async () => raw,
      write: async (value) => {
        raw = value;
      },
      clear: async () => {
        raw = undefined;
      },
    };
    const account = this.options.accountSignIn;
    const client = this.options.client(
      temporary,
      async (url) => {
        this.signInUrl = url;
        await this.options.openExternal(url);
      },
      () => {},
      account ? { endpoint: account.mcpUrl, account: true } : {},
    );
    this.pending = client;
    this.error = undefined;
    this.notify();
    void (async () => {
      try {
        const connection = await client.connectOAuth();
        if (generation !== this.generation) return;
        if (connection.state !== "connected" || !raw)
          throw new Error(
            connection.state === "error" ? connection.message : "Sign-in did not finish.",
          );
        const credential = JSON.parse(raw) as { tokens?: { access_token?: string } };
        const token = credential.tokens?.access_token;
        if (!token) throw new Error("Sign in with an AmICited account.");
        if (account) {
          await this.finishAccountSignIn(account, token, raw, generation);
          return;
        }
        const id = workspaceFromToken(token);
        const user = await this.options.userinfo(token);
        const workspace: Workspace = {
          id,
          name: workspaceLabel(user.email),
          email: user.email,
          userName: user.name,
          ...(user.avatarUrl ? { avatarUrl: user.avatarUrl } : {}),
          plan: formatPlanLabel(connection.access, connection.plan),
          access: connection.access ?? "unknown",
          sessionEnded: false,
          attentionCount: 0,
          websites: [],
        };
        await this.serial(async () => {
          if (generation !== this.generation) return;
          await this.clients.get(id)?.close();
          this.clients.delete(id);
          await this.options.secrets(id).write(raw!);
          await this.save({
            workspaces: [...this.saved.workspaces.filter((w) => w.id !== id), workspace],
            currentWorkspaceId: id,
          });
        });
      } catch (error) {
        if (generation === this.generation)
          this.error = error instanceof Error ? error.message : "Could not sign in. Try again.";
      } finally {
        await client.close();
        if (generation === this.generation) {
          this.pending = undefined;
          this.signInUrl = undefined;
          this.notify();
        }
      }
    })();
    return this.status();
  }
  private async finishAccountSignIn(
    account: NonNullable<AccountConnections["options"]["accountSignIn"]>,
    token: string,
    raw: string,
    generation: number,
  ) {
    const [user, firstPage] = await Promise.all([
      this.options.userinfo(token),
      account.workspaces(token),
    ]);
    if (!firstPage.length) throw new Error("Create a workspace in AmICited, then sign in again.");
    const local = (await this.options.domains()?.metadata()) ?? [];
    const kept = new Set(
      [this.saved.currentWorkspaceId, ...local.map((d) => d.workspaceId)].filter(
        (id): id is string => !!id && !firstPage.some((w) => w.id === id),
      ),
    );
    const listed = [
      ...firstPage,
      ...(
        await Promise.all(
          [...kept].map((workspaceId) =>
            account.workspaces(token, { workspaceId }).catch(() => []),
          ),
        )
      ).flat(),
    ];
    const selected = await this.serial(async () => {
      if (generation !== this.generation) return;
      await Promise.all([...this.clients.values()].map((c) => c.close()));
      this.clients.clear();
      this.catalogPlans.clear();
      await this.options.secrets(ACCOUNT_SECRET).write(raw);
      const previous = new Map(this.saved.workspaces.map((w) => [w.id, w]));
      const workspaces = listed.map((w) => accountWorkspace(w, user, previous.get(w.id)));
      const current = this.saved.currentWorkspaceId;
      const selected = workspaces.find((w) => w.id === current) ?? workspaces[0]!;
      await this.save({ workspaces, currentWorkspaceId: selected.id });
      return selected.id;
    });
    if (selected) await this.refreshPlans(selected);
  }
  private refreshPlans(id: string, avatar = true) {
    const account = this.options.accountSignIn;
    if (!account) return;
    const generation = this.generation;
    const client = this.client(id);
    const pending = this.planRefreshes.get(client);
    let plans = pending?.generation === generation ? pending.promise : undefined;
    if (!plans) {
      const promise = this.readPlans(id, account, client, generation).finally(() => {
        if (this.planRefreshes.get(client)?.promise === promise) this.planRefreshes.delete(client);
      });
      this.planRefreshes.set(client, { generation, promise });
      plans = promise;
    }
    return avatar
      ? Promise.all([plans, this.refreshAvatar(client, generation)]).then(() => {})
      : plans;
  }
  // The avatar can change in FlowHunt too, and sessions saved before it was read have none.
  private async refreshAvatar(client: CloudClient, generation: number) {
    const avatarUrl = await (async () =>
      (await this.options.userinfo(await client.accountAccessToken())).avatarUrl)().catch(
      () => undefined,
    );
    if (!avatarUrl) return;
    await this.serial(async () => {
      if (
        generation !== this.generation ||
        this.saved.workspaces.every((w) => w.avatarUrl === avatarUrl)
      )
        return;
      await this.save({
        ...this.saved,
        workspaces: this.saved.workspaces.map((w) => ({ ...w, avatarUrl })),
      });
    }).catch(() => {});
  }
  private async readPlans(
    id: string,
    account: NonNullable<AccountConnections["options"]["accountSignIn"]>,
    client: CloudClient,
    generation: number,
  ) {
    const plans = new Map<
      string,
      Partial<Pick<Workspace, "access" | "plan" | "canCreateDomains">>
    >();
    const catalogPlans = new Set<string>();
    const data = toolData(await client.call("list_workspaces", {}).catch(() => undefined));
    const rows = (data as { workspaces?: unknown } | undefined)?.workspaces;
    if (Array.isArray(rows)) {
      for (const row of rows as Array<Record<string, unknown>>) {
        if (typeof row?.workspace_id !== "string") continue;
        const access = row.access === "full" || row.access === "free" ? row.access : undefined;
        const name = typeof row.plan === "string" ? row.plan.trim() : "";
        const plan = name
          ? name[0]!.toUpperCase() + name.slice(1)
          : row.plan === null
            ? "Free"
            : undefined;
        const canCreate = canCreateDomains(row.role);
        if (plan) catalogPlans.add(row.workspace_id);
        plans.set(row.workspace_id, {
          ...(access === undefined ? {} : { access }),
          ...(plan === undefined ? {} : { plan }),
          ...(canCreate === undefined ? {} : { canCreateDomains: canCreate }),
        });
      }
    }
    // Admin search can find workspaces outside the memberships returned by MCP; every saved
    // one shows in the sidebar, so each needs its own plan.
    const unlisted = new Set([
      id,
      ...(Array.isArray(rows) ? this.saved.workspaces.map((w) => w.id) : []),
    ]);
    await Promise.all(
      [...unlisted]
        .filter((workspaceId) => !plans.get(workspaceId)?.plan)
        .map(async (workspaceId) => {
          const catalogEntry = plans.get(workspaceId);
          const plan = await (async () => {
            const token = await client.accountAccessToken();
            return account.workspacePlan(token, workspaceId);
          })().catch(() => undefined);
          if (plan) plans.set(workspaceId, { ...catalogEntry, ...plan });
        }),
    );
    try {
      await this.serial(async () => {
        if (generation !== this.generation) return;
        if (Array.isArray(rows)) {
          this.catalogPlans = new Set(
            this.saved.workspaces.filter((w) => catalogPlans.has(w.id)).map((w) => w.id),
          );
        }
        const workspaces = this.saved.workspaces.map((w) => ({ ...w, ...plans.get(w.id) }));
        // Website loads refresh often, so an unchanged result skips the write and status push.
        if (JSON.stringify(workspaces) === JSON.stringify(this.saved.workspaces)) return;
        await this.save({ ...this.saved, workspaces });
      });
    } catch {
      /* A plan refresh is optional for an active sign-in. */
    }
  }
  async cancelSignIn() {
    ++this.generation;
    const pending = this.pending;
    this.pending = undefined;
    this.signInUrl = undefined;
    await pending?.close();
    this.notify();
    return this.status();
  }
  async reopenSignIn() {
    if (this.signInUrl) await this.options.openExternal(this.signInUrl);
    return this.status();
  }
  /** One page of the account's workspaces; `cursor` continues from a previous page. */
  async searchWorkspaces(
    query: string,
    cursor?: string,
  ): Promise<{ workspaces: WorkspaceRow[]; nextCursor?: string }> {
    await this.load();
    const account = this.options.accountSignIn;
    const current = this.saved.workspaces.find((w) => w.id === this.currentId());
    const name = query.trim();
    // Without an account sign-in, the saved workspaces are every workspace there is.
    if (!account) {
      const labels = workspaceLabels(this.saved.workspaces);
      const all = this.saved.workspaces.map((w, index) => ({
        id: w.id,
        name: labels[index]!,
        ...(w.canCreateDomains === undefined ? {} : { canCreateDomains: w.canCreateDomains }),
        ...(w.ownerEmail === undefined ? {} : { ownerEmail: w.ownerEmail }),
      }));
      const matched = all.filter((w) => w.name.toLowerCase().includes(name.toLowerCase()));
      const start = Number(cursor) || 0;
      const end = start + WORKSPACE_PAGE_SIZE;
      return {
        workspaces: matched.slice(start, end),
        ...(end < matched.length ? { nextCursor: String(end) } : {}),
      };
    }
    if (!current) return { workspaces: [] };
    const generation = this.generation;
    const client = this.client(current.id);
    const token = await client.accountAccessToken();
    // One extra row tells whether another page follows.
    const rows = await account.workspaces(token, {
      ...(name ? { name } : {}),
      ...(cursor ? { after: decodeWorkspaceCursor(cursor) } : {}),
      limit: WORKSPACE_PAGE_SIZE + 1,
    });
    if (generation !== this.generation || this.clients.get(current.id) !== client) {
      return { workspaces: [] };
    }
    const page = rows.slice(0, WORKSPACE_PAGE_SIZE);
    const last = page.at(-1);
    return {
      workspaces: page.map((w) => ({ ...w, name: w.name || workspaceLabel(current.email) })),
      ...(rows.length > page.length && last
        ? { nextCursor: JSON.stringify({ name: last.name, id: last.id }) }
        : {}),
    };
  }
  /** The ids of every signed-in workspace; their websites all show together. */
  workspaceIds() {
    return this.saved.workspaces.map((w) => w.id);
  }
  /** A saved workspace, or one an account sign-in reaches through search, saved for later. */
  private async knownWorkspace(id: string) {
    const refreshPlan = await this.serial(async () => {
      await this.load();
      if (this.saved.workspaces.some((w) => w.id === id)) return false;
      const account = this.options.accountSignIn;
      const current = this.saved.workspaces.find((w) => w.id === this.currentId());
      if (!account || !current) throw new Error("Workspace not available.");
      const token = await this.client(current.id).accountAccessToken();
      const [found] = await account.workspaces(token, { workspaceId: id });
      if (found?.id !== id) throw new Error("Workspace not available.");
      const selected = accountWorkspace(found, { email: current.email, name: current.userName });
      await this.save({ ...this.saved, workspaces: [...this.saved.workspaces, selected] });
      return !this.catalogPlans.has(id);
    });
    if (refreshPlan) await this.refreshPlans(id);
    return id;
  }
  async selectWorkspace(id: string) {
    await this.load();
    const generation = this.generation;
    const account = this.options.accountSignIn;
    const current = this.saved.workspaces.find((w) => w.id === this.currentId());
    if (!current || current.sessionEnded || this.pending)
      throw new Error("Workspace not available.");
    const saved = this.saved.workspaces.find((w) => w.id === id);
    if (!account && !saved) throw new Error("Workspace not available.");
    const client = this.client(account ? current.id : id);
    const row = account
      ? (await account.workspaces(await client.accountAccessToken(), { workspaceId: id })).find(
          (w) => w.id === id,
        )
      : undefined;
    if (account ? !row : (await client.status()).state !== "connected")
      throw new Error("Workspace not available.");

    await this.serial(async () => {
      if (generation !== this.generation || this.clients.get(account ? current.id : id) !== client)
        throw new Error("Workspace not available.");
      const previous = this.saved.workspaces.find((w) => w.id === id);
      const selected = row
        ? accountWorkspace(
            row,
            {
              email: current.email,
              name: current.userName,
              ...(current.avatarUrl ? { avatarUrl: current.avatarUrl } : {}),
            },
            previous,
          )
        : previous;
      if (!selected) throw new Error("Workspace not available.");
      await this.save({
        workspaces: previous
          ? this.saved.workspaces.map((w) => (w.id === id ? selected : w))
          : [...this.saved.workspaces, selected],
        currentWorkspaceId: id,
      });
    });
    if (!this.catalogPlans.has(id)) void this.refreshPlans(id);
    return this.status();
  }
  async removeWorkspace(id: string) {
    await this.cancelSignIn();
    const switchedTo = await this.serial(async () => {
      await this.load();
      if (this.options.accountSignIn) await this.clients.get(id)?.close();
      else {
        const result = await this.client(id).disconnect();
        if (result.state === "error") throw new Error(result.message);
      }
      this.clients.delete(id);
      const workspaces = this.saved.workspaces.filter((w) => w.id !== id);
      if (!workspaces.length) await this.endAccountSession();
      const removedCurrent = this.currentId() === id;
      const currentWorkspaceId = removedCurrent ? workspaces[0]?.id : this.currentId();
      await this.save({ workspaces, ...(currentWorkspaceId ? { currentWorkspaceId } : {}) });
      if (
        removedCurrent &&
        currentWorkspaceId &&
        this.options.accountSignIn &&
        !this.catalogPlans.has(currentWorkspaceId)
      )
        return currentWorkspaceId;
    });
    if (switchedTo) await this.refreshPlans(switchedTo);
    return this.status();
  }
  async signOut() {
    this.reviews.clear();
    await this.cancelSignIn();
    for (const w of this.saved.workspaces) await this.removeWorkspace(w.id);
    await this.endAccountSession();
    return this.status();
  }
  /** Revokes the shared account token at FlowHunt and clears it from the keyring. */
  private async endAccountSession() {
    const account = this.options.accountSignIn;
    if (!account) return;
    const client = this.options.client(
      this.options.secrets(ACCOUNT_SECRET),
      this.options.openExternal,
      () => {},
      { endpoint: account.mcpUrl, account: true },
    );
    try {
      const result = await client.disconnect();
      if (result.state === "error") throw new Error(result.message);
    } finally {
      await client.close();
    }
  }
  private async websiteWorkspace(workspaceId?: string) {
    await this.load();
    const id = workspaceId ?? this.currentId();
    if (!id) throw new Error("Workspace not available.");
    return this.knownWorkspace(id);
  }
  async listCloudDomains(workspaceId?: string, refreshPlan = false) {
    const id = await this.websiteWorkspace(workspaceId);
    const account = this.options.accountSignIn;
    if (account) {
      const current = this.currentId() ?? id;
      const websites = this.client(current)
        .accountAccessToken()
        .then((token) => account.listDomains(token, id));
      const [result] = await Promise.all([
        websites,
        refreshPlan ? this.refreshPlans(current, false) : undefined,
      ]);
      return result;
    }
    const result = await this.client(id).call("list_domains", {});
    if (result.isError) throw new Error("Could not read this workspace's websites.");
    return cloudSetupWebsites(toolData(result), id);
  }
  async pageCloudDomains(
    workspaceId: string | undefined,
    { refreshPlan = false, ...page }: DomainPageRequest & { refreshPlan?: boolean } = {},
  ) {
    return pageCloudWebsites(await this.listCloudDomains(workspaceId, refreshPlan), page);
  }
  async resolveCloudDomain(
    workspaceId: string,
    hostname: string,
    brand: string,
    domainId?: string,
    creation: DomainCreation = "cloud",
  ) {
    const websites = await this.listCloudDomains(workspaceId);
    const existing = websites.find((website) => website.hostname === hostname && website.domainId);
    if (domainId) {
      if (existing?.domainId !== domainId)
        throw new CloudDomainError("This domain is no longer available in its workspace.");
      return domainId;
    }
    // A previous attempt may have created the domain before the local project was saved.
    if (existing?.domainId) return existing.domainId;
    const workspace = this.saved.workspaces.find((row) => row.id === workspaceId);
    if (!workspace)
      throw new CloudDomainError("This workspace is no longer available. Reopen the domain form.");
    if (creation === "desktop" && canStartOnDesktop(workspace, websites.length)) return undefined;
    const block = domainCreationBlock(workspace, websites.length);
    if (block) throw new CloudDomainError(domainCreationMessage[block]);
    const account = this.options.accountSignIn;
    const client = this.client(workspaceId);
    const token = account?.createDomain
      ? await this.client(this.currentId() ?? workspaceId).accountAccessToken()
      : undefined;
    const created =
      account?.createDomain && token
        ? await account.createDomain(token, workspaceId, hostname, brand, creation === "visibility")
        : toolData(
            await client.call("create_domain", {
              create_request: { homepage_url: `https://${hostname}`, brand_name: brand },
            }),
          );
    const [website] = cloudSetupWebsites([created], workspaceId);
    if (!website?.domainId || website.hostname !== hostname)
      throw new CloudDomainError(
        "Could not confirm the cloud domain. Refresh the website list and try again.",
      );
    return website.domainId;
  }
  async prepareSetup(projectId: string, country: string, suggest: boolean) {
    await this.load();
    const account = this.options.accountSignIn;
    const site = domainByProject((await this.options.domains()?.metadata()) ?? [], projectId);
    if (!account || !site?.domainId || !site.workspaceId)
      throw new OnboardingError("Connect this website to your AmICited account first.");
    const { workspaceId, domainId, hostname, brand } = site;
    const client = this.client(workspaceId);
    const token = async () => {
      const workspace = this.saved.workspaces.find((w) => w.id === workspaceId);
      const current = domainByProject((await this.options.domains()?.metadata()) ?? [], projectId);
      if (
        !workspace ||
        workspace.sessionEnded ||
        current?.domainId !== domainId ||
        current.workspaceId !== workspaceId ||
        this.clients.get(workspaceId) !== client
      )
        throw new OnboardingError("This website or account changed. Open setup again.");
      return client.accountAccessToken();
    };
    const flow = cloudOnboarding(account.mcpUrl, token, { workspaceId, domainId, hostname, brand });
    const review = await flow.prepare(country, suggest);
    if (this.reviews.size >= 16) this.reviews.delete(this.reviews.keys().next().value!);
    this.reviews.set(review.reviewId, { projectId, flow, running: false });
    return review;
  }
  async startSetup(projectId: string, reviewId: string, answers: SetupAnswers) {
    const review = this.reviews.get(reviewId);
    if (!review || review.projectId !== projectId)
      throw new OnboardingError("Reopen the website to review prompts again.");
    if (review.running) throw new OnboardingError("These checks are already starting.");
    review.running = true;
    try {
      await review.flow.start(answers);
    } finally {
      review.running = false;
    }
  }
  async listCloudPrompts(workspaceId: string, domainId: string) {
    const id = await this.websiteWorkspace(workspaceId);
    try {
      const result = await this.client(id).call("list_prompts", { domain_id: domainId });
      return result.isError ? [] : cloudSetupPrompts(toolData(result));
    } catch {
      return [];
    }
  }
  async cloudEvidence(projectId: string, tool: string, args: Record<string, unknown>) {
    const domain = domainByProject((await this.options.domains()?.metadata()) ?? [], projectId);
    const status = await this.status();
    const workspace = status.workspaces.find((w) => w.id === domain?.workspaceId);
    if (!domain?.domainId || !workspace || workspace.access !== "full" || workspace.sessionEnded)
      throw new Error("Cloud evidence requires a connected paid domain.");
    const client = this.client(workspace.id);
    const policy = await client.toolPolicy(tool);
    if (policy.needsApproval || policy.destructive)
      throw new Error("Choose a read-only cloud evidence tool.");
    return client.call(tool, { ...args, domain_id: domain.domainId });
  }
  async cloudSummary(projectId: string) {
    await this.load();
    const domain = domainByProject((await this.options.domains()?.metadata()) ?? [], projectId);
    if (
      !domain?.domainId ||
      !domain.workspaceId ||
      !this.saved.workspaces.some((w) => w.id === domain.workspaceId)
    )
      return null;
    try {
      const result = await this.client(domain.workspaceId).call("list_domains", {});
      if (result.isError) return null;
      const data = toolData(result) as { domains?: Record<string, unknown>[] };
      const row = data?.domains?.find((r) => (r.domain_id ?? r.id) === domain.domainId);
      if (!row) return null;
      const countries = Array.isArray(row.countries)
        ? row.countries.filter((c): c is string => typeof c === "string")
        : null;
      return {
        domainId: domain.domainId,
        promptCount: Array.isArray(row.prompts)
          ? row.prompts.length
          : typeof row.prompt_count === "number"
            ? row.prompt_count
            : null,
        countries,
        visibility: typeof row.visibility === "number" ? row.visibility : null,
      };
    } catch {
      return null;
    }
  }
  allClients() {
    return [...this.clients.values()];
  }
  async close() {
    await this.cancelSignIn();
    await Promise.all([...this.clients.values()].map((c) => c.close()));
  }
}

const decodeAccountDomainList = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      workspace_id: Schema.String,
      domain_id: Schema.NonEmptyString,
      domain_name: Schema.NonEmptyString,
      brand_name: Schema.optionalKey(Schema.NullOr(Schema.String)),
    }),
  ),
);

function requestAccountDomains(
  token: string,
  restUrl: string,
  workspaceId: string,
  request: { method?: string; headers?: Record<string, string>; body?: string },
  fetchDomains = fetch,
) {
  const url = new URL("/v2/amicited/domains", restUrl);
  url.searchParams.set("workspace_id", workspaceId);
  return fetchDomains(url, {
    ...request,
    headers: { Authorization: `Bearer ${token}`, ...request.headers },
    signal: AbortSignal.timeout(15_000),
  });
}

export async function readAccountDomains(
  token: string,
  restUrl: string,
  workspaceId: string,
  fetchDomains?: typeof fetch,
) {
  const response = await requestAccountDomains(token, restUrl, workspaceId, {}, fetchDomains);
  if (!response.ok) throw new Error("Could not read this workspace's websites.");
  const rows = decodeAccountDomainList(await response.json());
  if (rows.some((row) => row.workspace_id !== workspaceId))
    throw new Error("AmICited returned websites from a different workspace.");
  return cloudSetupWebsites(rows, workspaceId);
}

export async function createAccountDomain(
  token: string,
  restUrl: string,
  workspaceId: string,
  hostname: string,
  brand: string,
  visibilityOnly: boolean,
  fetchDomains?: typeof fetch,
) {
  const response = await requestAccountDomains(
    token,
    restUrl,
    workspaceId,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        homepage_url: `https://${hostname}`,
        brand_name: brand,
        visibility_only: visibilityOnly,
      }),
    },
    fetchDomains,
  );
  if (response.status === 402) throw new CloudDomainError(domainCreationMessage.limit);
  if (response.status === 403) throw new CloudDomainError(domainCreationMessage.role);
  if (!response.ok)
    throw new CloudDomainError(
      "AmICited could not create this domain. Check the website and try again.",
    );
  const [row] = decodeAccountDomainList([await response.json()]);
  if (row?.workspace_id !== workspaceId)
    throw new CloudDomainError("AmICited returned a domain from a different workspace.");
  return row;
}

function accountWorkspace(row: WorkspaceRow, user: AccountUser, previous?: Workspace): Workspace {
  const avatarUrl = user.avatarUrl ?? previous?.avatarUrl;
  return {
    email: user.email,
    userName: user.name,
    ...(avatarUrl ? { avatarUrl } : {}),
    plan: previous?.plan ?? "Unknown",
    access: previous?.access ?? "unknown",
    attentionCount: 0,
    websites: [],
    ...row,
    name: row.name || workspaceLabel(user.email),
    sessionEnded: false,
  };
}

const billingPlanLabels = new Map([
  ["S", "Starter"],
  ["P", "Pro"],
  ["A", "Premium"],
  ["T", "Trial"],
  ["C", "Cancelled"],
  ["E", "Enterprise"],
]);

export async function readAccountWorkspacePlan(
  token: string,
  restUrl: string,
  workspaceId: string,
  fetchPlan = fetch,
): Promise<Pick<Workspace, "plan" | "access"> | undefined> {
  const url = new URL("/v2/billing/plans/me", restUrl);
  url.searchParams.set("workspace_id", workspaceId);
  url.searchParams.set("product", "M");
  const response = await fetchPlan(url, {
    headers: { Authorization: `Bearer ${token}` },
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) return undefined;
  const data = (await response.json()) as {
    subscription_plans?: Record<string, unknown>;
    current_period_starts?: Record<string, unknown>;
  } | null;
  const subscriptions = data?.subscription_plans;
  if (!subscriptions || typeof subscriptions !== "object" || Array.isArray(subscriptions))
    return undefined;
  const code = subscriptions.M;
  const periods = data?.current_period_starts;
  if (code == null || (code === "C" && periods && !Object.hasOwn(periods, "M")))
    return { plan: "Free", access: "free" };
  const plan = typeof code === "string" ? billingPlanLabels.get(code) : undefined;
  if (!plan) return undefined;
  const access = code === "S" || code === "C" ? "free" : "full";
  return { plan, access };
}

export async function readAccountWorkspaces(
  token: string,
  restUrl: string,
  filter: WorkspaceFilter = {},
  fetchWorkspaces = fetch,
) {
  const response = await fetchWorkspaces(new URL("/v2/workspaces/me/my_workspaces", restUrl), {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      limit: filter.limit ?? WORKSPACE_PAGE_SIZE,
      ...(filter.name ? { name: filter.name } : {}),
      ...(filter.workspaceId ? { workspace_id: filter.workspaceId } : {}),
      ...(filter.after
        ? { pagination: { sorting_key_value: filter.after.name, scroll_id: filter.after.id } }
        : {}),
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok)
    throw new Error("Could not list your AmICited workspaces. Try signing in again.");
  const rows: unknown = await response.json();
  if (!Array.isArray(rows)) throw new Error("AmICited did not return your workspaces.");
  return rows.flatMap((row: unknown) => {
    if (!row || typeof row !== "object") return [];
    const {
      workspace_id: id,
      workspace_name: name,
      owner_email: owner,
      role,
    } = row as Record<string, unknown>;
    const canCreate = canCreateDomains(role);
    const ownerEmail = typeof owner === "string" ? owner.trim() : "";
    return typeof id === "string"
      ? [
          {
            id,
            name: typeof name === "string" ? name : "",
            ...(canCreate === undefined ? {} : { canCreateDomains: canCreate }),
            ...(/^[^\s@]+@[^\s@]+$/.test(ownerEmail) ? { ownerEmail } : {}),
          },
        ]
      : [];
  });
}
export async function readAccountUserinfo(
  token: string,
  endpoint = "https://api.flowhunt.io/v2/auth/oauth/userinfo",
  fetchUser = fetch,
): Promise<AccountUser> {
  const request = { headers: { Authorization: `Bearer ${token}` } };
  const [response, profile] = await Promise.all([
    fetchUser(endpoint, { ...request, signal: AbortSignal.timeout(30_000) }),
    // Userinfo has no picture; /me does, but rejects workspace-pinned tokens, so it is optional.
    fetchUser(new URL("/v2/auth/me", endpoint), {
      ...request,
      signal: AbortSignal.timeout(15_000),
    })
      .then((me) => (me.ok ? (me.json() as Promise<unknown>) : undefined))
      .catch(() => undefined),
  ]);
  if (!response.ok) throw new Error("Could not read your AmICited account. Try signing in again.");
  const user: unknown = await response.json();
  if (
    !user ||
    typeof user !== "object" ||
    !("email" in user) ||
    typeof user.email !== "string" ||
    !("name" in user) ||
    typeof user.name !== "string"
  )
    throw new Error("AmICited did not return your account details.");
  const avatar =
    profile && typeof profile === "object" && "avatar_url" in profile
      ? profile.avatar_url
      : undefined;
  return {
    email: user.email,
    name: user.name,
    ...(typeof avatar === "string" && avatar.startsWith("https://") ? { avatarUrl: avatar } : {}),
  };
}
