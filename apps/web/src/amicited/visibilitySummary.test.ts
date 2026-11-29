import type {
  TrackingAnswer,
  TrackingConfig,
  TrackingEngine,
  TrackingRun,
} from "@amicited/cloud-client/tracking";
import { expect, it } from "vite-plus/test";
import {
  sidebarWebsiteVisibility,
  visibilityDayLabel,
  websiteVisibility,
} from "./visibilitySummary";

const answer = (
  engine: TrackingEngine,
  mentioned: boolean,
  status: TrackingAnswer["status"] = "answered",
): TrackingAnswer => ({
  prompt: "p",
  promptId: "p",
  engine,
  status,
  excerpt: "",
  mentioned,
  position: null,
  competitorsMentioned: [],
  citations: [],
});
const run = (projectId: string, day: string, answers: TrackingAnswer[]): TrackingRun => ({
  id: `${projectId}-${day}`,
  projectId,
  day,
  status: "complete",
  total: answers.length,
  answers,
});
const config = (projectId: string, engines: TrackingEngine[]): TrackingConfig => ({
  projectId,
  country: "US",
  time: "09:00",
  engines,
  prompts: [],
});

it("summarises a website only when a configured engine has answered", () => {
  const runs = [
    run("a", "2026-11-29", [answer("chatgpt", true), answer("claude", false)]),
    run("b", "2026-11-29", [answer("chatgpt", true, "needs_sign_in")]),
  ];
  expect(
    websiteVisibility({ configs: [config("a", ["chatgpt", "claude", "gemini"])], runs }, "a"),
  ).toEqual({
    engines: [
      { engine: "chatgpt", named: 1, answered: 1 },
      { engine: "claude", named: 0, answered: 1 },
      { engine: "gemini", named: 0, answered: 0 },
    ],
    namedEngines: 1,
    checkedEngines: 2,
    day: "2026-11-29",
  });
  expect(websiteVisibility({ configs: [], runs }, "a")).toBeUndefined();
  expect(websiteVisibility({ configs: [config("a", [])], runs }, "a")).toBeUndefined();
  expect(websiteVisibility({ configs: [config("b", ["chatgpt"])], runs }, "b")).toBeUndefined();
  expect(websiteVisibility({ configs: [config("a", ["gemini"])], runs }, "a")).toBeUndefined();
});

it("summarises the open chat's website, else the last used, else the first with results", () => {
  const snapshot = {
    configs: [config("a", ["chatgpt"]), config("b", ["chatgpt"]), config("c", ["chatgpt"])],
    runs: [
      run("b", "2026-11-28", [answer("chatgpt", true)]),
      run("c", "2026-11-28", [answer("chatgpt", false)]),
    ],
  };
  const domains = [{ projectId: "a" }, { projectId: "b" }, { projectId: "c" }];
  const named = (projectId: string | undefined, last: string | undefined) =>
    sidebarWebsiteVisibility(domains, snapshot, projectId, last)?.namedEngines;
  expect(named("c", "b")).toBe(0);
  expect(named("a", "c")).toBeUndefined();
  expect(named("unregistered", "c")).toBe(0);
  expect(named(undefined, undefined)).toBe(1);
});

it("labels the check's day as today or as a date", () => {
  expect(visibilityDayLabel("2026-11-29", "2026-11-29")).toBe("today");
  expect(visibilityDayLabel("2026-11-28", "2026-11-29")).not.toBe("today");
  expect(visibilityDayLabel("2025-11-28", "2026-11-29")).toContain("2025");
});
