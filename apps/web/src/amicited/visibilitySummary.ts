import { defaultDomain } from "@amicited/cloud-client/setup";
import type { TrackingSnapshot } from "@amicited/cloud-client/tracking";
import {
  engineVisibility,
  latestVisibilityRun,
  type EngineVisibility,
} from "@amicited/cloud-client/visibility";

type Tracking = Pick<TrackingSnapshot, "configs" | "runs">;

/** One website's latest check per configured engine, or nothing when no engine has answered. */
export function websiteVisibility(snapshot: Tracking, projectId: string) {
  const config = snapshot.configs.find((c) => c.projectId === projectId);
  if (!config?.engines.length) return undefined;
  const run = latestVisibilityRun(snapshot.runs, projectId);
  if (!run) return undefined;
  const summary = engineVisibility(run, config.engines);
  return summary.checkedEngines ? { ...summary, day: run.day } : undefined;
}
export type WebsiteVisibility = NonNullable<ReturnType<typeof websiteVisibility>>;

export const engineLevel = ({ named, answered }: EngineVisibility) =>
  answered ? named / answered : 0;

/**
 * The open chat's website wins even without results, so the row never shows another site's
 * numbers beside it; otherwise the last used website, then the first with results.
 */
export function sidebarWebsiteVisibility(
  domains: readonly { projectId: string }[],
  snapshot: Tracking,
  routeProjectId: string | undefined,
  lastProjectId: string | undefined,
) {
  if (routeProjectId && domains.some((d) => d.projectId === routeProjectId))
    return websiteVisibility(snapshot, routeProjectId);
  const preferred = defaultDomain(domains, lastProjectId);
  const ordered = preferred ? [preferred, ...domains] : domains;
  for (const domain of ordered) {
    const summary = websiteVisibility(snapshot, domain.projectId);
    if (summary) return summary;
  }
  return undefined;
}

function localDay(at: Date) {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

export const visibilityDayLabel = (day: string, today = localDay(new Date())) =>
  day === today
    ? "today"
    : new Date(`${day}T12:00:00`).toLocaleDateString(undefined, {
        month: "short",
        day: "numeric",
        ...(day.slice(0, 4) === today.slice(0, 4) ? {} : { year: "numeric" }),
      });
