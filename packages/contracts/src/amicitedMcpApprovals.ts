import { MCP_SERVER_KEY } from "@amicited/identity";
import * as Schema from "effect/Schema";

import { TrimmedNonEmptyString } from "./baseSchemas.ts";

/**
 * How a provider treats calls to one MCP server. `inherit` follows the thread's permission mode,
 * `ask` asks before every call, and `allow` runs calls without the provider's generic prompt.
 * The server's own confirmations (such as AmICited spending credits) still apply.
 */
export const McpServerApprovalMode = Schema.Literals(["inherit", "ask", "allow"]);
export type McpServerApprovalMode = typeof McpServerApprovalMode.Type;

/** Keyed by the server name the provider knows it by. A missing key means the default. */
export const McpServerApprovals = Schema.Record(Schema.String, McpServerApprovalMode);
export type McpServerApprovals = typeof McpServerApprovals.Type;

/** `null` restores that server's default. */
export const McpServerApprovalsPatch = Schema.Record(
  Schema.String,
  Schema.NullOr(McpServerApprovalMode),
);
export type McpServerApprovalsPatch = typeof McpServerApprovalsPatch.Type;

/** The built-in AmICited server every agent session gets. */
export const BUILT_IN_MCP_SERVER = MCP_SERVER_KEY;

export function mcpApprovalServerName(server: string): string {
  return server === `${BUILT_IN_MCP_SERVER}-direct` ? BUILT_IN_MCP_SERVER : server;
}

function defaultMcpServerApproval(server: string): McpServerApprovalMode {
  return server === BUILT_IN_MCP_SERVER ? "allow" : "inherit";
}

export function effectiveMcpServerApproval(
  approvals: McpServerApprovals,
  server: string,
): McpServerApprovalMode {
  return (
    (Object.hasOwn(approvals, server) ? approvals[server] : undefined) ??
    defaultMcpServerApproval(server)
  );
}

/**
 * On a provider snapshot: present only when the provider honors per-server approvals.
 * `servers` lists the MCP servers the provider's own configuration connects, without the built-in one.
 */
export const ServerProviderMcpServers = Schema.Struct({
  servers: Schema.Array(TrimmedNonEmptyString),
});
export type ServerProviderMcpServers = typeof ServerProviderMcpServers.Type;

const AmicitedConfirmationMode = Schema.Literals(["ask", "allow"]);
export type AmicitedConfirmationMode = typeof AmicitedConfirmationMode.Type;
export const AmicitedConfirmations = Schema.Struct({
  checks: Schema.optionalKey(AmicitedConfirmationMode),
  changes: Schema.optionalKey(AmicitedConfirmationMode),
  platformConnections: Schema.optionalKey(AmicitedConfirmationMode),
});
export type AmicitedConfirmations = typeof AmicitedConfirmations.Type;
export type AmicitedConfirmationFamily = keyof AmicitedConfirmations;

export const AmicitedConfirmationsPatch = Schema.Struct({
  checks: Schema.optionalKey(Schema.NullOr(AmicitedConfirmationMode)),
  changes: Schema.optionalKey(Schema.NullOr(AmicitedConfirmationMode)),
  platformConnections: Schema.optionalKey(Schema.NullOr(AmicitedConfirmationMode)),
});

export const McpToolApproval = Schema.Struct({
  server: Schema.String,
  tool: Schema.String,
  arguments: Schema.Record(Schema.String, Schema.Unknown),
  supportsSession: Schema.Boolean,
  supportsAlways: Schema.optionalKey(Schema.Boolean),
  keyboardAccept: Schema.optionalKey(Schema.Boolean),
});
export type McpToolApproval = typeof McpToolApproval.Type;
