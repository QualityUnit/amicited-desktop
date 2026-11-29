import { answeredResult, unansweredResult } from "@amicited/visibility/result";
import { expect, it } from "vite-plus/test";
import { trackingAnswer, type TrackingEngine, type TrackingRun } from "./tracking.ts";
import { domainVisibility, engineVisibility, latestVisibilityRun } from "./visibility.ts";

const subject = { brand: "Acme", domain: "acme.com", competitors: ["HubSpot", "Zoho"] };
const answer = (
  prompt: string,
  text: string,
  links: string[],
  engine: TrackingEngine = "chatgpt",
) =>
  trackingAnswer(
    prompt,
    answeredResult(
      { engine, prompt, capturedAt: "2026-11-19T08:00:00Z", country: "US" },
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
const domain = { brand: "Acme", hostname: "acme.com" };

it("measures share of voice and citation like the dashboard, per day and over the window", () => {
  const result = domainVisibility(
    "site",
    [
      run("2026-11-18", [
        answer("a", "HubSpot, then Acme.", ["https://acme.com/x", "https://g2.com/y"]),
        answer("b", "Zoho only.", ["https://zoho.com"]),
      ]),
      run("2026-11-19", [
        answer("a", "Acme leads.", ["https://www.acme.com/", "https://docs.acme.com/z"]),
        unanswered("b"),
      ]),
    ],
    domain,
    "2026-11-20",
  );
  expect(result).toMatchObject({
    from: "2026-10-22",
    to: "2026-11-20",
    namedAnswers: 2,
    checked: 4,
    planned: 4,
    lastCheckDay: "2026-11-19",
    answers: 3,
    lastDay: "2026-11-19",
    // Acme 2 of 4 mentions (Acme, HubSpot, Zoho, Acme); 3 of 5 links on acme.com.
    shareOfVoice: 50,
    shareOfCitation: 60,
    previousShareOfVoice: null,
    days: [
      { day: "2026-11-18", shareOfVoice: 33.3, shareOfCitation: 33.3 },
      { day: "2026-11-19", shareOfVoice: 100, shareOfCitation: 100 },
    ],
    brands: [
      { name: "Acme", share: 50, you: true },
      { name: "HubSpot", share: 25, you: false },
      { name: "Zoho", share: 25, you: false },
    ],
  });
});

it("counts a rerun's latest answer once and splits the previous window", () => {
  const result = domainVisibility(
    "site",
    [
      run("2026-10-01", [answer("a", "Acme.", ["https://acme.com"])]),
      run("2026-11-19", [answer("a", "HubSpot.", ["https://hubspot.com"])]),
      run("2026-11-19", [answer("a", "Acme.", ["https://g2.com"])]),
    ],
    domain,
    "2026-11-19",
  );
  expect(result).toMatchObject({
    answers: 1,
    shareOfVoice: 100,
    shareOfCitation: 0,
    previousShareOfVoice: 100,
    previousShareOfCitation: 100,
  });
});

it("reports no measurement, not zero, before any answer", () => {
  expect(domainVisibility("site", [], domain, "2026-11-19")).toMatchObject({
    answers: 0,
    lastDay: null,
    shareOfVoice: null,
    shareOfCitation: null,
    days: [],
    brands: [],
  });
});

it("counts each engine's answered checks and the ones that name the brand", () => {
  const miss = (prompt: string, engine: TrackingEngine) => answer(prompt, "Zoho only.", [], engine);
  const byBrand = miss("a", "chatgpt");
  const byDomain = miss("a", "perplexity");
  const { brand: _brand, domain: _domain, ...legacy } = miss("b", "perplexity");
  const result = engineVisibility(
    run("2026-11-19", [
      { ...byBrand, brand: { ...byBrand.brand!, mentioned: true } },
      miss("b", "chatgpt"),
      { ...unanswered("c", "chatgpt"), mentioned: true },
      { ...byDomain, domain: { ...byDomain.domain!, mentioned: true } },
      { ...legacy, mentioned: true },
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
