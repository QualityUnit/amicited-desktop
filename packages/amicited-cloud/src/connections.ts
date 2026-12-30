import type {
  ConnectionId,
  ConnectionsSnapshot,
  ConnectionVerification,
  VerificationStep,
} from "./connectionsRpc.ts";
import type { EngineContext, VisibilityEngine } from "@amicited/visibility/engine";
import { engines } from "@amicited/visibility/engines";
import type { EngineId, VisibilityResult } from "@amicited/visibility/result";
import { inspect, type EnginePage } from "@amicited/visibility/page";
import {
  challengeSelectors,
  classifyProbe,
  isChallengePage,
  sites,
  type ProbeResult,
  type SiteId,
} from "@amicited/visibility/sites";
import { isSupportedEngine } from "./tracking.ts";

export { classifyProbe, sites, type ProbeResult };
export const cloudApps = [
  { id: "google_ai_mode", label: "Google AI Mode" },
  { id: "meta_muse", label: "Meta Muse" },
  { id: "grok", label: "Grok" },
  { id: "deepseek", label: "DeepSeek" },
] as const;
export const connectionCatalogue = [
  ...Object.values(sites).map((a) => ({
    id: a.id,
    label: a.label,
    group: a.id === "linkedin" ? "social" : "tracking",
    availability: a.id === "linkedin" ? "publishing" : "local",
    permissions:
      a.id === "linkedin"
        ? "Review and schedule posts and articles for multiple members"
        : "Agents may ask your prompts and read the answers",
  })),
  ...cloudApps.map((app) => ({
    ...app,
    group: "cloud",
    availability: "locked",
    permissions: "Available with AmICited",
  })),
];
/** Reads a site's sign-in the way its engines do, so Connect and runs agree. */
export async function probePage(id: SiteId, page: EnginePage): Promise<ProbeResult> {
  const engine = Object.values(engines).find((e) => e.site === id);
  if (engine) return engine.probe(page).catch(() => "unknown");
  const site = sites[id];
  const state = await page
    .run(inspect, { selectors: [site.loggedIn, site.loggedOut, ...challengeSelectors] })
    .catch(() => null);
  if (!state) return "unknown";
  const [loggedIn = false, loggedOut = false, ...challenges] = state.visible;
  return classifyProbe({
    loggedIn,
    loggedOut,
    captcha: challenges.some(Boolean) || isChallengePage(state),
  });
}
type Row = ConnectionsSnapshot["connections"][number];
type Verification = ConnectionVerification | undefined;
type Verifications = { -readonly [E in EngineId]?: ConnectionVerification };
type Tab = { page: EnginePage; tabId?: string; close(): Promise<unknown> };
export interface VerificationRun {
  readonly engine: VisibilityEngine;
  readonly prompt: string;
  /** The thread whose browser shows the check's tab. */
  readonly threadId: string;
  readonly country: string;
  readonly context: Omit<EngineContext, "signal" | "step">;
  /** Files or closes the check's Issue once it ends; returns the open Issue's id, if any. */
  readonly settle?: (verification: ConnectionVerification) => Promise<string | undefined>;
}
interface ActiveVerification {
  readonly controller: AbortController;
  readonly run: VerificationRun;
  /** Started by `resumeVerifications`, so it is not continued automatically a second time. */
  readonly resumed: boolean;
  tab?: Tab;
}
/** A stopped check falls back to the pass before it, or to not verified. */
function stopped(v: ConnectionVerification | undefined): ConnectionVerification | undefined {
  return v?.status === "passed" ? v : v?.previous && { status: "passed", ...v.previous };
}
function outcome(
  result: VisibilityResult,
  engine: VisibilityEngine,
): Pick<ConnectionVerification, "status" | "reason" | "message" | "answerPreview"> {
  const text = result.text.trim();
  // An app that may show no answer for a query (AI Overviews) is verified once its page was read.
  if (result.status === "answered" && (text || engine.timing.answerOptional))
    return { status: "passed", answerPreview: text.replace(/\s+/g, " ").slice(0, 300) };
  if (result.status === "blocked" || result.status === "logged_out")
    return {
      status: "needs_user",
      reason: result.status === "blocked" ? "captcha" : "sign_in",
      ...(result.reason ? { message: result.reason } : {}),
    };
  return {
    status: "failed",
    reason: "failed",
    message: result.reason ?? "The answer could not be read.",
  };
}
/** The synthetic thread whose browser shows sign-in tabs; no agent runs in it. */
const signInThreadId = "amicited-connections";
export interface ConnectionBrowser {
  /** Opens a page for a site; a visible thread asks for a tab the user can sign in through. */
  open(
    id: SiteId,
    visibleThread?: string,
  ): Promise<{ page: EnginePage; tabId?: string; close(): Promise<unknown> }>;
  clearCookies(domains: readonly string[]): Promise<void>;
}
/** Sites whose every engine answers signed out: their saved browser is enough, a login is optional. */
const signInOptional = new Set<string>(
  Object.values(engines)
    .map((e) => e.site)
    .filter((site) => Object.values(engines).every((e) => e.site !== site || !e.requiresLogin)),
);
export function signInIsOptional(id: string) {
  return signInOptional.has(id);
}
export function probeOf(result: VisibilityResult): ProbeResult | null {
  if (result.status === "blocked") return "captcha";
  if (result.status === "logged_out") return "logged_out";
  return result.session === "logged_in" || result.session === "logged_out" ? result.session : null;
}
export class BrowserConnections {
  private cancelledClosures = new Set<Promise<unknown>>();
  async drainCancellation() {
    await Promise.all(this.cancelledClosures);
  }
  private rows = new Map<ConnectionId, Row>();
  private queues = new Map<ConnectionId, Promise<unknown>>();
  private pending = new Map<ConnectionId, { page: EnginePage; close(): Promise<unknown> }>();
  /** Checks and the tabs they keep open; separate from `pending`, so finishing sign-ins never closes them. */
  private verifications = new Map<EngineId, ActiveVerification>();
  private requests = new Map<string, ConnectionsSnapshot["requests"][number]>();
  private usage: ConnectionsSnapshot["usage"] = null;
  private listeners = new Set<() => void>();
  private readonly browser: ConnectionBrowser;
  constructor(browser: ConnectionBrowser, saved: readonly Row[] = []) {
    this.browser = browser;
    this.restore(saved);
  }
  restore(saved: readonly Row[]) {
    for (const row of saved) {
      const { tabId: _tab, threadId: _thread, verifications, ...rest } = row;
      const kept: Verifications = {};
      for (const [engine, v] of Object.entries(verifications ?? {}) as [EngineId, Verification][]) {
        if (!isSupportedEngine(engine) || (row.status === "connected" && v?.reason === "sign_in"))
          continue;
        // A check that was running when the app stopped did not finish, and its tab is gone.
        const restored = v?.status === "running" ? stopped(v) : v;
        if (!restored) continue;
        const { tabId: _tab, threadId: _thread, ...bare } = restored;
        kept[engine] = bare;
      }
      if (row.id !== "gemini")
        this.rows.set(row.id, {
          ...rest,
          signingIn: false,
          ...(Object.keys(kept).length ? { verifications: kept } : {}),
        });
    }
  }
  subscribe(f: () => void) {
    this.listeners.add(f);
    return () => {
      this.listeners.delete(f);
    };
  }
  private changed() {
    this.listeners.forEach((f) => f());
  }
  snapshot(): ConnectionsSnapshot {
    return {
      connections: connectionCatalogue.map(
        (c) =>
          this.rows.get(c.id) ?? {
            id: c.id,
            status: "not_set_up",
            lastChecked: null,
            lastUsed: null,
            usedBy: [],
            signingIn: false,
          },
      ),
      requests: [...this.requests.values()],
      usage: this.usage,
    };
  }
  private row(id: ConnectionId) {
    return this.snapshot().connections.find((r) => r.id === id)!;
  }
  private update(id: ConnectionId, patch: Partial<Row>) {
    const { verifications, ...row } = this.row(id);
    const kept: Verifications = { ...verifications };
    if (patch.status === "connected" && verifications) {
      // A restored check has no page to resume. A live one still needs its automatic retry.
      for (const engine of this.enginesOf(id)) {
        if (kept[engine]?.reason === "sign_in" && !this.verifications.has(engine))
          delete kept[engine];
      }
    }
    this.rows.set(id, {
      ...row,
      ...(Object.keys(kept).length ? { verifications: kept } : {}),
      ...patch,
      ...(patch.status === "connected" && row.status !== "connected"
        ? { reconnectedAt: new Date().toISOString() }
        : {}),
    });
    this.changed();
  }
  /** An AI app's check, stored on the row of the site whose sign-in it uses. */
  verification(engine: EngineId): ConnectionVerification | undefined {
    return this.row(engines[engine].site).verifications?.[engine];
  }
  /** Sets or clears an app's check; its tab is the one its live check keeps open, if any. */
  private setVerification(engine: EngineId, verification: Verification) {
    const site = engines[engine].site;
    const { verifications, ...row } = this.row(site);
    const all: Verifications = { ...verifications };
    delete all[engine];
    if (verification) {
      const { tabId: _tab, threadId: _thread, ...bare } = verification;
      const active = this.verifications.get(engine);
      all[engine] = active?.tab?.tabId
        ? { ...bare, tabId: active.tab.tabId, threadId: active.run.threadId }
        : bare;
    }
    this.rows.set(site, { ...row, ...(Object.keys(all).length ? { verifications: all } : {}) });
    this.changed();
  }
  /** Aborts a check and closes its tab without touching its state. */
  private async stopVerification(engine: EngineId) {
    const active = this.verifications.get(engine);
    if (!active) return;
    this.verifications.delete(engine);
    active.controller.abort();
    await active.tab?.close().catch(() => {});
  }
  /** Stops an app's check: back to the pass before it, or to not verified. */
  async stopVerify(engine: EngineId) {
    const verification = this.verification(engine);
    await this.stopVerification(engine);
    if (verification && verification.status !== "passed")
      this.setVerification(engine, stopped(verification));
    return this.snapshot();
  }
  /**
   * Asks an AI app a prompt in a visible tab and reads the answer. Returns once the check has
   * started; `done` settles when it ends. A new check replaces the app's previous one and its tab.
   */
  async verify(run: VerificationRun, resumed = false) {
    const engine = run.engine.id;
    if (!isSupportedEngine(engine))
      throw new Error(`${run.engine.label} runs only in the AmICited cloud.`);
    const key = this.adapter(run.engine.site);
    if (engines[engine].site !== key) throw new Error("This engine does not use this connection.");
    await this.stopVerification(engine);
    const passed = stopped(this.verification(engine));
    const previous = passed && {
      prompt: passed.prompt,
      answerPreview: passed.answerPreview ?? "",
      startedAt: passed.startedAt,
      finishedAt: passed.finishedAt ?? passed.startedAt,
    };
    const active: ActiveVerification = { controller: new AbortController(), run, resumed };
    this.verifications.set(engine, active);
    const started: ConnectionVerification = {
      status: "running",
      step: "open",
      prompt: run.prompt,
      startedAt: run.context.now().toISOString(),
      ...(previous ? { previous } : {}),
    };
    this.setVerification(engine, started);
    // Checks of one site run one at a time; a stopped check's open tab does not hold the queue.
    const done = this.serial(key, () => this.runVerification(key, active, run, started)).catch(
      () => {},
    );
    return { snapshot: this.snapshot(), done };
  }
  private async runVerification(
    key: SiteId,
    active: ActiveVerification,
    run: VerificationRun,
    started: ConnectionVerification,
  ) {
    const id = run.engine.id;
    const live = () => this.verifications.get(id) === active;
    const signal = active.controller.signal;
    let step: VerificationStep = "open";
    let result: ReturnType<typeof outcome>;
    try {
      if (!live()) return;
      const tab = await this.browser.open(key, run.threadId);
      if (!live()) {
        await tab.close();
        return;
      }
      active.tab = tab;
      this.setVerification(id, this.verification(id));
      const response = await run.engine.run(
        tab.page,
        { prompt: run.prompt, brand: "", domain: "", country: run.country },
        {
          ...run.context,
          signal,
          step: (next) => {
            step = next;
            if (live()) this.setVerification(id, { ...started, step });
          },
        },
      );
      if (!live()) return;
      const probe = probeOf(response);
      if (probe) this.report(key, probe);
      result = outcome(response, run.engine);
    } catch (error) {
      if (!live()) return;
      result = {
        status: "failed",
        reason: "failed",
        message: error instanceof Error ? error.message : "The check could not run.",
      };
    }
    if (!live()) return;
    const { previous, step: _step, ...rest } = started;
    const end = { ...rest, ...result, finishedAt: run.context.now().toISOString() };
    const finished: ConnectionVerification =
      result.status === "passed" ? end : { ...end, step, ...(previous ? { previous } : {}) };
    const issueId = await run.settle?.(finished).catch(() => undefined);
    if (!live()) return;
    const verification = issueId ? { ...finished, issueId } : finished;
    // A failed check keeps its tab, so the user can sign in or pass a CAPTCHA there.
    if (result.status === "passed") {
      // Published before the tab closes, so a Stop or a new check during the close is not overwritten.
      this.verifications.delete(id);
      this.setVerification(id, verification);
      await active.tab?.close().catch(() => {});
    } else this.setVerification(id, verification);
  }
  /**
   * Continues checks that wait for the user once the page kept open for them is signed in, or past
   * its challenge. The sign-in is the site's, so one ready page continues all of that site's apps.
   * Each stop gets one automatic retry, so a refusing site is not asked in a loop.
   */
  async resumeVerifications() {
    const waiting = Array.from(this.verifications).flatMap(([id, active]) => {
      const v = this.verification(id);
      return v?.status === "needs_user" && !active.resumed ? [{ id, active, v }] : [];
    });
    const signedIn = new Set<SiteId>();
    const pastChallenge = new Set<SiteId>();
    for (const { id, active, v } of waiting) {
      const page = active.tab?.page;
      if (!page || page.isClosed?.()) continue;
      const site = active.run.engine.site;
      // The page may be mid-navigation while the user signs in; the next tick reads it again.
      const probe = await probePage(site, page).catch(() => "unknown" as const);
      if (this.verifications.get(id) !== active) continue;
      if (probe === "logged_in") signedIn.add(site);
      if (v.reason === "captcha" && probe === "logged_out") pastChallenge.add(site);
    }
    const started = waiting
      .filter(
        ({ id, active, v }) =>
          this.verifications.get(id) === active &&
          (signedIn.has(active.run.engine.site) ||
            (v.reason === "captcha" && pastChallenge.has(active.run.engine.site))),
      )
      .map(({ active }) =>
        this.verify(active.run, true).then(
          (check) => check.done,
          () => {},
        ),
      );
    return { done: Promise.all(started) };
  }
  private serial<T>(id: ConnectionId, f: () => Promise<T>) {
    const next = (this.queues.get(id) ?? Promise.resolve()).then(f);
    this.queues.set(
      id,
      next.catch(() => {}),
    );
    return next;
  }
  private adapter(id: ConnectionId) {
    if (id === "linkedin") throw new Error("Manage LinkedIn accounts in Connections.");
    if (!(id in sites)) throw new Error("This connection is not available for automation yet.");
    return id as SiteId;
  }
  /** Records a sign-in probe made by an engine run or a check. */
  report(id: ConnectionId, result: ProbeResult) {
    this.update(id, {
      lastChecked: new Date().toISOString(),
      status:
        result === "logged_in"
          ? "connected"
          : result === "logged_out" && (this.row(id).status !== "connected" || signInIsOptional(id))
            ? "signed_out"
            : "needs_attention",
    });
  }
  check(id: ConnectionId) {
    return this.serial(id, async () => {
      const key = this.adapter(id);
      const tab = await this.browser.open(key);
      try {
        await tab.page.goto(sites[key].url, { timeoutMs: 15_000 });
        this.report(id, await probePage(key, tab.page));
      } finally {
        await tab.close();
      }
      return this.snapshot();
    });
  }
  connect(id: ConnectionId) {
    return this.serial(id, async () => {
      const key = this.adapter(id);
      if (!this.pending.has(id)) {
        // Never an agent's chat: its preview tools could drive the signed-in profile there.
        const tab = await this.browser.open(key, signInThreadId);
        this.pending.set(id, tab);
        this.update(id, {
          signingIn: true,
          threadId: signInThreadId,
          ...(tab.tabId ? { tabId: tab.tabId } : {}),
        });
      }
      return this.snapshot();
    });
  }
  async finishPendingSignIns() {
    for (const id of this.pending.keys()) await this.finish(id, "automatic");
  }
  finish(id: ConnectionId, mode: "manual" | "automatic" = "manual") {
    return this.serial(id, async () => {
      const tab = this.pending.get(id);
      if (!tab) return this.snapshot();
      if (tab.page.isClosed?.()) {
        this.pending.delete(id);
        this.update(id, { signingIn: false });
        return this.snapshot();
      }
      const result = await probePage(this.adapter(id), tab.page);
      // Only the user can choose to finish as a guest. Polling must leave the login page open.
      if (result === "logged_in" || (mode === "manual" && signInIsOptional(id))) {
        await tab.close();
        this.pending.delete(id);
        this.update(id, {
          status:
            result === "logged_in"
              ? "connected"
              : result === "logged_out"
                ? "signed_out"
                : "needs_attention",
          lastChecked: new Date().toISOString(),
          signingIn: false,
          ...(result === "logged_in" ? { reconnectedAt: new Date().toISOString() } : {}),
        });
        for (const [key, r] of this.requests) if (r.connectionId === id) this.requests.delete(key);
        this.changed();
      } else this.report(id, result);
      return this.snapshot();
    });
  }
  private enginesOf(id: ConnectionId) {
    return Object.values(engines)
      .filter((e) => e.site === id)
      .map((e) => e.id);
  }
  /** Ends a sign-in, and stops the site's checks: back to the pass before each, or to not verified. */
  async cancel(id: ConnectionId) {
    let stoppedCheck = false;
    for (const engine of this.enginesOf(id)) {
      const verification = this.verification(engine);
      if (verification && verification.status !== "passed") stoppedCheck = true;
      await this.stopVerify(engine);
    }
    // An aborted check may still hold the queue until its closed page errors.
    if (stoppedCheck && !this.pending.has(id)) return this.snapshot();
    return this.serial(id, async () => {
      await this.pending.get(id)?.close();
      this.pending.delete(id);
      this.update(id, { signingIn: false });
      return this.snapshot();
    });
  }
  async disconnect(id: ConnectionId) {
    await this.cancel(id);
    return this.serial(id, async () => {
      await this.browser.clearCookies(sites[this.adapter(id)].cookies);
      for (const engine of this.enginesOf(id)) this.setVerification(engine, undefined);
      this.update(id, { status: "signed_out", lastChecked: new Date().toISOString() });
      return this.snapshot();
    });
  }
  registerUsage(id: ConnectionId, dependency: { id: string; label: string; projectId?: string }) {
    this.update(id, {
      usedBy: [...this.row(id).usedBy.filter((x) => x.id !== dependency.id), dependency],
    });
  }
  unregisterUsage(id: ConnectionId, dependencyId: string) {
    this.update(id, { usedBy: this.row(id).usedBy.filter((x) => x.id !== dependencyId) });
  }
  setDailyUsage(usage: ConnectionsSnapshot["usage"]) {
    this.usage = usage;
    this.changed();
  }
  requestConnection(threadId: string, connectionId: ConnectionId, message: string) {
    this.requests.set(`${threadId}:${connectionId}`, { threadId, connectionId, message });
    this.changed();
    return this.row(connectionId);
  }
  /**
   * Runs work on a fresh page of a site, one at a time per site. The work reports the
   * sign-in state it saw, or null when it saw nothing conclusive.
   */
  withSiteSession<T>(
    id: ConnectionId,
    action: (page: EnginePage) => Promise<{ value: T; probe: ProbeResult | null }>,
    signal?: AbortSignal,
    visibleThread?: string,
  ): Promise<T> {
    return this.serial(id, async () => {
      signal?.throwIfAborted();
      const tab = await this.browser.open(this.adapter(id), visibleThread);
      const abort = () => {
        const closing = tab.close().catch(() => {});
        this.cancelledClosures.add(closing);
        void closing.finally(() => this.cancelledClosures.delete(closing));
      };
      signal?.addEventListener("abort", abort, { once: true });
      try {
        signal?.throwIfAborted();
        const { value, probe } = await action(tab.page);
        if (probe) this.report(id, probe);
        this.update(id, { lastUsed: new Date().toISOString() });
        return value;
      } finally {
        signal?.removeEventListener("abort", abort);
        await tab.close();
      }
    });
  }
  async close() {
    // A check's state stays as it is; `restore` treats one that was running as stopped.
    for (const id of this.verifications.keys()) await this.stopVerification(id);
    for (const [id, tab] of this.pending) {
      await tab.close().catch(() => {});
      this.pending.delete(id);
      this.update(id, { signingIn: false });
    }
  }
}
