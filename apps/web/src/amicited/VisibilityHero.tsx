import { DomainName } from "~/amicited/DomainLogo";
import { Link } from "@tanstack/react-router";
import type { ScopedProjectRef } from "@t3tools/contracts";
import type { ReactNode } from "react";
import { SignalMark } from "@amicited/ui-marketing";
import { Tooltip, TooltipPopup, TooltipTrigger } from "~/components/ui/tooltip";
import { useDomains } from "../marketingDomains";
import { useTracking } from "./amicitedTracking";
import { engineLabel } from "./trackingPresentation";
import { engineLevel, visibilityDayLabel, websiteVisibility } from "./visibilitySummary";

/** A new marketer chat's latest AI visibility for its website, or `fallback` until there is one. */
export function VisibilityHero({
  projectRef,
  fallback,
}: {
  projectRef: ScopedProjectRef | null;
  fallback: ReactNode;
}) {
  const tracking = useTracking(projectRef?.environmentId);
  const { rows } = useDomains(projectRef?.environmentId);
  const domain = rows.find((row) => row.projectId === projectRef?.projectId);
  const summary =
    domain && tracking.loaded ? websiteVisibility(tracking.snapshot, domain.projectId) : undefined;
  if (!domain || !summary)
    return (
      <div data-am-hero="home">
        <div className="min-w-0">
          <p data-am-eyebrow="">
            {domain ? <DomainName hostname={domain.hostname} /> : "AmICited Desktop"}
          </p>
          {fallback}
        </div>
      </div>
    );
  const headline = `Named by ${summary.namedEngines} of ${summary.checkedEngines}`;
  const results = summary.engines
    .map(
      ({ engine, named, answered }) =>
        `${engineLabel(engine)} ${answered ? `${named} of ${answered}` : "not checked"}`,
    )
    .join(", ");
  return (
    <div data-am-hero="visibility">
      <Tooltip>
        <TooltipTrigger
          render={
            <Link
              to="/visibility"
              className="group pointer-events-auto mx-auto flex w-fit max-w-full items-center gap-4 rounded-2xl px-4 py-1 outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
            />
          }
        >
          <SignalMark
            size={64}
            surface="card"
            levels={summary.engines.map((row) => {
              const level = engineLevel(row);
              return level && Math.max(level, 0.15);
            })}
            state={summary.namedEngines ? "done" : "resting"}
            label={results}
            className="shrink-0 text-foreground group-hover:[&>rect]:fill-accent"
          />
          <div className="flex min-w-0 flex-col">
            <h1 className="font-normal text-2xl text-foreground tracking-tight sm:text-3xl">
              {headline}
              <span className="sr-only"> AI assistants</span>
            </h1>
            <span className="text-sm text-muted-foreground">
              <DomainName hostname={domain.hostname} /> · {visibilityDayLabel(summary.day)}
            </span>
          </div>
        </TooltipTrigger>
        {/* Not linked to the link for assistive tech, so the mark's label is read once. */}
        <TooltipPopup aria-hidden>{results}</TooltipPopup>
      </Tooltip>
    </div>
  );
}
