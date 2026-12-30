import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const LinkedInId = Schema.String.check(
  Schema.isPattern(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/),
);
export const LinkedInRevision = Schema.Int.check(
  Schema.isBetween({ minimum: 1, maximum: 2147483647 }),
);
export const LinkedInPage = {
  limit: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 50 }))),
  offset: Schema.optionalKey(Schema.Int.check(Schema.isBetween({ minimum: 0, maximum: 10000 }))),
};
const account = { account_id: LinkedInId };
const mutation = { ...account, expected_revision: LinkedInRevision };
const directoryTools = {
  linkedin_accounts_list: Schema.Struct(LinkedInPage),
  linkedin_accounts_get: Schema.Struct(account),
  linkedin_accounts_reserve: Schema.Struct({
    request_id: LinkedInId,
    employee_user_id: Schema.optionalKey(LinkedInId),
  }),
  linkedin_accounts_set_paused: Schema.Struct({ ...mutation, paused: Schema.Boolean }),
  linkedin_accounts_remove: Schema.Struct(mutation),
};

const validators = new Map(
  Object.entries(directoryTools).map(
    ([name, schema]) =>
      [name, Schema.decodeUnknownOption(schema, { onExcessProperty: "error" })] as const,
  ),
);

export function isDirectoryTool(name: string): name is keyof typeof directoryTools {
  return Object.hasOwn(directoryTools, name);
}

export const LinkedInName = Schema.String.check(
  Schema.isMaxLength(160),
  Schema.makeFilter(
    (s) =>
      s.trim() === s &&
      s.length > 0 &&
      [...s].length <= 80 &&
      !/[\p{Cc}\p{Bidi_Control}]/u.test(s) &&
      !/^(?:urn:uuid:)?\{?[a-f0-9]{8}(?:-?[a-f0-9]{4}){3}-?[a-f0-9]{12}\}?$/i.test(s) &&
      !/[a-z][a-z0-9+.-]*:\/\/|www\.|linkedin\.com(?:[/?#:]|$)/i.test(s) &&
      /[^\s\p{Cf}\p{Mn}\p{Me}]/u.test(s),
  ),
);
export const LinkedInAvatar = Schema.String.check(
  Schema.isMaxLength(16384),
  Schema.isPattern(/^\/9j\/[a-zA-Z0-9+/]+={0,2}$/),
  Schema.makeFilter((s) => s.length % 4 === 0),
);
export const LinkedInDisplay = Schema.Struct({
  display_name: Schema.NullOr(LinkedInName),
  avatar_base64: Schema.NullOr(LinkedInAvatar),
});
export type LinkedInDisplay = typeof LinkedInDisplay.Type;

export function directoryApproval(
  name: string,
  args: Record<string, unknown>,
  display?: LinkedInDisplay,
) {
  if (!isDirectoryTool(name)) return;
  const member = display?.display_name;
  switch (name) {
    case "linkedin_accounts_list":
    case "linkedin_accounts_get":
      return {
        title: member ? `View ${member} on LinkedIn` : "View LinkedIn accounts",
        consequence: "Reads account settings and availability in this workspace.",
      };
    case "linkedin_accounts_reserve":
      return {
        title: "Reserve a LinkedIn account",
        consequence: "Holds a subscription slot for 15 minutes while the member finishes setup.",
      };
    case "linkedin_accounts_set_paused":
      return {
        title: `${args.paused ? "Pause" : "Resume"} ${member ?? "this member"} on LinkedIn`,
        consequence: args.paused
          ? "Stops new tasks. Anything already scheduled on LinkedIn stays there."
          : "Allows new tasks. Blocked posts still need review.",
      };
    case "linkedin_accounts_remove":
      return {
        title: member ? `Remove ${member} from LinkedIn accounts` : "Remove this LinkedIn account",
        consequence:
          "Releases this slot and stops pending work. Anything already scheduled on LinkedIn stays there.",
      };
  }
}

export function acceptsDirectoryArguments(name: string, args: unknown) {
  const decode = validators.get(name);
  return !decode || Option.isSome(decode(args));
}

export const LinkedInAccount = Schema.Struct({
  ...account,
  display_name: Schema.optionalKey(LinkedInDisplay.fields.display_name),
  avatar_base64: Schema.optionalKey(LinkedInDisplay.fields.avatar_base64),
  workspace_id: LinkedInId,
  operator_user_id: LinkedInId,
  employee_user_id: Schema.NullOr(LinkedInId),
  state: Schema.Literals(["pending", "enabled", "paused"]),
  revision: LinkedInRevision,
  device_id: Schema.NullOr(LinkedInId),
  connection_kind: Schema.NullOr(Schema.Literals(["assisted", "member_api"])),
  expires_at: Schema.NullOr(Schema.String),
  plan_locked: Schema.Boolean,
});
export type LinkedInAccount = typeof LinkedInAccount.Type;
export const LinkedInCapacity = Schema.Struct({
  plan: Schema.Literals(["none", "cancelled", "trial", "starter", "pro", "premium", "enterprise"]),
  limit: Schema.Int,
  used: Schema.NullOr(Schema.Int),
  can_add: Schema.Boolean,
});
export const LinkedInDirectory = Schema.Struct({
  items: Schema.Array(LinkedInAccount),
  total: Schema.Int,
  capacity: LinkedInCapacity,
});
export const LinkedInCheck = Schema.Struct({
  ...account,
  revision: LinkedInRevision,
  eligible: Schema.Literal(true),
});
export const LinkedInTask = Schema.Struct({
  ...account,
  revision: LinkedInRevision,
  job_id: LinkedInId,
  task_id: LinkedInId,
  expires_at: Schema.String,
});
