import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { ThreadId, TrimmedNonEmptyString } from "./baseSchemas.ts";
import { ProviderInstanceId } from "./providerInstance.ts";

const McpConnectionTarget = Schema.Struct({
  session: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
});
export const McpConnection = Schema.Struct({
  ...McpConnectionTarget.fields,
  instanceId: ProviderInstanceId,
  threadId: ThreadId,
  status: Schema.Literals(["connected", "needs-auth", "failed", "pending", "disabled"]),
});
export type McpConnection = typeof McpConnection.Type;

const McpConnectionRequest = Schema.Struct({
  ...McpConnectionTarget.fields,
  action: Schema.Literals(["sign-in", "reconnect"]),
});
export type McpConnectionRequest = typeof McpConnectionRequest.Type;

export class McpConnectionError extends Schema.TaggedError<McpConnectionError>()(
  "McpConnectionError",
  { message: Schema.String },
) {}

export const mcpConnectionRpcs = [
  Rpc.make("amicited.mcp.subscribe", { success: Schema.Array(McpConnection), stream: true }),
  Rpc.make("amicited.mcp.connect", {
    payload: McpConnectionRequest,
    success: Schema.NullOr(Schema.String),
    error: McpConnectionError,
  }),
] as const;
