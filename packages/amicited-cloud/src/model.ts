export const MCP_URL = "https://api.flowhunt.io/mcp/amicited";
export const SUBSCRIPTION_URL = "https://app.flowhunt.io/amicited/subscription";
/** Cloud pages the desktop links to instead of drawing the same data itself. */
export type CloudPage =
  | "dashboard"
  | "prompts"
  | "brand-book"
  | "subscription"
  | "data-sources"
  | "linkedin-accounts";
/** A cloud AmICited page opened on one workspace and domain, with the params the cloud reads (`ws`, `domainId`). */
export function cloudPageUrl(
  page: CloudPage,
  scope: {
    workspaceId?: string | undefined;
    domainId?: string | undefined;
    /** On the Prompts page, the cloud prompt whose answers open. */
    promptId?: string | undefined;
  } = {},
) {
  const url = new URL(`https://app.flowhunt.io/amicited/${page}`);
  if (scope.workspaceId) url.searchParams.set("ws", scope.workspaceId);
  if (scope.workspaceId && scope.domainId) url.searchParams.set("domainId", scope.domainId);
  if (page === "prompts" && scope.promptId) url.searchParams.set("prompt", scope.promptId);
  return url.href;
}
export const DOCS_URL = "https://app.flowhunt.io/aistudio/settings?tab=apikeys&from=amicited";
export const SCOPES = ["amicited:read", "amicited:write", "amicited:spending"];
export const ACCOUNT_CLIENT_ID = "amicited-desktop";
export const ACCOUNT_SCOPES = ["openid", "profile", "email", "api"];
export type ErrorKind = "auth" | "plan_required" | "no_credits" | "rate_limited" | "network";
export type Connection =
  | { state: "disconnected" }
  | { state: "connecting" }
  | {
      state: "connected";
      workspace: string;
      plan?: string;
      access?: "free" | "full" | "unknown";
      scopes: readonly string[];
    }
  | {
      state: "error";
      kind: ErrorKind;
      message: string;
      code?: string;
      description?: string;
      actionUrl?: string;
    };

export function domainNames(domains: readonly { id: string; name: string }[] | undefined) {
  return domains?.map((domain) => domain.name) ?? [];
}

export function sessionRejected(error: unknown) {
  if (error && typeof error === "object") {
    if ("errorCode" in error && error.errorCode === "invalid_grant") return true;
    if ("status" in error && error.status === 401) return true;
    if ("code" in error && error.code === 401) return true;
  }
  return false;
}
