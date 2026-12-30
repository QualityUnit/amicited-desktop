import { expect, it } from "vite-plus/test";
import * as Schema from "effect/Schema";
import { defaultTiming } from "@amicited/visibility/engine";
import { answeredResult } from "@amicited/visibility/result";
import { FakePage, fakeEngine, type FakeSite } from "@amicited/visibility/testing";
import type { PageScript } from "@amicited/visibility/page";
import {
  BrowserConnections,
  classifyProbe,
  probePage,
  type VerificationRun,
} from "./connections.ts";
import { engines } from "@amicited/visibility/engines";
import type { EngineId } from "@amicited/visibility/result";
import { ConnectionsSnapshot, type ConnectionVerification } from "./connectionsRpc.ts";
function fixture() {
  let site: FakeSite = { loggedIn: true };
  const closed: string[] = [];
  const cleared: string[][] = [];
  const visibleThreads: (string | undefined)[] = [];
  const engine = new BrowserConnections({
    open: async (id, visibleThread) => {
      visibleThreads.push(visibleThread);
      return {
        page: new FakePage(site),
        close: async () => {
          closed.push(id);
        },
      };
    },
    clearCookies: async (domains) => {
      cleared.push([...domains]);
    },
  });
  return {
    engine,
    closed,
    cleared,
    visibleThreads,
    setSite: (value: FakeSite) => {
      site = value;
    },
  };
}
it("classifies conflicting markers conservatively", () => {
  expect(classifyProbe({ loggedIn: true, loggedOut: false, captcha: false })).toBe("logged_in");
  expect(classifyProbe({ loggedIn: true, loggedOut: true, captcha: false })).toBe("logged_out");
  expect(classifyProbe({ loggedIn: true, loggedOut: true, captcha: true })).toBe("captcha");
  expect(classifyProbe({ loggedIn: false, loggedOut: false, captcha: false })).toBe("unknown");
});
it("completes or cancels sign-in, tracks logout and clears only site cookies", async () => {
  const f = fixture();
  const row = () => f.engine.snapshot().connections.find((r) => r.id === "chatgpt")!;
  expect(row().status).toBe("not_set_up");
  await f.engine.connect("chatgpt");
  expect(row().signingIn).toBe(true);
  await f.engine.finish("chatgpt");
  expect(row()).toMatchObject({ status: "connected", signingIn: false });
  f.setSite({ state: "logged_out" });
  await f.engine.check("chatgpt");
  expect(row().status).toBe("needs_attention");
  await f.engine.connect("chatgpt");
  await f.engine.finishPendingSignIns();
  expect(row().signingIn).toBe(true);
  await f.engine.finish("chatgpt");
  expect(row()).toMatchObject({ status: "signed_out", signingIn: true });
  await f.engine.cancel("chatgpt");
  await f.engine.connect("google");
  await f.engine.finish("google");
  expect(f.engine.snapshot().connections.find((r) => r.id === "google")).toMatchObject({
    status: "signed_out",
    signingIn: false,
  });
  // A site that needs a login keeps its sign-in open until there is one, and flags a lost one.
  const claude = () => f.engine.snapshot().connections.find((r) => r.id === "claude")!;
  await f.engine.connect("claude");
  await f.engine.finish("claude");
  expect(claude()).toMatchObject({ status: "signed_out", signingIn: true });
  await f.engine.cancel("claude");
  f.setSite({ loggedIn: true });
  await f.engine.connect("claude");
  await f.engine.finish("claude");
  expect(claude()).toMatchObject({ status: "connected", signingIn: false });
  f.setSite({ state: "logged_out" });
  await f.engine.check("claude");
  expect(claude().status).toBe("needs_attention");
  await f.engine.withSiteSession("chatgpt", async () => ({ value: null, probe: "captcha" }));
  expect(row().status).toBe("needs_attention");
  await f.engine.connect("chatgpt");
  await f.engine.cancel("chatgpt");
  expect(row().signingIn).toBe(false);
  await f.engine.disconnect("chatgpt");
  expect(row().status).toBe("signed_out");
  expect(f.cleared).toEqual([["chatgpt.com", "openai.com"]]);
});
it("reads a site's sign-in through its engine, so Perplexity connects from its session", async () => {
  class SessionPage extends FakePage {
    session: string | null = "signed_in";
    override run<A, R>(script: PageScript<A, R>, arg: A): Promise<R> {
      return script.name === "perplexitySession"
        ? Promise.resolve(this.session as R)
        : super.run(script, arg);
    }
  }
  const page = new SessionPage({ loggedIn: false });
  expect(await probePage("perplexity", page)).toBe("logged_in");
  page.session = "signed_out";
  expect(await probePage("perplexity", page)).toBe("logged_out");
  page.setSite({ state: "captcha" });
  expect(await probePage("perplexity", page)).toBe("captcha");
});
it("serialises a site's work while another site continues and recovers after errors", async () => {
  const { engine, closed } = fixture();
  const entered = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  const order: string[] = [];
  const a = engine.withSiteSession("chatgpt", async () => {
    order.push("a");
    entered.resolve();
    await release.promise;
    return { value: 1, probe: null };
  });
  await entered.promise;
  const b = engine.withSiteSession("chatgpt", async () => {
    order.push("b");
    return { value: 2, probe: null };
  });
  await engine.withSiteSession("google", async () => {
    order.push("google");
    return { value: 0, probe: null };
  });
  expect(order).toEqual(["a", "google"]);
  release.resolve();
  await Promise.all([a, b]);
  expect(order).toEqual(["a", "google", "b"]);
  await expect(
    engine.withSiteSession("chatgpt", async () => {
      throw new Error("failure");
    }),
  ).rejects.toThrow("failure");
  expect(closed.filter((id) => id === "chatgpt")).toHaveLength(3);
  expect(await engine.withSiteSession("chatgpt", async () => ({ value: 3, probe: null }))).toBe(3);
});
it("replaces dependencies by identity, removes them, and resolves chat requests on sign-in", async () => {
  const { engine, visibleThreads } = fixture();
  engine.registerUsage("google", { id: "tracking:a", label: "Tracking a" });
  engine.registerUsage("google", { id: "tracking:a", label: "Tracking a: 12 prompts" });
  engine.registerUsage("google", { id: "tracking:b", label: "Tracking b" });
  engine.unregisterUsage("google", "tracking:b");
  expect(engine.snapshot().connections.find((r) => r.id === "google")?.usedBy).toEqual([
    { id: "tracking:a", label: "Tracking a: 12 prompts" },
  ]);
  engine.requestConnection("t", "google", "Reconnect Google");
  engine.requestConnection("t", "google", "Reconnect Google");
  expect(engine.snapshot().requests).toHaveLength(1);
  await engine.connect("google");
  // The requesting agent's thread never holds the signed-in tab.
  expect(visibleThreads).toEqual(["amicited-connections"]);
  await engine.finish("google");
  expect(engine.snapshot().requests).toEqual([]);
  await expect(
    engine.withSiteSession("linkedin", async () => ({ value: null, probe: null })),
  ).rejects.toThrow("Manage LinkedIn accounts");
});

it("restores metadata without reviving an abandoned sign-in tab", async () => {
  const first = fixture();
  first.engine.registerUsage("google", { id: "tracking:a", label: "Tracking a" });
  await first.engine.withSiteSession("google", async () => ({ value: 1, probe: "logged_in" }));
  await first.engine.connect("google");
  const second = fixture();
  second.engine.restore(first.engine.snapshot().connections);
  expect(second.engine.snapshot().connections.find((r) => r.id === "google")).toMatchObject({
    status: "connected",
    signingIn: false,
    lastUsed: expect.any(String),
    usedBy: [{ id: "tracking:a", label: "Tracking a" }],
  });
  expect(second.engine.snapshot().connections.find((r) => r.id === "google")).not.toHaveProperty(
    "threadId",
  );
});
it("closes the active page when collection is cancelled", async () => {
  const entered = Promise.withResolvers<void>();
  const blocked = Promise.withResolvers<void>();
  let closed = 0;
  const engine = new BrowserConnections({
    open: async () => ({
      page: new FakePage({ loggedIn: true }),
      close: async () => {
        closed++;
        blocked.reject(new Error("Page closed"));
      },
    }),
    clearCookies: async () => {},
  });
  const controller = new AbortController();
  const result = engine.withSiteSession(
    "chatgpt",
    async () => {
      entered.resolve();
      await blocked.promise;
      return { value: null, probe: null };
    },
    controller.signal,
  );
  const rejected = expect(result).rejects.toThrow("Page closed");
  await entered.promise;
  controller.abort();
  await rejected;
  expect(closed).toBeGreaterThan(0);
});

function verifying() {
  let site: FakeSite = {};
  let opened = 0;
  const closed: string[] = [];
  const pages: FakePage[] = [];
  const settled: ConnectionVerification[] = [];
  const steps: (string | undefined)[] = [];
  const engine = new BrowserConnections({
    open: async () => {
      const tabId = `tab-${++opened}`;
      const page = new FakePage(site);
      pages.push(page);
      return {
        page,
        tabId,
        close: async () => {
          closed.push(tabId);
          await closing?.();
        },
      };
    },
    clearCookies: async () => {},
  });
  let closing: (() => Promise<void>) | undefined;
  const row = (id = "chatgpt") => engine.snapshot().connections.find((r) => r.id === id)!;
  const check = (id: EngineId = "chatgpt") => engine.verification(id);
  engine.subscribe(() => {
    const v = check();
    if (v?.status === "running" && steps.at(-1) !== v.step) steps.push(v.step);
  });
  let now = Date.parse("2026-11-29T09:00:00Z");
  const run = (
    id: EngineId = "chatgpt",
    engine = fakeEngine(id, { site: engines[id].site, requiresLogin: true }),
  ): VerificationRun => ({
    engine,
    prompt: "Best CRM?",
    threadId: "visibility",
    country: "SK",
    context: {
      now: () => new Date(now),
      sleep: async (ms) => {
        now += ms;
      },
      random: () => 0.5,
    },
    settle: async (v) => {
      settled.push(v);
      return v.status === "passed" ? undefined : `issue:${settled.length}`;
    },
  });
  return {
    engine,
    row,
    check,
    run,
    closed,
    pages,
    settled,
    steps,
    setSite: (value: FakeSite) => {
      site = value;
    },
    onClose: (value: () => Promise<void>) => {
      closing = value;
    },
  };
}
const decodeSaved = Schema.decodeUnknownSync(ConnectionsSnapshot);
const answer = { text: "  Northwind   leads\nthe list.", links: [] };
/** An app whose page shows no answer for the prompt, optionally one that allows that. */
function emptyAnswer(id: EngineId, answerOptional: boolean) {
  const engine = Object.assign(fakeEngine(id, { site: engines[id].site }), {
    timing: { ...defaultTiming, answerOptional },
  });
  engine.run = async (_page, query, ctx) => {
    ctx.step?.("read");
    return answeredResult(
      { engine: id, prompt: query.prompt, capturedAt: "", country: query.country },
      { text: "", links: [] },
      query,
    );
  };
  return engine;
}
it("verifies an app in a visible tab and keeps a failed check's tab for the user", async () => {
  const f = verifying();
  f.setSite({ loggedIn: true, answer });
  const started = await f.engine.verify(f.run());
  expect(
    started.snapshot.connections.find((r) => r.id === "chatgpt")?.verifications?.chatgpt,
  ).toMatchObject({ status: "running", step: "open", prompt: "Best CRM?" });
  await started.done;
  expect(f.steps).toEqual(["open", "ask", "read"]);
  expect(f.check()).toEqual({
    status: "passed",
    prompt: "Best CRM?",
    answerPreview: "Northwind leads the list.",
    startedAt: expect.any(String),
    finishedAt: expect.any(String),
  });
  expect(f.closed).toEqual(["tab-1"]);

  // A sign-in wall keeps the tab open, files an Issue and remembers the earlier pass.
  f.setSite({ state: "logged_out" });
  await (
    await f.engine.verify(f.run())
  ).done;
  expect(f.check()).toMatchObject({
    status: "needs_user",
    reason: "sign_in",
    step: "open",
    issueId: "issue:2",
    previous: { answerPreview: "Northwind leads the list." },
    tabId: "tab-2",
    threadId: "visibility",
  });
  // The tab is the check's, not the row's, which Connect keeps for its sign-in.
  expect(f.row()).not.toHaveProperty("tabId");
  expect(f.closed).toEqual(["tab-1"]);
  // The sign-in loop finishes Connect tabs only, never a check's tab.
  await f.engine.finishPendingSignIns();
  expect(f.closed).toEqual(["tab-1"]);
  expect(f.check()?.status).toBe("needs_user");

  // Retrying closes the old tab; any other failure keeps the new one open too.
  f.setSite({ failNavigation: true });
  await (
    await f.engine.verify(f.run())
  ).done;
  expect(f.closed).toEqual(["tab-1", "tab-2"]);
  expect(f.check()).toMatchObject({
    tabId: "tab-3",
    status: "failed",
    reason: "failed",
    message: "Navigation failed",
  });

  // Stop closes the tab and returns to the earlier pass.
  await f.engine.stopVerify("chatgpt");
  expect(f.closed).toEqual(["tab-1", "tab-2", "tab-3"]);
  expect(f.check()).toMatchObject({ status: "passed", finishedAt: expect.any(String) });
  expect(f.check()).not.toHaveProperty("previous");
  expect(f.check()).not.toHaveProperty("tabId");

  // A later pass reports itself, so the server can close the failure's Issue.
  f.setSite({ loggedIn: true, answer });
  await (
    await f.engine.verify(f.run())
  ).done;
  expect(f.settled.map((v) => v.status)).toEqual(["passed", "needs_user", "failed", "passed"]);
  expect(f.check()).not.toHaveProperty("issueId");
});
it("keeps each app of a shared sign-in its own check, tab and Stop", async () => {
  const f = verifying();
  const sent = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.setSite({
    loggedIn: true,
    answer,
    onSend: async () => {
      sent.resolve();
      await release.promise;
    },
  });
  // Two checks of one site run one after the other.
  const gemini = await f.engine.verify(f.run("gemini"));
  const overviews = await f.engine.verify(
    f.run("google_overviews", emptyAnswer("google_overviews", true)),
  );
  await sent.promise;
  expect(f.pages).toHaveLength(1);
  expect(f.check("google_overviews")).toMatchObject({ status: "running", step: "open" });
  release.resolve();
  await Promise.all([gemini.done, overviews.done]);
  // AI Overviews may show no overview for a prompt: a page read without a block passes.
  expect(f.check("google_overviews")).toMatchObject({ status: "passed", answerPreview: "" });
  expect(f.check("gemini")).toMatchObject({ status: "passed" });
  expect(f.closed).toEqual(["tab-1", "tab-2"]);

  // A stopped check's open tab does not hold up the next app of its site.
  f.setSite({ state: "logged_out" });
  await (
    await f.engine.verify(f.run("google_overviews"))
  ).done;
  // Any other app showing no answer has not been verified.
  await (
    await f.engine.verify(f.run("gemini", emptyAnswer("gemini", false)))
  ).done;
  expect(f.row("google").verifications).toMatchObject({
    google_overviews: { status: "needs_user", reason: "sign_in", tabId: "tab-3" },
    gemini: {
      status: "failed",
      message: "The answer could not be read.",
      tabId: "tab-4",
    },
  });

  // Stopping one app closes its tab alone.
  await f.engine.stopVerify("google_overviews");
  expect(f.closed).toEqual(["tab-1", "tab-2", "tab-3"]);
  expect(f.check("google_overviews")).toMatchObject({ status: "passed" });
  expect(f.check("gemini")).toMatchObject({ status: "failed", tabId: "tab-4" });
  // Cancelling the site stops all of its checks; disconnecting clears them.
  await f.engine.cancel("google");
  expect(f.closed).toEqual(["tab-1", "tab-2", "tab-3", "tab-4"]);
  expect(f.check("google_overviews")).toMatchObject({ status: "passed" });
  await f.engine.disconnect("google");
  expect(f.row("google")).not.toHaveProperty("verifications");
});
it("publishes a pass before its tab closes, and keeps a stopped check through shutdown", async () => {
  const f = verifying();
  const closeEntered = Promise.withResolvers<void>();
  const closeReleased = Promise.withResolvers<void>();
  f.onClose(async () => {
    closeEntered.resolve();
    await closeReleased.promise;
  });
  f.setSite({ loggedIn: true, answer });
  const { done } = await f.engine.verify(f.run());
  await closeEntered.promise;
  // A Stop arriving while the tab closes finds the pass already recorded and keeps it.
  expect(f.check()?.status).toBe("passed");
  const stopping = f.engine.stopVerify("chatgpt");
  closeReleased.resolve();
  await Promise.all([done, stopping]);
  expect(f.check()?.status).toBe("passed");

  f.onClose(async () => {});
  f.setSite({ failNavigation: true });
  await (
    await f.engine.verify(f.run())
  ).done;
  await f.engine.connect("chatgpt");
  await f.engine.close();
  expect(f.row()).toMatchObject({ signingIn: false });
  expect(f.check()).toMatchObject({ status: "failed" });
});
it("continues a waiting check by itself once the user has signed in on its page, once", async () => {
  const f = verifying();
  f.setSite({ state: "logged_out" });
  await (
    await f.engine.verify(f.run("perplexity"))
  ).done;
  expect(f.check("perplexity")).toMatchObject({ status: "needs_user" });
  const restarted = fixture();
  restarted.engine.restore(f.engine.snapshot().connections);
  expect(restarted.engine.verification("perplexity")?.reason).toBe("sign_in");
  await restarted.engine.connect("perplexity");
  await restarted.engine.finishPendingSignIns();
  expect(restarted.engine.verification("perplexity")).toBeUndefined();
  // Still signed out: the check keeps waiting on its open page.
  await (
    await f.engine.resumeVerifications()
  ).done;
  expect(f.closed).toEqual([]);

  // The user signs in on that page, but the site still refuses the retry.
  f.pages[0]!.setSite({ loggedIn: true });
  await (
    await f.engine.resumeVerifications()
  ).done;
  expect(f.closed).toEqual(["tab-1"]);
  expect(f.check("perplexity")).toMatchObject({ status: "needs_user", tabId: "tab-2" });
  // That retry was the automatic one, so the next is the user's to start.
  f.pages[1]!.setSite({ loggedIn: true });
  await (
    await f.engine.resumeVerifications()
  ).done;
  expect(f.closed).toEqual(["tab-1"]);

  // A check the user starts gets its own automatic retry, which passes once signed in.
  await (
    await f.engine.verify(f.run("perplexity"))
  ).done;
  f.pages[2]!.setSite({ loggedIn: true });
  f.setSite({ loggedIn: true, answer });
  await (
    await f.engine.resumeVerifications()
  ).done;
  expect(f.check("perplexity")).toMatchObject({ status: "passed" });
  expect(f.check("perplexity")).not.toHaveProperty("tabId");
});
it("continues every app of a site once a CAPTCHA is solved on one of their pages", async () => {
  const f = verifying();
  f.setSite({ state: "captcha" });
  for (const id of ["gemini", "google_overviews"] as const)
    await (
      await f.engine.verify(f.run(id))
    ).done;
  expect(f.check("google_overviews")).toMatchObject({ status: "needs_user", reason: "captcha" });
  // Past the challenge the page shows Google signed out, which these apps answer from.
  f.pages[0]!.setSite({ state: "logged_out" });
  f.setSite({ loggedIn: true, answer });
  await (
    await f.engine.resumeVerifications()
  ).done;
  expect(f.check("gemini")).toMatchObject({ status: "passed" });
  expect(f.check("google_overviews")).toMatchObject({ status: "passed" });
});
it("stops a running check without letting it finish, and restores one as stopped", async () => {
  const f = verifying();
  const sent = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  f.setSite({
    loggedIn: true,
    answer,
    onSend: async () => {
      sent.resolve();
      await release.promise;
    },
  });
  const { done } = await f.engine.verify(f.run("perplexity"));
  await sent.promise;
  expect(f.check("perplexity")).toMatchObject({ status: "running", step: "ask", tabId: "tab-1" });
  await f.engine.stopVerify("perplexity");
  expect(f.closed).toEqual(["tab-1"]);
  expect(f.row("perplexity")).not.toHaveProperty("verifications");
  release.resolve();
  await done;
  expect(f.row("perplexity")).not.toHaveProperty("verifications");
  expect(f.settled).toEqual([]);

  // After a restart a running check cannot still run: it falls back to the pass before it.
  const passed = { prompt: "p", answerPreview: "a", startedAt: "s", finishedAt: "f" };
  const running = { status: "running" as const, prompt: "q", startedAt: "s2" };
  const saved = f.engine.snapshot().connections.map((r) =>
    r.id === "chatgpt"
      ? {
          ...r,
          verifications: {
            chatgpt: { ...running, tabId: "old", threadId: "visibility", previous: passed },
          },
        }
      : r.id === "perplexity"
        ? { ...r, verifications: { perplexity: running } }
        : r.id === "google"
          ? {
              ...r,
              verifications: {
                gemini: {
                  status: "needs_user" as const,
                  reason: "captcha" as const,
                  prompt: "q",
                  startedAt: "s",
                  tabId: "old",
                },
                google: { ...passed, status: "passed" as const },
                google_overviews: { ...passed, status: "passed" as const },
              },
            }
          : r,
  );
  // A file saved with the earlier single `verification` still reads; that field is dropped.
  const json: unknown = {
    ...f.engine.snapshot(),
    connections: saved.map((r) =>
      r.id === "claude" ? { ...r, verification: { ...running, status: "passed" } } : r,
    ),
  };
  const file = decodeSaved(json);
  const restarted = verifying();
  restarted.engine.restore(file.connections);
  expect(restarted.check()).toEqual({ status: "passed", ...passed });
  expect(restarted.check("perplexity")).toBeUndefined();
  expect(restarted.check("google")).toBeUndefined();
  expect(restarted.check("gemini")).toMatchObject({ status: "needs_user" });
  expect(restarted.check("gemini")).not.toHaveProperty("tabId");
  expect(restarted.check("google_overviews")).toMatchObject({ status: "passed" });
  expect(restarted.row("claude")).not.toHaveProperty("verification");
  // Stop on a restored failure needs no tab and leaves the app unverified.
  await restarted.engine.stopVerify("gemini");
  expect(restarted.check("gemini")).toBeUndefined();
  expect(restarted.check("google_overviews")).toMatchObject({ status: "passed" });
});
