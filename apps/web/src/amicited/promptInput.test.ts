import { describe, expect, it } from "vite-plus/test";
import { parseCsvPrompts, parsePastedPrompts } from "./promptInput";

describe("parsePastedPrompts", () => {
  it("skips empty lines, repeats and prompts already tracked", () => {
    expect(
      parsePastedPrompts(
        "Best CRM for startups\n\n  best  crm for startups \r\nCRM pricing\nWhich CRM has an API?\n   \n",
        ["crm pricing"],
      ),
    ).toEqual(["Best CRM for startups", "Which CRM has an API?"]);
  });
});

describe("parseCsvPrompts", () => {
  it.each([
    {
      name: "prompt column by header, quoted cells with commas and quotes",
      csv: 'Volume,Prompt,Tag\r\n10,"Best CRM, for startups",a\n20,"Is ""Acme"" good?",b\n30,,c\n',
      expected: ["Best CRM, for startups", 'Is "Acme" good?'],
    },
    {
      name: "first column without a header",
      csv: "﻿Best CRM for startups,10\nCRM pricing,20\nbest crm for startups,30",
      expected: ["Best CRM for startups"],
    },
    {
      name: "a quoted cell spanning lines",
      csv: 'prompts\n"Which CRM\nhas an API?"\n',
      expected: ["Which CRM has an API?"],
    },
  ])("$name", ({ csv, expected }) => {
    expect(parseCsvPrompts(csv, ["CRM pricing"])).toEqual(expected);
  });
});
