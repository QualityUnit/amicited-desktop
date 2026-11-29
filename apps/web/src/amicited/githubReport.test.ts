import { describe, expect, it } from "vite-plus/test";
import type { TrackingAnswer, TrackingRun } from "@amicited/cloud-client/tracking";
import { githubIssueUrl, runHasError } from "./githubReport";

const answer = (extra: Partial<TrackingAnswer> = {}): TrackingAnswer => ({
  prompt: "Best CRM for northwind.io",
  promptId: "p1",
  engine: "chatgpt",
  status: "answered",
  excerpt: "",
  mentioned: true,
  position: null,
  competitorsMentioned: [],
  citations: [],
  ...extra,
});
const run = (extra: Partial<TrackingRun> = {}): TrackingRun => ({
  id: "run",
  projectId: "project",
  day: "2026-11-29",
  status: "complete",
  total: 2,
  answers: [answer()],
  ...extra,
});
const app = { version: "0.1.10", surface: "desktop", platform: "Linux x86_64" };
const read = (url: string) => {
  const parsed = new URL(url);
  return {
    base: `${parsed.origin}${parsed.pathname}`,
    title: parsed.searchParams.get("title"),
    body: parsed.searchParams.get("body") ?? "",
  };
};

describe("runHasError", () => {
  it.each([
    { name: "a clean run", run: run(), error: false },
    { name: "a running run", run: run({ status: "running" }), error: false },
    { name: "a failed ask", run: run({ answers: [answer({ status: "blocked" })] }), error: true },
    { name: "an interrupted run", run: run({ status: "interrupted" }), error: true },
    { name: "a failed outcome", run: run({ outcome: "failed", answers: [] }), error: true },
  ])("is $error for $name", ({ run, error }) => {
    expect(runHasError(run)).toBe(error);
  });
});

describe("githubIssueUrl", () => {
  it("describes failed asks by app, status and reason without the website or prompts", () => {
    const url = githubIssueUrl(
      run({
        status: "running",
        total: 3,
        current: { promptId: "p2", engine: "gemini", step: "read", startedAt: "" },
        answers: [
          answer(),
          answer({
            engine: "perplexity",
            status: "needs_sign_in",
            reason: "Perplexity asked to sign in while asking about Northwind.io.",
          }),
        ],
      }),
      app,
      ["northwind.io", "Northwind", "Best CRM for northwind.io"],
    );
    const { base, title, body } = read(url);
    expect(base).toBe("https://github.com/QualityUnit/amicited-desktop/issues/new");
    expect(title).toBe("AI visibility check failed: Perplexity");
    expect(body).toBe(
      [
        "- App: 0.1.10 (desktop, Linux x86_64)",
        "- Day: 2026-11-29",
        "- Run: running, 1 of 3 answered",
        "- Asking now: Gemini, step read",
        "",
        "Failed asks:",
        "- Perplexity: needs_sign_in · Perplexity asked to sign in while asking about [redacted].",
      ].join("\n"),
    );
    expect(url.toLowerCase()).not.toContain("northwind");
  });

  it("names the run status when no ask failed", () => {
    expect(read(githubIssueUrl(run({ status: "interrupted" }), app)).title).toBe(
      "AI visibility check interrupted",
    );
  });

  it("stays under the URL limit by summarizing the rest", () => {
    const failed = Array.from({ length: 80 }, () =>
      answer({ status: "failed", reason: "x".repeat(400) }),
    );
    const url = githubIssueUrl(run({ total: 80, answers: failed }), app);
    expect(url.length).toBeLessThanOrEqual(6000);
    expect(read(url).body).toMatch(/\n- and \d+ more$/);
  });
});
