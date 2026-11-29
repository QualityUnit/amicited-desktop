import { createFileRoute } from "@tanstack/react-router";

// AmICited extension: the marketer Settings dialog renders Account; this route only reserves the path.
export const Route = createFileRoute("/_chat/settings/account")({ component: () => null });
