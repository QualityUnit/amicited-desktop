import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import {
  LinkedInAccount,
  LinkedInAvatar,
  LinkedInName,
  LinkedInCapacity,
  LinkedInId,
  LinkedInRevision,
} from "./linkedinDirectory.ts";

const text = (max: number) =>
  Schema.String.check(
    Schema.isMinLength(1),
    Schema.isMaxLength(max * 2),
    Schema.makeFilter((s) => s.trim().length > 0 && [...s].length <= max),
  );
const link = Schema.String.check(
  Schema.isMaxLength(2048),
  Schema.isPattern(/^https:\/\/[^/@\s\\]+(?:[/?#][^\s\\]*)?$/),
  Schema.makeFilter((s) => URL.canParse(s)),
);
const spans = Schema.Array(
  Schema.Struct({
    text: Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(250000)),
    bold: Schema.optionalKey(Schema.Boolean),
    italic: Schema.optionalKey(Schema.Boolean),
    underline: Schema.optionalKey(Schema.Boolean),
    href: Schema.optionalKey(link),
  }),
).check(Schema.isMinLength(1), Schema.isMaxLength(1000));
const block = Schema.Union([
  Schema.Struct({ type: Schema.Literals(["paragraph", "blockquote"]), children: spans }),
  Schema.Struct({
    type: Schema.Literal("heading"),
    level: Schema.Literals([1, 2]),
    children: spans,
  }),
  Schema.Struct({
    type: Schema.Literal("list"),
    ordered: Schema.Boolean,
    items: Schema.Array(spans).check(Schema.isMinLength(1), Schema.isMaxLength(500)),
  }),
  Schema.Struct({ type: Schema.Literal("image"), asset_id: LinkedInId }),
  Schema.Struct({ type: Schema.Literal("divider") }),
]);
type Span = (typeof spans.Type)[number];
const join = (v: readonly Span[]) => v.map((s) => s.text).join("");
export function articleText(blocks: readonly (typeof block.Type)[]) {
  return blocks
    .map((b) => {
      if (b.type === "list")
        return b.items.map((row, i) => (b.ordered ? `${i + 1}. ` : "• ") + join(row)).join("\n");
      if (b.type === "divider" || b.type === "image") return "";
      return join(b.children);
    })
    .join("\n\n");
}
export const LinkedInPost = Schema.Union([
  Schema.Struct({ kind: Schema.Literal("text"), text: text(3000) }),
  Schema.Struct({ kind: Schema.Literal("link"), text: text(3000), url: link }).check(
    Schema.makeFilter((post) => [...post.text].length + [...post.url].length + 2 <= 3000),
  ),
  Schema.Struct({
    kind: Schema.Literal("article"),
    mode: Schema.Literals(["draft", "publish"]),
    title: text(100),
    body: Schema.optionalKey(text(125000)),
    blocks: Schema.optionalKey(
      Schema.Array(block).check(Schema.isMinLength(1), Schema.isMaxLength(2000)),
    ),
    cover_asset_id: Schema.optionalKey(LinkedInId),
    share_text: Schema.optionalKey(text(3000)),
  }).check(
    Schema.makeFilter(({ blocks, body }) => {
      if (!blocks) return !!body;
      if (body !== undefined) return false;
      const images = blocks.filter((b) => b.type === "image");
      const plain = articleText(blocks);
      return (
        plain.trim().length > 0 &&
        [...plain].length <= 125000 &&
        images.length <= 20 &&
        new Set(images.map((b) => b.asset_id)).size === images.length
      );
    }),
  ),
]);
export type LinkedInPost = typeof LinkedInPost.Type;

export function postText(post: LinkedInPost) {
  switch (post.kind) {
    case "text":
      return post.text;
    case "link":
      return `${post.text}\n\n${post.url}`;
    case "article":
      return post.body ?? articleText(post.blocks ?? []);
  }
}

export const LinkedInInstant = Schema.String.check(
  Schema.isPattern(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:Z|[+-]\d\d:\d\d)$/),
);
export const linkedInTime = {
  run_at: LinkedInInstant,
  timezone: text(64).check(Schema.isPattern(/^(?:UTC|[A-Za-z0-9_+-]+(?:\/[A-Za-z0-9_+-]+)+)$/)),
};
export const linkedInContent = {
  ...linkedInTime,
  post: LinkedInPost,
  delivery: Schema.Literals(["assisted", "automatic"]),
};
export const linkedInProposal = { account_id: LinkedInId, ...linkedInContent };
export const linkedInTarget = { job_id: LinkedInId, expected_revision: LinkedInRevision };
export const LinkedInState = Schema.Literals([
  "awaiting_approval",
  "awaiting_member",
  "member_scheduled",
  "queued",
  "sending",
  "drafted",
  "published",
  "cancelled",
  "missed",
  "blocked",
  "failed",
  "unverified",
]);
export type LinkedInState = typeof LinkedInState.Type;
const reason = Schema.Literals([
  "CONSENT_REQUIRED",
  "SESSION_EXPIRED",
  "IDENTITY_MISMATCH",
  "CLOUD_UNAVAILABLE",
  "PLAN_LOCKED",
  "ACCOUNT_PAUSED",
  "REMOVED",
  "ROLE_REVOKED",
  "BINDING_MISMATCH",
  "KEYRING_LOCKED",
  "ASSET_UNAVAILABLE",
  "DELIVERY_UNAVAILABLE",
  "MISSED_WINDOW",
  "OUTCOME_UNKNOWN",
  "PROVIDER_REFUSED",
  "APPROVAL_EXPIRED",
  "STALE_REVISION",
  "RATE_LIMITED",
  "SCHEDULE_CONFLICT",
]);
export type LinkedInReason = typeof reason.Type;
export const LinkedInJob = Schema.Struct({
  ...linkedInProposal,
  job_id: LinkedInId,
  revision: LinkedInRevision,
  attempt: LinkedInRevision,
  account_revision: LinkedInRevision,
  state: LinkedInState,
  evidence: Schema.Literals(["none", "member", "provider"]),
  reason: Schema.NullOr(reason),
  retry_at: Schema.NullOr(Schema.String),
});
export type LinkedInJob = typeof LinkedInJob.Type;

export const LinkedInAsset = Schema.Struct({
  asset_id: LinkedInId,
  mime: Schema.Literals(["image/png", "image/jpeg"]),
  bytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 8388608 })),
});
export type LinkedInAsset = typeof LinkedInAsset.Type;
export const LinkedInSessionAction = Schema.Literals(["connect", "reconnect", "forget"]);
const label = LinkedInName;
export const LinkedInProfileCommand = Schema.Union([
  Schema.Struct({
    action: Schema.Literal("open"),
    profileId: LinkedInId,
    label,
    avatar_base64: Schema.optionalKey(LinkedInAvatar),
  }),
  Schema.Struct({ action: Schema.Literal("forget"), profileId: LinkedInId }),
  Schema.Struct({ action: Schema.Literal("close"), profileId: Schema.optionalKey(LinkedInId) }),
]);
export type LinkedInProfileCommand = typeof LinkedInProfileCommand.Type;
const LinkedInChange = Schema.Struct({
  members: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({
        account_id: LinkedInId,
        display_name: LinkedInName,
        avatar_base64: Schema.NullOr(LinkedInAvatar),
      }),
    ),
  ),
  retired: Schema.Array(LinkedInId),
  close: Schema.Array(LinkedInId),
});
export type LinkedInChange = typeof LinkedInChange.Type;
const LinkedInLocalAccount = Schema.Struct({
  ...LinkedInAccount.fields,
  local_label: Schema.NullOr(label),
  profile_id: Schema.NullOr(LinkedInId),
  status: Schema.Literals([
    "ready",
    "needs_consent",
    "paused",
    "plan_locked",
    "other_device",
    "unbound",
    "offline",
    "signed_out",
    "keyring_locked",
  ]),
  automatic: Schema.Array(Schema.Literals(["text", "link"])),
  assisted: Schema.Boolean,
  requested: Schema.NullOr(LinkedInSessionAction),
});
export type LinkedInLocalAccount = typeof LinkedInLocalAccount.Type;
export const LinkedInSnapshot = Schema.Struct({
  workspace_id: LinkedInId,
  authorization: Schema.optionalKey(
    Schema.Struct({
      authorization_id: LinkedInId,
      display_name: LinkedInName,
      photo: Schema.optionalKey(
        Schema.String.check(
          Schema.isMaxLength(700000),
          Schema.isPattern(/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/]+={0,2}$/),
        ),
      ),
    }),
  ),
  accounts: Schema.Array(LinkedInLocalAccount),
  capacity: Schema.NullOr(LinkedInCapacity),
  jobs: Schema.Array(LinkedInJob),
  needs_review: Schema.NullOr(LinkedInId),
  requesting_thread: Schema.NullOr(Schema.String),
  assets: Schema.Array(LinkedInAsset),
  api_available: Schema.Boolean,
  retired_profiles: Schema.Array(LinkedInId),
});
export type LinkedInSnapshot = typeof LinkedInSnapshot.Type;

export class LinkedInFailure extends Schema.TaggedError<LinkedInFailure>()("LinkedInFailure", {
  message: Schema.String,
  retryAfter: Schema.optionalKey(Schema.Int),
}) {}

const account = { account_id: LinkedInId, expected_revision: LinkedInRevision };
const key = { request_id: LinkedInId };
const LinkedInAction = Schema.Union([
  Schema.Struct({ action: Schema.Literal("refresh") }),
  Schema.Struct({ action: Schema.Literal("reserve"), ...key }),
  Schema.Struct({ action: Schema.Literal("prepare"), ...account, label }),
  Schema.Struct({ action: Schema.Literal("authorize"), ...account }),
  Schema.Struct({ action: Schema.Literal("cleared"), profile_id: LinkedInId }),
  Schema.Struct({
    action: Schema.Literal("connect"),
    ...account,
    label,
    avatar_base64: Schema.optionalKey(Schema.NullOr(LinkedInAvatar)),
    authorization_id: Schema.optionalKey(LinkedInId),
    connection_kind: Schema.Literals(["assisted", "member_api"]),
  }),
  Schema.Struct({ action: Schema.Literal("forget"), ...account }),
  Schema.Struct({ action: Schema.Literal("schedule"), ...key, ...linkedInProposal }),
  Schema.Struct({ action: Schema.Literal("cancel"), ...key, ...linkedInTarget }),
  Schema.Struct({
    action: Schema.Literal("replace"),
    ...key,
    ...linkedInTarget,
    ...linkedInContent,
  }),
  Schema.Struct({ action: Schema.Literal("retry"), ...key, ...linkedInTarget, ...linkedInTime }),
  Schema.Struct({ action: Schema.Literal("approve"), ...linkedInTarget }),
  Schema.Struct({ action: Schema.Literal("handoff"), ...linkedInTarget }),
  Schema.Struct({
    action: Schema.Literal("report"),
    ...linkedInTarget,
    outcome: Schema.Literals([
      "drafted",
      "member_scheduled",
      "published",
      "cancelled",
      "absent",
      "restricted",
    ]),
  }),
  Schema.Struct({ action: Schema.Literal("dismiss") }),
  Schema.Struct({ action: Schema.Literal("delete"), ...linkedInTarget }),
  Schema.Struct({
    action: Schema.Literal("import"),
    mime: LinkedInAsset.fields.mime,
    data: Schema.String.check(Schema.isMaxLength(11184812)),
    thread_id: Schema.optionalKey(Schema.String),
  }),
  Schema.Struct({ action: Schema.Literal("remove_asset"), asset_id: LinkedInId }),
]);
export type LinkedInAction = typeof LinkedInAction.Type;
export const linkedInRpcs = [
  Rpc.make("amicited.linkedin.manage", {
    payload: { workspace_id: LinkedInId, command: LinkedInAction },
    success: LinkedInSnapshot,
    error: LinkedInFailure,
  }),
  Rpc.make("amicited.linkedin.asset", {
    payload: { workspace_id: LinkedInId, asset_id: LinkedInId },
    success: Schema.String,
    error: LinkedInFailure,
  }),
  Rpc.make("amicited.linkedin.subscribe", {
    payload: { workspace_id: LinkedInId, with_members: Schema.optionalKey(Schema.Boolean) },
    success: LinkedInChange,
    stream: true,
  }),
];
