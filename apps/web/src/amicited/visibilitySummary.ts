import { defaultDomain } from "@amicited/cloud-client/setup";
import type { ConnectionsSnapshot } from "@amicited/cloud-client/connectionsRpc";
import { recoveryToken, type TrackingSnapshot } from "@amicited/cloud-client/tracking";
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
  return summary.checkedEngines ? summary : undefined;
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

export function visibilityAttention(
  snapshot: Tracking,
  rows: ConnectionsSnapshot["connections"],
  projectId: string,
) {
  const config = snapshot.configs.find((c) => c.projectId === projectId);
  const latest = snapshot.runs.find((r) => r.projectId === projectId && r.status !== "missed");
  if (!config || !latest || latest.status === "stopped") return [];
  return config.engines.flatMap((engine) => {
    const answer = latest.answers.find(
      (a) =>
        a.engine === engine &&
        (a.status === "needs_sign_in" || a.status === "blocked") &&
        config.prompts.some((p) => p.enabled && p.id === a.promptId && p.text === a.prompt),
    );
    if (!answer) return [];
    if (recoveryToken(answer, rows)) return [];
    return [{ engine, projectId, blocked: answer.status === "blocked" }];
  });
}
