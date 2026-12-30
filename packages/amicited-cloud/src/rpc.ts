import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import { LinkedInDisplay } from "./linkedinDirectory.ts";
export const CloudConnection = Schema.Union([
  Schema.Struct({ state: Schema.Literal("disconnected") }),
  Schema.Struct({ state: Schema.Literal("connecting") }),
  Schema.Struct({
    state: Schema.Literal("connected"),
    workspace: Schema.String,
    plan: Schema.optionalKey(Schema.String),
    access: Schema.optionalKey(Schema.Literals(["free", "full", "unknown"])),
    scopes: Schema.Array(Schema.String),
  }),
  Schema.Struct({
    state: Schema.Literal("error"),
    kind: Schema.Literals(["auth", "plan_required", "no_credits", "rate_limited", "network"]),
    message: Schema.String,
    code: Schema.optionalKey(Schema.String),
    description: Schema.optionalKey(Schema.String),
    actionUrl: Schema.optionalKey(Schema.String),
  }),
]);
export class CloudApprovalExpired extends Schema.TaggedError<CloudApprovalExpired>()(
  "CloudApprovalExpired",
  { message: Schema.String },
) {}
export const PendingCloudApproval = Schema.Struct({
  linkedin: Schema.optionalKey(LinkedInDisplay),
  requestId: Schema.String,
  threadId: Schema.String,
  tool: Schema.String,
  title: Schema.String,
  consequence: Schema.String,
  family: Schema.Literals(["checks", "changes", "platformConnections", "deletes"]),
  summaryArguments: Schema.Record(Schema.String, Schema.Unknown),
  free: Schema.Boolean,
  readOnly: Schema.Boolean,
  arguments: Schema.Record(Schema.String, Schema.Unknown),
  message: Schema.String,
});
export type PendingCloudApproval = typeof PendingCloudApproval.Type;
export class DomainFailure extends Schema.TaggedError<DomainFailure>()("DomainFailure", {
  message: Schema.String,
}) {}
export const Cms = Schema.Literals([
  "wordpress",
  "webflow",
  "shopify",
  "wix",
  "squarespace",
  "hubspot",
  "ghost",
  "headless",
  "git",
  "unknown",
]);
const SiteMetadata = {
  cms: Schema.optionalKey(Cms),
  siteFiles: Schema.optionalKey(Schema.NullOr(Schema.String)),
  framework: Schema.optionalKey(Schema.NullOr(Schema.String)),
};
const DomainChatProject = Schema.Struct({
  projectId: Schema.String,
  siteFiles: Schema.NullOr(Schema.String),
  framework: Schema.NullOr(Schema.String),
});
const BrandProfileField = Schema.String.check(Schema.isMaxLength(400));
const BrandProfile = Schema.Struct({
  voice: BrandProfileField,
  audience: BrandProfileField,
  facts: BrandProfileField,
  avoid: BrandProfileField,
});
export type BrandProfile = typeof BrandProfile.Type;

export const ConfigureDomain = Schema.Struct({
  workspaceId: Schema.String,
  website: Schema.String,
  brand: Schema.String,
  projectId: Schema.optionalKey(Schema.String),
  copiedProjectId: Schema.optionalKey(Schema.String),
  domainId: Schema.optionalKey(Schema.String),
  mode: Schema.Literals(["cloud", "edit", "desktop"]),
  visibilityOnly: Schema.optionalKey(Schema.Boolean),
  ...SiteMetadata,
  brandProfile: Schema.optionalKey(BrandProfile),
});
export const DomainRecord = Schema.Struct({
  projectId: Schema.String,
  hostname: Schema.String,
  brand: Schema.String,
  connectionRef: Schema.String,
  chatProjectId: Schema.optionalKey(Schema.String),
  chatProjects: Schema.optionalKey(Schema.Array(DomainChatProject)),
  ...SiteMetadata,
  brandProfile: Schema.optionalKey(BrandProfile),
  domainId: Schema.optionalKey(Schema.String),
  workspaceId: Schema.optionalKey(Schema.String),
});
// A marketer project with no website; the project itself is upstream's.
export const LocalProjectRecord = Schema.Struct({
  projectId: Schema.String,
  /** The folder the user chose, or null for a managed folder. */
  folder: Schema.NullOr(Schema.String),
  workspaceId: Schema.optionalKey(Schema.String),
});
const SetupReview = Schema.Struct({
  reviewId: Schema.String,
  needsProfile: Schema.Boolean,
  prompts: Schema.Array(Schema.String),
  limit: Schema.Number,
  saved: Schema.Boolean,
  activationRequired: Schema.Boolean,
});
export type SetupReview = typeof SetupReview.Type;
const SetupAnswers = Schema.Struct({
  country: Schema.String,
  timezone: Schema.String,
  prompts: Schema.Array(Schema.String),
  profile: Schema.optionalKey(
    Schema.Struct({
      channel: Schema.Literals(["X", "I", "G", "A", "R", "O"]),
      other: Schema.String,
      phone: Schema.String,
    }),
  ),
});
export type SetupAnswers = typeof SetupAnswers.Type;

const SetupState = Schema.Struct({
  finished: Schema.Boolean,
  trackingOffered: Schema.optionalKey(Schema.Boolean),
  automaticCloudAudit: Schema.optionalKey(Schema.Boolean),
  lastDomain: Schema.optionalKey(Schema.String),
});
export const CloudWebsite = Schema.Struct({
  workspaceId: Schema.String,
  hostname: Schema.String,
  domainId: Schema.optionalKey(Schema.String),
  brand: Schema.optionalKey(Schema.String),
});
export type CloudWebsite = typeof CloudWebsite.Type;
/** One page of a workspace's domains; `total` counts every domain, matched or not. */
export const CloudWebsitePage = Schema.Struct({
  websites: Schema.Array(CloudWebsite),
  total: Schema.Number,
  nextOffset: Schema.optionalKey(Schema.Number),
});
const accountWorkspaceRowFields = {
  id: Schema.String,
  name: Schema.String,
  ownerEmail: Schema.optionalKey(Schema.String),
  canCreateDomains: Schema.optionalKey(Schema.Boolean),
};
export const AccountWorkspace = Schema.Struct({
  ...accountWorkspaceRowFields,
  email: Schema.String,
  userName: Schema.String,
  avatarUrl: Schema.optionalKey(Schema.String),
  plan: Schema.String,
  access: Schema.Literals(["free", "full", "unknown"]),
  sessionEnded: Schema.Boolean,
  attentionCount: Schema.Number,
  websites: Schema.Array(Schema.String),
  projectIds: Schema.optionalKey(Schema.Array(Schema.String)),
});
export const AccountStatus = Schema.Struct({
  state: Schema.Literals(["signed_out", "signed_in", "session_ended"]),
  workspaces: Schema.Array(AccountWorkspace),
  currentWorkspaceId: Schema.optionalKey(Schema.String),
  signingIn: Schema.Boolean,
  accountWide: Schema.optionalKey(Schema.Boolean),
  error: Schema.optionalKey(Schema.String),
});
import { AdLibraryPoll, AdLibraryResponse, AdLibrarySearch } from "./adLibrary.ts";
import { connectionRpcs } from "./connectionsRpc.ts";
import { linkedInRpcs } from "./linkedin.ts";
import { workerRpcs } from "./workers.ts";
export const cloudRpcs = [
  ...connectionRpcs,
  ...linkedInRpcs,
  ...workerRpcs,
  Rpc.make("amicited.adLibrary.start", {
    payload: AdLibrarySearch,
    success: AdLibraryResponse,
    error: DomainFailure,
  }),
  Rpc.make("amicited.adLibrary.poll", {
    payload: AdLibraryPoll,
    success: AdLibraryResponse,
    error: DomainFailure,
  }),
  Rpc.make("amicited.account.status", { success: AccountStatus, error: DomainFailure }),
  Rpc.make("amicited.account.subscribe", { success: AccountStatus, stream: true }),
  Rpc.make("amicited.account.searchWorkspaces", {
    payload: { query: Schema.String, cursor: Schema.optionalKey(Schema.String) },
    success: Schema.Struct({
      workspaces: Schema.Array(Schema.Struct(accountWorkspaceRowFields)),
      nextCursor: Schema.optionalKey(Schema.String),
    }),
    error: DomainFailure,
  }),
  ...(["addWorkspace", "cancelSignIn", "reopenSignIn", "signOut"] as const).map((method) =>
    Rpc.make(`amicited.account.${method}`, { success: AccountStatus, error: DomainFailure }),
  ),
  Rpc.make("amicited.account.removeWorkspace", {
    payload: { workspaceId: Schema.String },
    success: AccountStatus,
    error: DomainFailure,
  }),
  Rpc.make("amicited.account.selectWorkspace", {
    payload: { workspaceId: Schema.String },
    success: AccountStatus,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.older", { success: Schema.Array(DomainRecord), error: DomainFailure }),
  Rpc.make("amicited.domains.adopt", {
    payload: { projectId: Schema.String },
    success: DomainRecord,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.cloudEvidence", {
    payload: {
      projectId: Schema.String,
      tool: Schema.String,
      arguments: Schema.Record(Schema.String, Schema.Unknown),
    },
    success: Schema.Unknown,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.cloudSummary", {
    payload: { projectId: Schema.String },
    success: Schema.NullOr(
      Schema.Struct({
        domainId: Schema.String,
        promptCount: Schema.NullOr(Schema.Number),
        countries: Schema.NullOr(Schema.Array(Schema.String)),
        visibility: Schema.NullOr(Schema.Number),
      }),
    ),
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.listCloud", {
    payload: {
      workspaceId: Schema.optionalKey(Schema.String),
      refreshPlan: Schema.optionalKey(Schema.Boolean),
      preferredDomainId: Schema.optionalKey(Schema.String.check(Schema.isUUID())),
      query: Schema.optionalKey(Schema.String),
      offset: Schema.optionalKey(Schema.Number),
      limit: Schema.optionalKey(Schema.Number),
    },
    success: CloudWebsitePage,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.listCloudPrompts", {
    payload: { workspaceId: Schema.String, domainId: Schema.String },
    success: Schema.Array(Schema.String),
    error: DomainFailure,
  }),
  Rpc.make("amicited.setup.prepare", {
    payload: { projectId: Schema.String, country: Schema.String, suggest: Schema.Boolean },
    success: SetupReview,
    error: DomainFailure,
  }),
  Rpc.make("amicited.setup.start", {
    payload: { projectId: Schema.String, reviewId: Schema.String, answers: SetupAnswers },
    success: Schema.Void,
    error: DomainFailure,
  }),
  Rpc.make("amicited.setup.read", { success: SetupState, error: DomainFailure }),
  Rpc.make("amicited.setup.write", {
    payload: SetupState,
    success: Schema.Void,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.inspect", {
    payload: { path: Schema.String },
    success: Schema.Struct({ git: Schema.Boolean, framework: Schema.NullOr(Schema.String) }),
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.detectPlatform", {
    payload: { website: Schema.String },
    success: Cms,
  }),
  Rpc.make("amicited.domains.list", { success: Schema.Array(DomainRecord), error: DomainFailure }),
  Rpc.make("amicited.domains.save", {
    payload: {
      projectId: Schema.String,
      website: Schema.String,
      workspaceId: Schema.optionalKey(Schema.String),
      domainId: Schema.optionalKey(Schema.String),
      ...SiteMetadata,
      brand: Schema.optionalKey(Schema.String),
    },
    success: DomainRecord,
    error: DomainFailure,
  }),
  Rpc.make("amicited.projects.list", {
    success: Schema.Array(LocalProjectRecord),
    error: DomainFailure,
  }),
  Rpc.make("amicited.projects.add", {
    payload: {
      workspaceId: Schema.String,
      name: Schema.String,
      folder: Schema.optionalKey(Schema.NullOr(Schema.String)),
    },
    success: LocalProjectRecord,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.configure", {
    payload: ConfigureDomain,
    success: DomainRecord,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.status", {
    payload: { projectId: Schema.String },
    success: CloudConnection,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.reuse", {
    payload: { projectId: Schema.String, sourceProjectId: Schema.String },
    success: CloudConnection,
    error: DomainFailure,
  }),
  Rpc.make("amicited.domains.connection", {
    payload: {
      projectId: Schema.String,
      action: Schema.Literals(["status", "oauth", "disconnect"]),
      apiKey: Schema.optionalKey(Schema.String),
    },
    success: CloudConnection,
    error: DomainFailure,
  }),

  Rpc.make("amicited.cloud.subscribeApprovals", {
    success: Schema.Array(PendingCloudApproval),
    stream: true,
  }),
  Rpc.make("amicited.cloud.pendingApprovals", {
    success: Schema.Array(PendingCloudApproval),
  }),
  Rpc.make("amicited.cloud.resetAccess", {
    payload: { projectId: Schema.optionalKey(Schema.String) },
    success: CloudConnection,
  }),
  Rpc.make("amicited.cloud.answerApproval", {
    payload: {
      requestId: Schema.String,
      decision: Schema.Literals(["decline", "accept", "acceptForSession"]),
    },
    success: Schema.Unknown,
    error: CloudApprovalExpired,
  }),
  Rpc.make("amicited.cloud.status", { success: CloudConnection }),
  Rpc.make("amicited.cloud.connectOAuth", { success: CloudConnection }),
  Rpc.make("amicited.cloud.connectApiKey", {
    payload: { apiKey: Schema.String },
    success: CloudConnection,
  }),
  Rpc.make("amicited.cloud.disconnect", { success: CloudConnection }),
  Rpc.make("amicited.cloud.summary", {
    success: Schema.Struct({
      connection: CloudConnection,
      domains: Schema.optionalKey(
        Schema.Array(Schema.Struct({ id: Schema.String, name: Schema.String })),
      ),
      analytics: Schema.optionalKey(Schema.Unknown),
      headlines: Schema.optionalKey(
        Schema.Array(
          Schema.Struct({
            label: Schema.String,
            value: Schema.Union([Schema.String, Schema.Number]),
          }),
        ),
      ),
      reportUrl: Schema.optionalKey(Schema.String),
    }),
  }),
] as const;
