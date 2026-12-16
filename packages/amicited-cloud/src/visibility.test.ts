import { answeredResult, unansweredResult } from "@amicited/visibility/result";
import { expect, it } from "vite-plus/test";
import { trackingAnswer, type TrackingEngine, type TrackingRun } from "./tracking.ts";
import { engineVisibility, latestVisibilityRun } from "./visibility.ts";

const subject = { brand: "Acme", domain: "acme.com", competitors: ["HubSpot", "Zoho"] };
const answer = (
  prompt: string,
  text: string,
  links: string[],
  engine: TrackingEngine = "chatgpt",
  capturedAt = "2026-11-19T08:00:00Z",
) =>
  trackingAnswer(
    prompt,
    answeredResult(
      { engine, prompt, capturedAt, country: "US" },
      { text, links: links.map((url) => ({ url })) },
      subject,
    ),
  );
const unanswered = (prompt: string, engine: TrackingEngine = "chatgpt") =>
  trackingAnswer(
    prompt,
    unansweredResult(
      { engine, prompt, capturedAt: "2026-11-19T08:00:00Z", country: "US" },
      "logged_out",
      "x",
    ),
  );
const run = (
  day: string,
  answers: TrackingRun["answers"],
  extra: Partial<TrackingRun> = {},
): TrackingRun => ({
  id: day,
  projectId: "site",
  day,
  status: "complete",
  ...extra,
  total: answers.length,
  answers,
});

it("counts each engine's answered checks and the ones that name the brand", () => {
  const miss = (prompt: string, engine: TrackingEngine) => answer(prompt, "Zoho only.", [], engine);
  const result = engineVisibility(
    run("2026-11-19", [
      { ...miss("a", "chatgpt"), mentioned: true },
      miss("b", "chatgpt"),
      { ...unanswered("c", "chatgpt"), mentioned: true },
      { ...miss("a", "perplexity"), mentioned: true },
      miss("b", "perplexity"),
      { ...unanswered("a", "gemini"), mentioned: true },
      answer("a", "Acme.", [], "claude"),
    ]),
    ["perplexity", "chatgpt", "gemini", "google"],
  );
  expect(result).toEqual({
    engines: [
      { engine: "perplexity", named: 1, answered: 2 },
      { engine: "chatgpt", named: 1, answered: 2 },
      { engine: "gemini", named: 0, answered: 0 },
      { engine: "google", named: 0, answered: 0 },
    ],
    namedEngines: 2,
    checkedEngines: 2,
  });
});

it("picks the newest complete run of the domain with an answered check, else a partial one", () => {
  const good = [answer("a", "Acme.", [])];
  const runs = [
    run("2026-11-21", good, { id: "missed", status: "missed" }),
    run("2026-11-21", good, { id: "other", projectId: "elsewhere" }),
    run("2026-11-20", [unanswered("a")], { id: "unanswered" }),
    run("2026-11-18", good, { id: "older" }),
    run("2026-11-19", good, { id: "newest" }),
    run("2026-11-19", good, { id: "same-day-earlier" }),
  ];
  const running = run("2026-11-22", good, { id: "running", status: "running" });
  expect(latestVisibilityRun([running, ...runs], "site")?.id).toBe("newest");
  expect(latestVisibilityRun([running], "site")?.id).toBe("running");
  expect(latestVisibilityRun(runs, "nowhere")).toBeUndefined();
});
