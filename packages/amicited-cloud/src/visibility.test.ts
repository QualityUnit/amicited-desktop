import { answeredResult, unansweredResult } from "@amicited/visibility/result";
import { expect, it } from "vite-plus/test";
import { trackingAnswer, type TrackingEngine, type TrackingRun } from "./tracking.ts";
import {
  domainVisibility,
  engineVisibility,
  latestVisibilityRun,
  promptDetail,
} from "./visibility.ts";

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
    position: null,
    // Prompt a named Acme; b never did.
    citedPromptShare: 50,
    previousCitedPromptShare: null,
    brands: [
      {
        name: "Acme",
        share: 50,
        you: true,
        days: [
          { day: "2026-11-18", share: 33.3 },
          { day: "2026-11-19", share: 100 },
        ],
      },
      {
        name: "HubSpot",
        share: 25,
        you: false,
        days: [
          { day: "2026-11-18", share: 33.3 },
          { day: "2026-11-19", share: 0 },
        ],
      },
      { name: "Zoho", share: 25, you: false },
    ],
    domains: [
      { domain: "acme.com", count: 2, you: true },
      { domain: "docs.acme.com", count: 1, you: true },
      { domain: "g2.com", count: 1, you: false },
      { domain: "zoho.com", count: 1, you: false },
    ],
    prompts: [
      {
        promptId: "a",
        engines: [
          {
            engine: "chatgpt",
            runId: "2026-11-19",
            day: "2026-11-19",
            named: true,
            citations: 2,
            position: null,
          },
        ],
        citations: 2,
        rank: null,
        shareOfVoice: 66.7,
        competitors: [],
      },
      // The failed check on the 19th leaves the 18th's answer as b's latest.
      {
        promptId: "b",
        engines: [{ engine: "chatgpt", runId: "2026-11-18", named: false, citations: 0 }],
        shareOfVoice: 0,
        competitors: ["Zoho"],
      },
    ],
  });
});

it("reports per prompt which apps named the brand, its best rank and the previous period", () => {
  const result = domainVisibility(
    "site",
    [
      run("2026-11-10", [answer("p", "1. HubSpot\n2. Zoho\n3. Acme", [])]),
      run("2026-11-19", [
        answer("p", "1. Acme\n2. HubSpot", []),
        answer("p", "1. HubSpot\n2. Zoho", ["https://acme.com/a"], "perplexity"),
      ]),
    ],
    domain,
    "2026-11-19",
    7,
  );
  expect(result).toMatchObject({
    from: "2026-11-13",
    position: 1,
    previousPosition: 3,
    citedPromptShare: 100,
    previousCitedPromptShare: 100,
    prompts: [
      {
        promptId: "p",
        engines: [
          { engine: "chatgpt", named: true, citations: 0, position: 1 },
          { engine: "perplexity", named: false, citations: 1, position: null },
        ],
        citations: 1,
        rank: 1,
        // Acme once among Acme, HubSpot, HubSpot and Zoho.
        shareOfVoice: 25,
        competitors: ["HubSpot", "Zoho"],
      },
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
    position: null,
    previousPosition: null,
    citedPromptShare: null,
    previousCitedPromptShare: null,
    days: [],
    brands: [],
    domains: [],
    prompts: [],
  });
});

it("details one prompt per app and day, an answer outranking a failed recheck", () => {
  const failed = (engine: TrackingEngine, capturedAt: string) =>
    trackingAnswer(
      "a",
      unansweredResult(
        { engine, prompt: "a", capturedAt, country: "US" },
        "logged_out",
        "Signed out",
      ),
    );
  const result = promptDetail(
    "site",
    "a",
    [
      run("2026-11-01", [answer("a", "Acme.", ["https://acme.com"])]),
      run("2026-11-18", [
        answer("a", "1. HubSpot\n2. Acme", ["https://acme.com/x", "https://g2.com/y"]),
        answer("a", "Zoho only.", ["https://zoho.com"], "perplexity"),
        answer("b", "Acme.", ["https://acme.com"]),
      ]),
      run("2026-11-19", [
        failed("chatgpt", "2026-11-19T09:00:00Z"),
        answer("a", "Acme leads.", ["https://www.acme.com/"], "perplexity", "2026-11-19T09:01:00Z"),
      ]),
      { ...run("2026-11-19", [failed("perplexity", "2026-11-19T09:30:00Z")]), id: "rerun" },
    ],
    domain,
    "2026-11-19",
    7,
  );
  expect(result).toMatchObject({
    from: "2026-11-13",
    // ChatGPT on the 18th, Perplexity on the 18th and 19th; the 1st is outside the window.
    answers: 3,
    lastDay: "2026-11-19",
    lastCheckedAt: "2026-11-19T09:30:00Z",
    // Acme 2 of 4 mentions (HubSpot, Acme, Zoho, Acme).
    shareOfVoice: 50,
    position: 2,
    citations: 2,
    citedAnswers: 2,
    appsAnswered: 2,
    appsCited: 2,
    days: [
      {
        day: "2026-11-18",
        checks: [
          { engine: "chatgpt", status: "answered", named: true, position: 2, citations: 1 },
          { engine: "perplexity", status: "answered", named: false, position: null, citations: 0 },
        ],
      },
      {
        day: "2026-11-19",
        checks: [
          { engine: "chatgpt", status: "needs_sign_in", named: false, citations: 0 },
          { engine: "perplexity", status: "answered", named: true, citations: 1 },
        ],
      },
    ],
    brands: [
      {
        name: "Acme",
        share: 50,
        you: true,
        days: [
          { day: "2026-11-18", share: 33.3 },
          { day: "2026-11-19", share: 100 },
        ],
        engines: [
          { engine: "chatgpt", days: [{ day: "2026-11-18", share: 50 }] },
          {
            engine: "perplexity",
            days: [
              { day: "2026-11-18", share: 0 },
              { day: "2026-11-19", share: 100 },
            ],
          },
        ],
      },
      { name: "HubSpot", share: 25, you: false },
      { name: "Zoho", share: 25, you: false },
    ],
    domains: [
      { domain: "acme.com", count: 2, you: true },
      { domain: "g2.com", count: 1, you: false },
      { domain: "zoho.com", count: 1, you: false },
    ],
    // ChatGPT failed on the 19th, so its latest answer is the 18th's.
    latest: [
      {
        engine: "chatgpt",
        runId: "2026-11-18",
        day: "2026-11-18",
        status: "answered",
        position: 2,
        excerpt: "1. HubSpot\n2. Acme",
        sources: [
          { url: "https://acme.com/x", domain: "acme.com" },
          { url: "https://g2.com/y", domain: "g2.com" },
        ],
      },
      { engine: "perplexity", runId: "2026-11-19", status: "answered", named: true },
    ],
  });
});

it("reports a prompt's failures but no measurement when nothing answered", () => {
  const result = promptDetail(
    "site",
    "a",
    [
      run("2026-11-19", [
        trackingAnswer(
          "a",
          unansweredResult(
            { engine: "chatgpt", prompt: "a", capturedAt: "2026-11-19T09:00:00Z", country: "US" },
            "blocked",
            "Captcha",
          ),
        ),
      ]),
    ],
    domain,
    "2026-11-19",
  );
  expect(result).toMatchObject({
    answers: 0,
    shareOfVoice: null,
    position: null,
    citations: 0,
    appsAnswered: 0,
    brands: [],
    domains: [],
    days: [{ day: "2026-11-19", checks: [{ engine: "chatgpt", status: "blocked" }] }],
    latest: [{ engine: "chatgpt", status: "blocked", reason: "Captcha", sources: [] }],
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
