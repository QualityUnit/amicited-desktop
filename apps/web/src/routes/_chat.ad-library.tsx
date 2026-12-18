import { createFileRoute } from "@tanstack/react-router";

import { AdLibraryPage } from "../amicited/AdLibrary";

const searchUuid = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

export const Route = createFileRoute("/_chat/ad-library")({
  validateSearch: (raw: Record<string, unknown>): { search?: string } =>
    typeof raw.search === "string" && searchUuid.test(raw.search)
      ? { search: raw.search.toLowerCase() }
      : {},
  component: AdLibraryRoute,
});

function AdLibraryRoute() {
  const { search } = Route.useSearch();
  const navigate = Route.useNavigate();
  return (
    <AdLibraryPage
      linkedSearchId={search}
      clearLink={() => void navigate({ search: {}, replace: true })}
    />
  );
}
