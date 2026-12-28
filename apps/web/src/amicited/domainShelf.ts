import type { EnvironmentThreadShell } from "@t3tools/client-runtime/state/models";
import { effectiveSnoozed } from "@t3tools/client-runtime/state/thread-settled";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";

import { firstValidTimestampMs, resolveSidebarThreadStatus } from "../components/Sidebar.logic";
import { normalizeSearchText } from "../lib/utils";
import type { SidebarProjectSnapshot } from "../sidebarProjectGrouping";

const RECENT_QUIET_DOMAINS = 5;
const DOMAIN_SEARCH_LIMIT = 5;

type Refs = Pick<SidebarProjectSnapshot, "memberProjectRefs">;
type Located = Pick<EnvironmentThreadShell, "environmentId" | "projectId">;

const projectKeyOf = (value: Located) => `${value.environmentId}:${value.projectId}`;

/**
 * Splits domains into the ones listed in the sidebar and the rest, which stay behind
 * "More domains". Listed are pinned domains, domains in use, then the last few to go quiet.
 */
export function shelveQuietDomains<
  T extends {
    readonly group: Refs & Pick<SidebarProjectSnapshot, "displayName" | "pinned" | "createdAt">;
  },
>(input: {
  readonly domains: readonly T[];
  /** `environmentId:projectId` of every project with an open chat, or whose page is open. */
  readonly projectsInUse: ReadonlySet<string>;
  readonly threads: ReadonlyArray<
    Located & Pick<EnvironmentThreadShell, "latestUserMessageAt" | "settledAt">
  >;
}): { readonly listed: T[]; readonly more: T[] } {
  const quietSince = new Map<string, number>();
  for (const thread of input.threads) {
    const key = projectKeyOf(thread);
    quietSince.set(
      key,
      Math.max(
        quietSince.get(key) ?? 0,
        firstValidTimestampMs(thread.latestUserMessageAt),
        firstValidTimestampMs(thread.settledAt),
      ),
    );
  }
  const lastUsedAt = ({ group }: T) =>
    Math.max(
      firstValidTimestampMs(group.createdAt),
      ...group.memberProjectRefs.map((ref) => quietSince.get(projectKeyOf(ref)) ?? 0),
    );
  const byName = (left: T, right: T) =>
    left.group.displayName.localeCompare(right.group.displayName);

  const pinned = input.domains.filter((domain) => domain.group.pinned);
  const rest = input.domains.filter((domain) => !domain.group.pinned);
  const inUse = (domain: T) =>
    domain.group.memberProjectRefs.some((ref) => input.projectsInUse.has(projectKeyOf(ref)));
  const quiet = rest
    .filter((domain) => !inUse(domain))
    .toSorted((left, right) => lastUsedAt(right) - lastUsedAt(left) || byName(left, right));
  // A row for one more domain would take the space of the domain itself.
  const shown = quiet.length === RECENT_QUIET_DOMAINS + 1 ? quiet.length : RECENT_QUIET_DOMAINS;
  return {
    listed: [...pinned, ...rest.filter(inUse), ...quiet.slice(0, shown)],
    more: quiet.slice(shown).toSorted(byName),
  };
}

/** Chats waiting on the user, longest wait first. */
export function chatsNeedingYou<T extends EnvironmentThreadShell>(
  threads: readonly T[],
  cloudApprovalThreadIds: ReadonlySet<string>,
  now: string,
): T[] {
  return threads
    .filter((thread) => {
      if (effectiveSnoozed(thread, { now })) return false;
      const status = resolveSidebarThreadStatus(thread);
      return (
        cloudApprovalThreadIds.has(thread.id) ||
        status === "approval" ||
        status === "input" ||
        status === "request"
      );
    })
    .toSorted(
      (left, right) =>
        firstValidTimestampMs(left.updatedAt) - firstValidTimestampMs(right.updatedAt),
    );
}

/** The next waiting chat after the open one, so repeated clicks walk through all of them. */
export function nextChatNeedingYou<T extends Pick<EnvironmentThreadShell, "environmentId" | "id">>(
  waiting: readonly T[],
  openThreadKey: string | null,
): T | undefined {
  const keys = waiting.map((thread) =>
    scopedThreadKey(scopeThreadRef(thread.environmentId, thread.id)),
  );
  const open = openThreadKey === null ? -1 : keys.indexOf(openThreadKey);
  return [...waiting.slice(open + 1), ...waiting.slice(0, Math.max(open, 0))][0];
}

/** Domains whose name or aliases contain every word of the query, best match first. */
export function searchDomains<T extends Pick<SidebarProjectSnapshot, "displayName">>(
  domains: readonly T[],
  query: string,
  aliases: (domain: T) => readonly string[] = () => [],
): T[] {
  const normalized = normalizeSearchText(query);
  if (normalized.length === 0) return [];
  const words = normalized.split(" ");
  const names = new Map(domains.map((domain) => [domain, normalizeSearchText(domain.displayName)]));
  return domains
    .filter((domain) => {
      const text = [names.get(domain)!, ...aliases(domain).map(normalizeSearchText)].join(" ");
      return words.every((word) => text.includes(word));
    })
    .toSorted(
      (left, right) =>
        Number(names.get(right)!.startsWith(normalized)) -
          Number(names.get(left)!.startsWith(normalized)) ||
        left.displayName.localeCompare(right.displayName),
    )
    .slice(0, DOMAIN_SEARCH_LIMIT);
}
