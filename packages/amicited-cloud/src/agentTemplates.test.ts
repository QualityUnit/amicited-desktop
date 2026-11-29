import { expect, it } from "vite-plus/test";
import {
  agentColors,
  agentLookFromId,
  defaultAgentColor,
  defaultAgentFace,
} from "./agentTemplates.ts";

it("uses the first free color, then cycles through the palette", () => {
  expect(defaultAgentColor(["blue", "violet", "blue"])).toBe("indigo");
  expect(defaultAgentColor(agentColors)).toBe("blue");
  expect(defaultAgentColor([...agentColors, "blue"])).toBe("indigo");
  expect(defaultAgentColor(["blue"], "teal")).toBe("teal");
  expect(defaultAgentColor(["teal"], "teal")).toBe("blue");
});

it("uses a template face or a stable face from the agent's name", () => {
  expect(defaultAgentFace("Renamed agent", "daily-article")).toBe("rising");
  expect(defaultAgentFace(" Citation report ")).toBe(defaultAgentFace("Citation report"));
  expect(defaultAgentFace("Citation report")).not.toBe(defaultAgentFace("Competitor watch"));
  expect(agentLookFromId("agent-1")).not.toEqual(agentLookFromId("agent-2"));
});
