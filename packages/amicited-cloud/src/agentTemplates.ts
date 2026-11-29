const visibility =
  "Call amicited_tracking with action results for this domain. If the data is incomplete, say what is missing. ";
const discover =
  "Use amicited_cloud_discover to find the relevant tools for this domain and amicited_cloud_call for tools returned by discovery. ";
const draftOnly = " Leave the result in this chat for review.";

export const agentTemplates = [
  {
    id: "daily-article",
    name: "Daily article writer",
    description: "Draft an article for a tracked question where your brand is missing.",
    instruction:
      visibility +
      discover +
      "Pick one tracked question with a recent answer that did not cite the brand. Check existing content and the brandbook if available. Write a sourced, useful article draft that directly answers the question. If there is no supported citation gap, explain why you skipped the draft." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] },
  },
  {
    id: "citation-gaps",
    name: "Weekly citation gap report",
    description: "Prioritize the tracked questions where your site could earn a citation.",
    instruction:
      visibility +
      "Summarize the highest-priority citation gaps in the last seven days. Include the question, observed citations, and one specific next action for each gap. Distinguish missing checks from observed gaps." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
  },
  {
    id: "competitors",
    name: "Competitor watch",
    description: "Spot competitors gaining visibility in answers to your tracked questions.",
    instruction:
      visibility +
      discover +
      "Compare competitors cited in recent tracked answers with the prior week where data exists. Give example questions and source links, and suggest one response. Flag any comparison that lacks enough data." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [3] },
  },
  {
    id: "stale-page",
    name: "Stale page refresher",
    description: "Find one page worth updating and draft the changes.",
    instruction:
      "Call issues_list with status open for this domain. " +
      discover +
      "Check available page or citation evidence for dated facts, broken references or gaps. Pick one supported page, cite the evidence and draft a targeted update. If you cannot verify a stale page, say so." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [2] },
  },
  {
    id: "monday-visibility",
    name: "Monday visibility summary",
    description: "Recap how your brand appeared in AI answers over the past week.",
    instruction:
      visibility +
      "Summarize the last seven days of AI visibility. Report changes against the previous week where coverage is comparable, show example answers and cite sources. End with the most useful next action." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "08:00", weekdays: [1] },
  },
  {
    id: "faq",
    name: "FAQ refresher",
    description: "Draft FAQ updates from recurring questions people ask AI assistants.",
    instruction:
      visibility +
      discover +
      "Find recurring tracked questions that the domain's existing FAQ does not answer well. Verify facts against the site and brand material if available. Draft up to three concise answers with source links and suggest where each answer belongs." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [4] },
  },
] as const;
