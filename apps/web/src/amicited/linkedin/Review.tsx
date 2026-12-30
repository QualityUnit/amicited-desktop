import { randomUUID } from "~/lib/utils";
import {
  type LinkedInAction,
  type LinkedInJob,
  type LinkedInState,
} from "@amicited/cloud-client/linkedin";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Button } from "~/components/ui/button";
import { Checkbox } from "~/components/ui/checkbox";
import { useDeadlinePassed } from "~/hooks/useDeadline";
import { Content } from "./Content";
import { MemberAvatar } from "./MemberAvatar";
import { accountLabel, type Board, message } from "./usePublishing";

const statusNames: Record<LinkedInState, string> = {
  awaiting_approval: "Needs review",
  awaiting_member: "Finish in LinkedIn",
  member_scheduled: "Scheduled by member",
  queued: "Approved for delivery",
  sending: "Sending",
  drafted: "Draft saved",
  published: "Published",
  cancelled: "Cancelled",
  missed: "Missed",
  blocked: "Blocked",
  failed: "Failed",
  unverified: "Check outcome",
};
type Outcome = Extract<LinkedInAction, { action: "report" }>["outcome"];
const dateLabel = (job: LinkedInJob) =>
  new Date(job.run_at).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: job.timezone,
  }) + ` · ${job.timezone}`;
const reportNames: Record<Outcome, string> = {
  member_scheduled: "I scheduled it",
  drafted: "I saved the draft",
  published: "I verified publication",
  absent: "I checked and found no post, draft or schedule",
  restricted: "LinkedIn restricted this account",
  cancelled: "I cancelled it on LinkedIn",
};

export function Review({
  board,
  job,
  edit,
  expanded,
  toggle,
  showHandoff,
}: {
  board: Board;
  job: LinkedInJob;
  edit: () => void;
  expanded: boolean;
  toggle: () => void;
  showHandoff: () => void;
}) {
  const [verifiedRevision, verify] = useState<number>();
  const verified = verifiedRevision === job.revision;
  const [confirm, ask] = useState<"absent" | "delete" | null>(null);
  const [openedFor, opened] = useState<number>();
  const row = board.snapshot.accounts.find((a) => a.account_id === job.account_id);
  const author = row ? accountLabel(row) : "Removed member";
  const target = { job_id: job.job_id, expected_revision: job.revision };
  const { post, state } = job;
  const title = post.kind === "article" ? post.title : post.text;
  const draft = post.kind === "article" && post.mode === "draft";
  const kind = draft
    ? "Private article draft"
    : post.kind === "article"
      ? "Native article"
      : post.kind === "link"
        ? "Link post"
        : "Text post";
  const editable = state === "awaiting_approval" || state === "queued" || state === "blocked";
  const retry = state === "failed" || state === "missed";
  const removable = retry || state === "cancelled" || state === "published" || state === "drafted";
  const reportable =
    state === "awaiting_member" || state === "unverified" || state === "member_scheduled";
  const assisted = job.delivery === "assisted";
  const { busy, run } = board;
  const ready = row?.status === "ready" && row.revision === job.account_revision;
  const handoff = state === "awaiting_member" && ready && openedFor === job.revision;
  const cooled = useDeadlinePassed(job.retry_at ? Date.parse(job.retry_at) : null);
  const cooling = !!job.retry_at && !cooled;
  const needsLaterTime =
    state === "awaiting_approval" &&
    !!job.retry_at &&
    Date.parse(job.retry_at) >= Date.parse(job.run_at);
  const elapsed = useDeadlinePassed(assisted && reportable ? Date.parse(job.run_at) : null);
  const approve = async () => {
    if (!row || !ready || !verified) return;
    const updated = await run({
      action: state === "awaiting_member" ? "handoff" : "approve",
      ...target,
    });
    const result = updated?.jobs.find((j) => j.job_id === job.job_id);
    const member = updated?.accounts.find((a) => a.account_id === job.account_id);
    if (
      result?.state === "awaiting_member" &&
      member?.status === "ready" &&
      member.profile_id === row.profile_id &&
      (await board.open(member))
    ) {
      opened(result.revision);
      showHandoff();
    }
    verify(undefined);
  };
  const report = (outcome: Outcome) => (
    <Button
      size="sm"
      key={outcome}
      variant={outcome === "drafted" || outcome === "member_scheduled" ? "default" : "outline"}
      disabled={busy}
      onClick={() =>
        outcome === "absent" ? ask("absent") : void run({ action: "report", outcome, ...target })
      }
    >
      {reportNames[outcome]}
    </Button>
  );
  const when = dateLabel(job);
  return (
    <section className="min-w-0 overflow-hidden rounded-xl border bg-card">
      <button
        type="button"
        className="flex w-full cursor-pointer flex-wrap items-center gap-3 p-4 text-left hover:bg-accent/40"
        onClick={toggle}
        aria-expanded={expanded}
      >
        {expanded ? <ChevronDown className="size-4" /> : <ChevronRight className="size-4" />}
        <MemberAvatar
          name={row?.display_name ?? row?.local_label ?? null}
          photo={row?.avatar_base64}
        />
        <span className="min-w-0 flex-1 basis-52">
          <span className="block truncate font-medium">{title}</span>
          <span className="block text-xs text-muted-foreground wrap-anywhere">
            {author} · {kind} · {when}
          </span>
        </span>
        <span className="rounded-full bg-muted px-2.5 py-1 text-xs">{statusNames[state]}</span>
      </button>
      {expanded && (
        <div className="flex flex-col gap-3 border-t p-4">
          <div className="text-sm text-muted-foreground">
            Revision {job.revision} · Attempt {job.attempt}
            {job.evidence === "member"
              ? " · Reported by member"
              : job.evidence === "provider"
                ? " · Confirmed by LinkedIn API"
                : ""}
          </div>
          {job.reason && (
            <p role="status">
              {message(job.reason)}{" "}
              {job.retry_at && `Earliest retry ${new Date(job.retry_at).toLocaleString()}.`}
            </p>
          )}
          <Content key={job.revision} board={board} post={post} transfer={handoff} />
          {needsLaterTime && (
            <p>
              The cooldown ends at or after the scheduled time. Choose a later time and review
              again.
            </p>
          )}
          {((state === "awaiting_approval" && !needsLaterTime) ||
            (state === "awaiting_member" && !handoff)) &&
            ready && (
              <>
                <p>
                  {draft
                    ? "Save this article in LinkedIn Drafts. Leave it unpublished and unscheduled."
                    : assisted
                      ? "Cloud checks activity limits before opening the member window. Finish the job in LinkedIn."
                      : "Desktop will send this public post at the approved time if Cloud issues a task. Keep Desktop running in this workspace."}
                </p>
                <label className="flex items-start gap-2">
                  <Checkbox
                    checked={verified}
                    onCheckedChange={(v) => verify(v ? job.revision : undefined)}
                    disabled={busy || cooling}
                  />
                  <span>
                    I checked the author, content and {draft ? "draft deadline" : "time"} for{" "}
                    <strong>{author}</strong> · {when}.
                  </span>
                </label>
                {cooling && (
                  <p className="text-sm text-muted-foreground">
                    Review again when the cooldown ends.
                  </p>
                )}
                <div>
                  <Button disabled={busy || !verified || cooling} onClick={() => void approve()}>
                    {state === "awaiting_member"
                      ? "Continue in LinkedIn"
                      : assisted
                        ? "Approve and open LinkedIn"
                        : "Approve public post"}
                  </Button>
                </div>
              </>
            )}
          {state === "awaiting_approval" && !ready && (
            <p>Reconnect this member or edit the job to request a new review.</p>
          )}
          {handoff && (
            <div className="flex flex-col gap-1 rounded-lg bg-muted/50 p-3">
              <strong>Finish as {author} on LinkedIn</strong>
              <ol className="list-decimal space-y-1 pl-5">
                <li>Check the profile name in LinkedIn before pasting anything.</li>
                <li>
                  {post.kind === "article"
                    ? "Choose Write article. Paste the title and body, then check links, images and formatting."
                    : "Choose Start a post and paste the post."}
                </li>
                <li>
                  {draft
                    ? "Save the draft and verify it appears in Drafts."
                    : `Use the clock to schedule for ${when}. Verify the time in LinkedIn’s time zone.`}
                </li>
              </ol>
            </div>
          )}
          {reportable && (
            <>
              <p>
                {state === "member_scheduled"
                  ? "Manage or cancel this schedule on LinkedIn. Changes here only update the local record."
                  : "What did you verify on LinkedIn? Recording an outcome here never publishes a post."}
              </p>
              <div className="flex flex-wrap gap-2">
                {state === "member_scheduled" ? (
                  <>
                    {report("published")}
                    {report("cancelled")}
                  </>
                ) : (
                  <>
                    {draft ? (
                      report("drafted")
                    ) : (
                      <>
                        {assisted && !elapsed && report("member_scheduled")}
                        {report("published")}
                      </>
                    )}
                    {report("restricted")}
                    {report("absent")}
                  </>
                )}
              </div>
            </>
          )}
          <div className="flex flex-wrap gap-2">
            {(editable || retry) && row?.status === "ready" && (
              <Button variant="outline" size="sm" disabled={busy} onClick={edit}>
                {retry || needsLaterTime ? "Choose a new time" : "Edit and review again"}
              </Button>
            )}
            {editable && (
              <Button
                variant="ghost-destructive"
                size="sm"
                disabled={busy}
                onClick={() => void run({ action: "cancel", request_id: randomUUID(), ...target })}
              >
                Cancel job
              </Button>
            )}
            {removable && (
              <Button
                variant="ghost-destructive"
                size="sm"
                disabled={busy}
                onClick={() => ask("delete")}
              >
                Delete local record
              </Button>
            )}
            {board.snapshot.needs_review === job.job_id && (
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() => void run({ action: "dismiss" })}
              >
                Dismiss review request
              </Button>
            )}
          </div>
          {confirm && (
            <div className="flex flex-col gap-2 rounded-lg border p-3">
              <p>
                {confirm === "delete"
                  ? "Permanently remove this local job and content? This cannot change LinkedIn."
                  : "Only mark this job failed after checking LinkedIn. A later retry could otherwise create a duplicate."}
              </p>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  disabled={busy}
                  onClick={() => {
                    void run(
                      confirm === "delete"
                        ? { action: "delete", ...target }
                        : { action: "report", outcome: "absent", ...target },
                    );
                    ask(null);
                  }}
                >
                  {confirm === "delete" ? "Delete permanently" : "Confirm no delivery"}
                </Button>
                <Button size="sm" variant="outline" onClick={() => ask(null)}>
                  Go back
                </Button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  );
}
