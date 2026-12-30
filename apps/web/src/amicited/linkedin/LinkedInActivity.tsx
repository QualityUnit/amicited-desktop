import type { LinkedInChange } from "@amicited/cloud-client/linkedin";
import { LinkedInId, LinkedInName } from "@amicited/cloud-client/linkedinDirectory";
import { Link } from "@tanstack/react-router";
import type { EnvironmentId } from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { MemberAvatar } from "./MemberAvatar";
import { useMemberPhotos } from "./usePublishing";

const labels: Record<string, string> = {
  linkedin_accounts_list: "LinkedIn accounts",
  linkedin_accounts_reserve: "LinkedIn account setup",
  linkedin_accounts_set_paused: "LinkedIn publishing settings",
  linkedin_accounts_get: "LinkedIn profile",
  linkedin_accounts_remove: "LinkedIn account removal",
  list_accounts: "LinkedIn accounts",
  request_session: "LinkedIn sign-in request",
  list_assets: "LinkedIn article images",
  preview: "LinkedIn preview",
  schedule: "LinkedIn proposal",
  get_job: "LinkedIn schedule",
  list_jobs: "LinkedIn schedule",
  replace_job: "Updated LinkedIn proposal",
  cancel_job: "LinkedIn cancellation",
  request_review: "LinkedIn review request",
  retry_job: "LinkedIn retry request",
};
const record = (v: unknown): Record<string, unknown> =>
  v && typeof v === "object" ? (v as Record<string, unknown>) : {};
const isId = Schema.is(LinkedInId);
const isName = Schema.is(LinkedInName);

type Activity = {
  tool: string;
  payload: unknown;
  status: string | undefined;
  environmentId?: EnvironmentId | undefined;
  workspaceId?: string | undefined;
};

export function LinkedInActivity(props: Activity) {
  return props.environmentId && props.workspaceId ? (
    <WithPhotos {...props} environmentId={props.environmentId} workspaceId={props.workspaceId} />
  ) : (
    <ActivitySummary {...props} />
  );
}

function WithPhotos(props: Activity & { environmentId: EnvironmentId; workspaceId: string }) {
  const members = useMemberPhotos(props.environmentId, props.workspaceId);
  return <ActivitySummary {...props} members={members} />;
}

function ActivitySummary({
  tool,
  payload,
  status,
  members,
  workspaceId,
}: Activity & { members?: LinkedInChange["members"] }) {
  const response = record(payload);
  const data = record(response.structuredContent ?? payload);
  const failed = response.isError === true || status === "failed" || status === "error";
  const stopped = status === "cancelled" || status === "interrupted";
  const entries = Array.isArray(data.items) ? data.items : [data];
  const shown = new Map<string, { name: string; photo?: string | null | undefined }>();
  for (const item of entries) {
    const row = record(item);
    const id = row.account_id;
    if (
      !isId(id) ||
      row.removed ||
      (workspaceId && row.workspace_id && row.workspace_id !== workspaceId)
    )
      continue;
    const profile = members?.find((m) => m.account_id === id);
    const name = row.display_name ?? row.local_label ?? profile?.display_name;
    if (isName(name))
      shown.set(id, { name, photo: profile?.display_name === name ? profile.avatar_base64 : null });
  }
  return (
    <article
      aria-label="LinkedIn activity"
      className="my-1 flex flex-col gap-2 rounded-lg border bg-card px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium">{labels[tool] ?? "LinkedIn publishing"}</span>
        <Link
          to="/marketing-settings"
          search={{ connect: "linkedin" }}
          className="text-xs underline underline-offset-2"
        >
          Open LinkedIn publishing
        </Link>
      </div>
      {stopped || failed ? (
        <span className="text-xs text-muted-foreground">
          {stopped
            ? "Stopped"
            : data.code === "approval_decline"
              ? "Declined"
              : "Could not finish. Check the account in Connections."}
        </span>
      ) : (
        <>
          {[...shown.entries()].slice(0, 3).map(([id, { name, photo }]) => (
            <div key={id} className="flex min-w-0 items-center gap-2">
              <MemberAvatar size="compact" name={name} photo={photo} />
              <bdi className="truncate">{name}</bdi>
            </div>
          ))}
          {shown.size > 3 && (
            <span className="text-xs text-muted-foreground">+{shown.size - 3} more</span>
          )}
          {data.state === "awaiting_approval" && <span>Waiting for your review</span>}
          {data.state === "pending" && <span>Finish setup in Connections</span>}
          {data.removed === true && <span>Account removed</span>}
        </>
      )}
    </article>
  );
}
