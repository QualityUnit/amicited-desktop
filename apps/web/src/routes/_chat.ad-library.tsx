import { createFileRoute } from "@tanstack/react-router";

import { AdLibraryPage } from "../amicited/AdLibrary";

export const Route = createFileRoute("/_chat/ad-library")({ component: AdLibraryPage });
