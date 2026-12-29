import { normalizeDomain } from "./domainModel.ts";
import type { CloudWebsite } from "./rpc.ts";

export interface SetupState {
  finished: boolean;
  trackingOffered?: boolean;
  automaticCloudAudit?: boolean;
  lastDomain?: string;
}
export function shouldShowSetup(loaded: boolean, _domainCount: number, finished: boolean) {
  return loaded && !finished;
}
export function defaultDomain<T extends { projectId: string }>(
  domains: readonly T[],
  lastDomain?: string | null,
) {
  return domains.find((d) => d.projectId === lastDomain) ?? domains[0];
}

export function setupAfterWebsite(access: string | undefined) {
  return access === "full" ? "cloud" : "apps";
}

function record(value: unknown): Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

export function cloudSetupWebsites(data: unknown, workspaceId: string): CloudWebsite[] {
  const container = record(data);
  const rows = Array.isArray(data)
    ? data
    : (container.domains ?? container.items ?? container.data);
  if (!Array.isArray(rows)) throw new Error("AmICited did not return a website list.");
  return rows.map((value) => {
    const row = record(value);
    const website = row.domain_name ?? row.hostname ?? row.name ?? row.domain;
    if (typeof website !== "string") throw new Error("AmICited returned an invalid website.");
    const { hostname } = normalizeDomain(website);
    const domainId = row.domain_id ?? row.id;
    const brand = row.brand_name ?? row.brand;
    return {
      workspaceId,
      hostname,
      ...(typeof domainId === "string" && domainId ? { domainId } : {}),
      ...(typeof brand === "string" && brand.trim() ? { brand } : {}),
    };
  });
}

export const DOMAIN_PAGE_SIZE = 10;
/** FlowHunt has no domain paging, so the full list is read and only one page leaves the server. */
export function pageCloudWebsites(
  websites: readonly CloudWebsite[],
  { query = "", offset = 0, limit = DOMAIN_PAGE_SIZE, preferredDomainId }: DomainPageRequest = {},
) {
  const term = query.trim().toLowerCase();
  const matched = term
    ? websites.filter((w) => `${w.brand ?? ""} ${w.hostname}`.toLowerCase().includes(term))
    : websites;
  const ordered = preferredDomainId
    ? matched.toSorted(
        (a, b) =>
          Number(b.domainId === preferredDomainId) - Number(a.domainId === preferredDomainId),
      )
    : matched;
  const start = Math.max(0, Math.floor(offset));
  const end = start + Math.max(1, Math.floor(limit));
  return {
    websites: ordered.slice(start, end),
    total: websites.length,
    ...(end < matched.length ? { nextOffset: end } : {}),
  };
}
export type DomainPageRequest = {
  preferredDomainId?: string;
  query?: string;
  offset?: number;
  limit?: number;
};

export function cloudSetupPrompts(data: unknown): string[] {
  const rows = Array.isArray(data) ? data : record(data).prompts;
  if (!Array.isArray(rows)) return [];
  return rows.flatMap((value) => {
    const row = record(value);
    const text =
      typeof value === "string"
        ? value
        : (row.content ?? row.prompt_text ?? row.prompt ?? row.text);
    return typeof text === "string" ? [text] : [];
  });
}

// FlowHunt's AMICITED_DOMAIN allowances are per workspace.
const domainLimits = new Map([
  ["free", 0],
  ["cancelled", 0],
  ["trial", 1],
  ["starter", 1],
  ["pro", 5],
  ["agency", 50],
  ["premium", 50],
  ["enterprise", Infinity],
]);

export function domainCreationBlock(
  workspace: { plan: string; access: string; canCreateDomains?: boolean; sessionEnded?: boolean },
  count: number,
) {
  if (workspace.sessionEnded) return "session";
  if (workspace.canCreateDomains === false) return "role";
  const limit = domainLimits.get(workspace.plan.trim().toLowerCase());
  if (limit === undefined || workspace.access === "unknown") return "unknown";
  if (count >= limit) return "limit";
  return null;
}

export function canStartOnDesktop(
  workspace: Parameters<typeof domainCreationBlock>[0],
  count: number,
) {
  return (
    count === 0 &&
    workspace.plan.toLowerCase() === "free" &&
    workspace.access === "free" &&
    domainCreationBlock(workspace, count) === "limit"
  );
}

export const domainCreationMessage = {
  session: "Sign in again to add a domain.",
  role: "Ask a workspace owner or admin to add a domain.",
  unknown: "Could not verify this workspace’s domain allowance.",
  limit: "This workspace’s plan has no room for another domain.",
};

export {
  agentColors,
  agentFaces,
  agentLookFromId,
  agentTemplates,
  defaultAgentColor,
  defaultAgentFace,
} from "./agentTemplates.ts";
