import { useNavigate } from "@tanstack/react-router";
import { useEffect, type ReactNode } from "react";

export const showAiVisibilityInSidebar = false;

export function MarketingNavigationBridge({ children }: { children: ReactNode }) {
  const navigate = useNavigate();
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Router bridge for the standalone marketing UI package.
  useEffect(() => {
    const listener = (event: Event) => {
      const href = (event as CustomEvent<string>).detail;
      if (typeof href === "string" && /^\/(?![/\\])/.test(href)) void navigate({ href });
    };
    window.addEventListener("amicited-navigate", listener);
    return () => window.removeEventListener("amicited-navigate", listener);
  }, [navigate]);
  return children;
}
