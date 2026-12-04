const visibility =
  "Read this domain's AI visibility in AmICited: find the prompt and answer tools with amicited_cloud_discover and call them with amicited_cloud_call. The answers, brands, citations and searches this computer checks are uploaded there. If the data is incomplete, say what is missing. ";
const discover =
  "Use amicited_cloud_discover to find the relevant tools for this domain and amicited_cloud_call for tools returned by discovery. ";
/** First, so every agent writes in the brand's voice and keeps to its allowed claims. */
const brand =
  "First read the Brand Book: call amicited_cloud_call with brandbook_get_skill, and follow its voice, words to avoid, allowed claims and output format in everything you write. ";
const draftOnly = " Leave the result in this chat for review.";

export const agentColors = [
  "blue",
  "indigo",
  "violet",
  "pink",
  "orange",
  "green",
  "teal",
  "cyan",
] as const;
export const agentFaces = ["rising", "falling", "peak", "valley", "wave", "steps"] as const;

type AgentColor = (typeof agentColors)[number];

/** The preferred color (a template's own) when free, else the first unused one. */
export function defaultAgentColor(used: readonly AgentColor[], preferred?: AgentColor) {
  const colors = new Set(used);
  if (preferred && !colors.has(preferred)) return preferred;
  return (
    agentColors.find((color) => !colors.has(color)) ??
    agentColors[used.length % agentColors.length]!
  );
}

function hash(value: string) {
  let result = 2166136261;
  for (const character of value) {
    result = Math.imul(result ^ character.codePointAt(0)!, 16777619);
  }
  return result >>> 0;
}

export function defaultAgentFace(name: string, templateId?: string | null) {
  return (
    agentTemplates.find((template) => template.id === templateId)?.avatar ??
    agentFaces[hash(name.trim()) % agentFaces.length]!
  );
}

export function agentLookFromId(id: string) {
  const value = hash(id);
  return {
    color: agentColors[value % agentColors.length]!,
    avatar: agentFaces[Math.floor(value / agentColors.length) % agentFaces.length]!,
  };
}

export const agentTemplates = [
  {
    id: "daily-article",
    color: "blue",
    avatar: "rising",
    name: "Daily article writer",
    description: "Draft an article for a tracked question where your brand is missing.",
    instruction:
      brand +
      visibility +
      discover +
      "Pick one tracked question with a recent answer that did not cite the brand. Check existing content. Write a sourced, useful article draft that directly answers the question. If there is no supported citation gap, explain why you skipped the draft." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] },
  },
  {
    id: "citation-gaps",
    color: "violet",
    avatar: "falling",
    name: "Weekly citation gap report",
    description: "Prioritize the tracked questions where your site could earn a citation.",
    instruction:
      brand +
      visibility +
      "Summarize the highest-priority citation gaps in the last seven days. Include the question, observed citations, and one specific next action for each gap. Distinguish missing checks from observed gaps." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [1] },
  },
  {
    id: "competitors",
    color: "pink",
    avatar: "peak",
    name: "Competitor watch",
    description: "Spot competitors gaining visibility in answers to your tracked questions.",
    instruction:
      brand +
      visibility +
      discover +
      "Compare competitors cited in recent tracked answers with the prior week where data exists. Give example questions and source links, and suggest one response. Flag any comparison that lacks enough data." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [3] },
  },
  {
    id: "content-pruning",
    color: "orange",
    avatar: "valley",
    name: "Content pruning",
    description:
      "Find pages that compete with each other or bloat the index, and propose what to cut.",
    instruction:
      brand +
      discover +
      "Search for and run the cannibalization report and the index bloat report for this domain. Group pages that compete for the same queries and pages that are indexed without earning traffic, clicks or citations. For each candidate, recommend one action: merge into a named stronger page with a 301 redirect, noindex, or remove. Never recommend cutting a page that earns AI citations, links or conversions; mark those keep. If a report is unavailable, say which one and stop." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [2] },
  },
  {
    id: "outreach",
    color: "cyan",
    avatar: "peak",
    name: "Link building outreach",
    description:
      "Pitch the authors of pages AI assistants cite most to link to your best matching page.",
    instruction:
      brand +
      visibility +
      discover +
      "Find the third-party pages AI assistants cite most often for this domain's tracked questions, and rank them by how many questions and assistants cite them. Skip competitors, directories and pages that already link to this domain. For the top five, find the author or editor and a public contact address on the page or site, pick the most relevant page on this domain for that topic, and draft a short, specific email offering it as a source. Do not invent contacts. Send only through an email tool connected in this chat, and only after I approve each email; otherwise leave the drafts here." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "10:00", weekdays: [3] },
  },
  {
    id: "monday-visibility",
    color: "green",
    avatar: "wave",
    name: "Monday visibility summary",
    description: "Recap how your brand appeared in AI answers over the past week.",
    instruction:
      brand +
      visibility +
      "Summarize the last seven days of AI visibility. Report changes against the previous week where coverage is comparable, show example answers and cite sources. End with the most useful next action." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "08:00", weekdays: [1] },
  },
  {
    id: "faq",
    color: "teal",
    avatar: "steps",
    name: "FAQ refresher",
    description: "Draft FAQ updates from recurring questions people ask AI assistants.",
    instruction:
      brand +
      visibility +
      discover +
      "Find recurring tracked questions that the domain's existing FAQ does not answer well. Verify facts against the site and the brand book. Draft up to three concise answers with source links and suggest where each answer belongs." +
      draftOnly,
    schedule: { type: "fixed_time", timeOfDay: "09:00", weekdays: [4] },
  },
] as const satisfies readonly {
  id: string;
  color: AgentColor;
  avatar: (typeof agentFaces)[number];
  name: string;
  description: string;
  instruction: string;
  schedule: { type: "fixed_time"; timeOfDay: string; weekdays: readonly number[] };
}[];
