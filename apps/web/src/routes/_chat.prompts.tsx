import { createFileRoute } from "@tanstack/react-router";

import { AiVisibilityPage, parseVisibilitySearch } from "../amicited/AiVisibility";

// The former Prompts page: its links (Issues, onboarding, Connections) open the Prompts tab.
export const Route = createFileRoute("/_chat/prompts")({
  validateSearch: parseVisibilitySearch,
  component: AiVisibilityPage,
});
