import { createFileRoute } from "@tanstack/react-router";
import { IssuesPage } from "../marketingIssues";

export const Route = createFileRoute("/_chat/issues")({
  validateSearch: (search: Record<string, unknown>) => ({
    ...(typeof search.environment === "string" ? { environment: search.environment } : {}),
    ...(typeof search.site === "string" ? { site: search.site } : {}),
    ...(typeof search.issue === "string" ? { issue: search.issue } : {}),
  }),
  component: IssuesRoute,
});

function IssuesRoute() {
  const { environment, site, issue } = Route.useSearch();
  return (
    <IssuesPage
      key={JSON.stringify([environment, site, issue])}
      destination={environment}
      site={site}
      issueId={issue}
    />
  );
}
