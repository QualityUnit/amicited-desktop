import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { EngineId } from "@amicited/visibility/result";
export class ConnectionFailure extends Schema.TaggedError<ConnectionFailure>()(
  "ConnectionFailure",
  { message: Schema.String },
) {}
export const ConnectionId = Schema.Literals([
  "chatgpt",
  "perplexity",
  "gemini",
  "claude",
  "google",
  "meta_muse",
  "grok",
  "deepseek",
  "linkedin",
]);
export type ConnectionId = typeof ConnectionId.Type;
export const ConnectionStatus = Schema.Literals([
  "connected",
  "signed_out",
  "needs_attention",
  "not_set_up",
]);
export const VerificationStep = Schema.Literals(["open", "ask", "read"]);
export type VerificationStep = typeof VerificationStep.Type;
/** A passed check, kept while a newer one runs or fails so Stop can return to it. */
export const PassedVerification = Schema.Struct({
  prompt: Schema.String,
  answerPreview: Schema.String,
  startedAt: Schema.String,
  finishedAt: Schema.String,
});
/** AmICited asked an AI app a prompt on this computer and read the answer; `passed` means verified. */
export const ConnectionVerification = Schema.Struct({
  status: Schema.Literals(["running", "needs_user", "failed", "passed"]),
  /** The running step, or the step a check stopped at. */
  step: Schema.optionalKey(VerificationStep),
  prompt: Schema.String,
  reason: Schema.optionalKey(Schema.Literals(["sign_in", "captcha", "failed"])),
  message: Schema.optionalKey(Schema.String),
  issueId: Schema.optionalKey(Schema.String),
  answerPreview: Schema.optionalKey(Schema.String),
  startedAt: Schema.String,
  finishedAt: Schema.optionalKey(Schema.String),
  previous: Schema.optionalKey(PassedVerification),
  /** The check's own live tab, kept open while it runs or waits for the user. */
  tabId: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
});
export type ConnectionVerification = typeof ConnectionVerification.Type;
export const Connection = Schema.Struct({
  id: ConnectionId,
  status: ConnectionStatus,
  reconnectedAt: Schema.optionalKey(Schema.String),
  lastChecked: Schema.NullOr(Schema.String),
  lastUsed: Schema.NullOr(Schema.String),
  usedBy: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      label: Schema.String,
      projectId: Schema.optionalKey(Schema.String),
    }),
  ),
  signingIn: Schema.Boolean,
  /** The sign-in's tab while Connect is open. */
  tabId: Schema.optionalKey(Schema.String),
  threadId: Schema.optionalKey(Schema.String),
  /** One check per AI app, on the row of the site whose sign-in it uses. */
  verifications: Schema.optionalKey(
    Schema.Record(EngineId, Schema.optionalKey(ConnectionVerification)),
  ),
});
export const ConnectionRequest = Schema.Struct({
  threadId: Schema.String,
  connectionId: ConnectionId,
  message: Schema.String,
});
export const BrowserChoice = Schema.Literals(["app", "connector"]);
export type BrowserChoice = typeof BrowserChoice.Type;
/** The browser sign-ins and checks use: AmICited's own, or the user's through the AmICited Connector. */
export const BrowserMode = Schema.Struct({
  use: BrowserChoice,
  /** The browser the connector is connected from, or null. */
  connector: Schema.NullOr(Schema.String),
  /** What would let the connector connect, while it is not connected. */
  connectorSetup: Schema.NullOr(Schema.String),
});
export type BrowserMode = typeof BrowserMode.Type;
export const ConnectionsSnapshot = Schema.Struct({
  connections: Schema.Array(Connection),
  requests: Schema.Array(ConnectionRequest),
  usage: Schema.NullOr(Schema.Struct({ used: Schema.Number, limit: Schema.Number })),
  browser: Schema.optionalKey(BrowserMode),
});
export type ConnectionsSnapshot = typeof ConnectionsSnapshot.Type;
export const connectionRpcs = [
  Rpc.make("amicited.connections.subscribe", { success: ConnectionsSnapshot, stream: true }),
  Rpc.make("amicited.connections.status", {
    success: ConnectionsSnapshot,
    error: ConnectionFailure,
  }),
  ...(["check", "disconnect", "cancel", "finish"] as const).map((method) =>
    Rpc.make(`amicited.connections.${method}`, {
      payload: { connectionId: ConnectionId },
      success: ConnectionsSnapshot,
      error: ConnectionFailure,
    }),
  ),
  Rpc.make("amicited.connections.useBrowser", {
    payload: { use: BrowserChoice },
    success: ConnectionsSnapshot,
    error: ConnectionFailure,
  }),
  Rpc.make("amicited.connections.connect", {
    payload: { connectionId: ConnectionId, threadId: Schema.String },
    success: ConnectionsSnapshot,
    error: ConnectionFailure,
  }),
  /** Starts an AI app's check and returns; progress arrives on `subscribe`, `stopVerify` stops it. */
  Rpc.make("amicited.connections.verify", {
    payload: {
      engine: EngineId,
      prompt: Schema.String.check(Schema.isNonEmpty()),
      threadId: Schema.String,
      /** The website a failure's Issue is filed under; defaults to the first one. */
      projectId: Schema.optionalKey(Schema.String),
    },
    success: ConnectionsSnapshot,
    error: ConnectionFailure,
  }),
  Rpc.make("amicited.connections.stopVerify", {
    payload: { engine: EngineId },
    success: ConnectionsSnapshot,
    error: ConnectionFailure,
  }),
];
