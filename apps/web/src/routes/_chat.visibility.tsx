import { createFileRoute } from "@tanstack/react-router";

import { AiVisibilityPage, parseVisibilitySearch } from "../amicited/AiVisibility";

export const Route = createFileRoute("/_chat/visibility")({
  validateSearch: parseVisibilitySearch,
  component: AiVisibilityPage,
});
