import { useSyncExternalStore } from "react";
import { defaultDomain } from "@amicited/cloud-client/setup";
import type { Domain } from "@amicited/cloud-client/domains";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import type { LocalProject } from "@amicited/cloud-client/projects";
export const cache =
  (import.meta.hot?.data.domainCache as Map<string, readonly Domain[]> | undefined) ??
  new Map<string, readonly Domain[]>();
export const lastDomains = new Map<string, string>();
const activeDomainKey = (environmentId: string) => "amicited.active-domain." + environmentId;
const activeDomains = new Map<string, string>();
/** The website picked in Issues or AI Visibility, shared by both; null means all domains. */
export function readActiveDomain(environmentId: string): string | null {
  const picked = activeDomains.get(environmentId);
  if (picked !== undefined) return picked || null;
  try {
    return localStorage.getItem(activeDomainKey(environmentId)) || null;
  } catch {
    return null;
  }
}
export function setActiveDomain(environmentId: string, projectId: string | null) {
  activeDomains.set(environmentId, projectId ?? "");
  try {
    localStorage.setItem(activeDomainKey(environmentId), projectId ?? "");
  } catch {
    /* The choice still lasts until the app closes when storage is blocked. */
  }
  listeners.forEach((listener) => listener());
}
export function useActiveDomain(environmentId: string | null | undefined) {
  return useSyncExternalStore(subscribe, () =>
    environmentId ? readActiveDomain(environmentId) : null,
  );
}
const fixAllThreadKey = (environmentId: string, projectId: string) =>
  `amicited.fix-all.${environmentId}.${projectId}`;
/** The website's last "Fix all" chat, so Issues does not offer a second one while it runs. */
export function readFixAllThread(environmentId: string, projectId: string): string | null {
  try {
    return localStorage.getItem(fixAllThreadKey(environmentId, projectId));
  } catch {
    return null;
  }
}
export function setFixAllThread(environmentId: string, projectId: string, threadId: string) {
  try {
    localStorage.setItem(fixAllThreadKey(environmentId, projectId), threadId);
  } catch {
    /* Without storage, Fix all stays available while its chat runs. */
  }
}
export function readDefaultDomain(environmentId: string) {
  const rows = cache.get(environmentId) ?? [];
  return defaultDomain(rows, lastDomains.get(environmentId));
}
export const readFailures = new Set<string>();
export const listeners = new Set<() => void>();
export const empty: readonly Domain[] = [];
export const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
export function publish(environmentId: string, rows: readonly Domain[]) {
  cache.set(environmentId, rows);
  listeners.forEach((listener) => listener());
}
export const localProjectCache =
  (import.meta.hot?.data.localProjectCache as Map<string, readonly LocalProject[]> | undefined) ??
  new Map<string, readonly LocalProject[]>();
export const emptyLocalProjects: readonly LocalProject[] = [];
export function publishLocalProjects(environmentId: string, rows: readonly LocalProject[]) {
  localProjectCache.set(environmentId, rows);
  listeners.forEach((listener) => listener());
}
/** A marketer project added without a website. */
export function readLocalProject(environmentId: string, projectId: string | undefined) {
  return localProjectCache.get(environmentId)?.find((row) => row.projectId === projectId);
}
export function useLocalProject(
  environmentId: string | null | undefined,
  projectId: string | undefined,
) {
  return useSyncExternalStore(subscribe, () =>
    environmentId ? readLocalProject(environmentId, projectId) : undefined,
  );
}
export function domainForChatProject(domains: readonly Domain[], projectId: string | undefined) {
  const domain = domainByProject(domains, projectId);
  const project = domain?.chatProjects?.find((item) => item.projectId === projectId);
  return domain && project
    ? { ...domain, siteFiles: project.siteFiles, framework: project.framework }
    : domain;
}

export function readDomain(environmentId: string, projectId: string | undefined) {
  return domainForChatProject(cache.get(environmentId) ?? [], projectId);
}

if (import.meta.hot)
  import.meta.hot.dispose((data) => {
    data.domainCache = cache;
    data.localProjectCache = localProjectCache;
  });
