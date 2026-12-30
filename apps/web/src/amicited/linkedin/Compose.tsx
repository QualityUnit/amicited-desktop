import { randomUUID } from "~/lib/utils";
import {
  LinkedInPost,
  postText,
  type LinkedInJob,
  type LinkedInLocalAccount,
} from "@amicited/cloud-client/linkedin";
import * as Schema from "effect/Schema";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Textarea } from "~/components/ui/textarea";
import { MemberAvatar } from "./MemberAvatar";
import { accountLabel, type Board } from "./usePublishing";

const isPost = Schema.is(LinkedInPost);
const revealComposer = (element: HTMLElement | null) =>
  element?.scrollIntoView({ block: "nearest" });
const pad = (n: number) => String(n).padStart(2, "0");
function localTime(date: Date) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}
function proposalTime(value: string) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime()) || date.getTime() <= Date.now() || localTime(date) !== value)
    return;
  const offset = -date.getTimezoneOffset();
  const zone = `${offset < 0 ? "-" : "+"}${pad(Math.floor(Math.abs(offset) / 60))}:${pad(Math.abs(offset) % 60)}`;
  return {
    run_at: `${value}:00${zone}`,
    timezone: new Intl.DateTimeFormat().resolvedOptions().timeZone,
  };
}
type Kind = LinkedInPost["kind"];
const labels: Record<Kind, string> = {
  text: "Text post",
  link: "Post with a link",
  article: "Native article",
};

export function Compose({
  board,
  account,
  job,
  done,
}: {
  board: Board;
  account: LinkedInLocalAccount;
  job?: LinkedInJob | undefined;
  done: () => void;
}) {
  const previous = job?.post;
  const article = previous?.kind === "article" ? previous : undefined;
  const retry = job?.state === "missed" || job?.state === "failed";
  const [kind, pick] = useState<Kind>(previous?.kind ?? "text");
  const [title, changeTitle] = useState(article?.title ?? "");
  const [body, change] = useState(
    previous?.kind === "link" ? previous.text : previous ? postText(previous) : "",
  );
  const [url, setUrl] = useState(previous?.kind === "link" ? previous.url : "");
  const [mode, setMode] = useState(article?.mode ?? "publish");
  const [share, setShare] = useState(article?.share_text ?? "");
  const [cover, setCover] = useState(article?.cover_asset_id ?? "");
  const [rich, setRich] = useState(Boolean(article?.blocks));
  const [problem, warn] = useState<string>();
  const [time, choose] = useState(() => {
    const now = Date.now();
    const previousTime = job && !retry ? Date.parse(job.run_at) : 0;
    const proposed = previousTime > now ? previousTime : now + 3600000;
    const retryAt = job?.retry_at ? Date.parse(job.retry_at) : 0;
    return localTime(new Date(proposed > retryAt ? proposed : retryAt + 30 * 60000));
  });
  const request = useRef<{ input: string; id: string } | null>(null);
  const automatic = account.connection_kind === "member_api";
  const available =
    account.status === "ready" && (account.assisted || account.automatic.length > 0);
  const save = async () => {
    const schedule = proposalTime(time);
    if (!schedule) {
      warn("Choose a future time that exists in your time zone.");
      return;
    }
    if (job?.retry_at && Date.parse(schedule.run_at) <= Date.parse(job.retry_at)) {
      warn(`Choose a time after the cooldown ends at ${new Date(job.retry_at).toLocaleString()}.`);
      return;
    }
    const post: LinkedInPost =
      kind === "article"
        ? {
            kind,
            title,
            mode,
            ...(rich && article?.blocks ? { blocks: article.blocks } : { body }),
            ...(cover ? { cover_asset_id: cover } : {}),
            ...(share.trim() ? { share_text: share } : {}),
          }
        : kind === "link"
          ? { kind, text: body, url: url.trim() }
          : { kind, text: body };
    if (!isPost(post)) {
      warn(
        kind === "article"
          ? "Add a title and body. Check the character limits."
          : "Enter post text and check that any link uses HTTPS. The complete post can have up to 3,000 characters.",
      );
      return;
    }
    const proposal = {
      ...schedule,
      post,
      delivery: automatic ? ("automatic" as const) : ("assisted" as const),
    };
    const input = JSON.stringify(proposal);
    if (request.current?.input !== input) request.current = { input, id: randomUUID() };
    const request_id = request.current.id;
    warn(undefined);
    const saved = await board.run(
      !job
        ? { ...proposal, action: "schedule", account_id: account.account_id, request_id }
        : retry
          ? {
              ...schedule,
              action: "retry",
              job_id: job.job_id,
              expected_revision: job.revision,
              request_id,
            }
          : {
              ...proposal,
              action: "replace",
              job_id: job.job_id,
              expected_revision: job.revision,
              request_id,
            },
    );
    if (saved) done();
  };
  const assets = [
    { value: "", label: "No cover image" },
    ...board.snapshot.assets.map((a, index) => ({
      value: a.asset_id,
      label: `Image ${index + 1} · ${a.mime === "image/png" ? "PNG" : "JPEG"}`,
    })),
  ];
  const count = [...body].length + (kind === "link" ? [...url].length + 2 : 0);
  return (
    <section
      ref={revealComposer}
      className="flex flex-col gap-4 rounded-xl border bg-card p-5"
      aria-label="Prepare LinkedIn post"
    >
      <div className="flex items-center gap-3">
        <MemberAvatar
          name={account.display_name ?? account.local_label}
          photo={account.avatar_base64}
        />
        <div className="min-w-0">
          <div className="text-sm text-muted-foreground">
            {retry ? "Request a new time" : job ? "Edit draft" : "New post"}
          </div>
          <div className="text-lg font-semibold wrap-anywhere">{accountLabel(account)}</div>
        </div>
      </div>
      {!retry && (
        <>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Post type">
            {(["text", "link", "article"] as const)
              .filter((k) => !automatic || k !== "article")
              .map((k) => (
                <Button
                  size="sm"
                  key={k}
                  aria-pressed={kind === k}
                  variant={kind === k ? "default" : "outline"}
                  onClick={() => pick(k)}
                >
                  {labels[k]}
                </Button>
              ))}
          </div>
          {kind === "article" && (
            <label className="flex flex-col gap-1.5">
              Article title
              <Input value={title} maxLength={100} onChange={(e) => changeTitle(e.target.value)} />
            </label>
          )}
          <label className="flex flex-col gap-1.5">
            {kind === "article" ? "Article body" : "Post text"}
            <Textarea
              rows={kind === "article" ? 9 : 5}
              readOnly={kind === "article" && rich}
              value={body}
              onChange={(e) => change(e.target.value)}
            />
          </label>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground">
            <span>
              {count.toLocaleString()} / {kind === "article" ? "125,000" : "3,000"} characters
            </span>
            {kind === "article" && rich && (
              <Button variant="outline" size="sm" onClick={() => setRich(false)}>
                Convert to plain text and remove inline images
              </Button>
            )}
          </div>
          {kind === "link" && (
            <label className="flex flex-col gap-1.5">
              Article link
              <Input
                type="url"
                placeholder="https://"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
              />
            </label>
          )}
          {kind === "article" && (
            <>
              <div className="flex flex-wrap gap-2" role="group" aria-label="Article action">
                <Button
                  size="sm"
                  variant={mode === "publish" ? "default" : "outline"}
                  aria-pressed={mode === "publish"}
                  onClick={() => setMode("publish")}
                >
                  Schedule article
                </Button>
                <Button
                  size="sm"
                  variant={mode === "draft" ? "default" : "outline"}
                  aria-pressed={mode === "draft"}
                  onClick={() => setMode("draft")}
                >
                  Save as LinkedIn draft
                </Button>
              </div>
              <label className="flex flex-col gap-1.5">
                Introductory post (optional)
                <Textarea rows={3} value={share} onChange={(e) => setShare(e.target.value)} />
              </label>
              <div className="flex flex-col gap-1.5">
                <label htmlFor="linkedin-cover">Cover image</label>
                <Select items={assets} value={cover} onValueChange={(v) => setCover(v ?? "")}>
                  <SelectTrigger id="linkedin-cover">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectPopup>
                    {assets.map((a) => (
                      <SelectItem key={a.value} value={a.value}>
                        {a.label}
                      </SelectItem>
                    ))}
                  </SelectPopup>
                </Select>
                <span className="text-xs text-muted-foreground">
                  Add images in the local library below.
                </span>
              </div>
            </>
          )}
        </>
      )}
      {retry && <p>Request a new review for the same {labels[kind].toLowerCase()} and author.</p>}
      <label className="flex max-w-md flex-col gap-1.5">
        {kind === "article" && mode === "draft" ? "Prepare by" : "Scheduled time"} ·{" "}
        {new Intl.DateTimeFormat().resolvedOptions().timeZone}
        <Input type="datetime-local" value={time} onChange={(e) => choose(e.target.value)} />
      </label>
      <p className="text-muted-foreground">
        {automatic
          ? "After approval Desktop can send this public post at the selected time. Keep this computer awake and signed in."
          : kind === "article" && mode === "draft"
            ? "After review, the member creates and saves the draft in LinkedIn."
            : "After review, the member chooses this time in LinkedIn’s scheduler. Saving here only creates a local job."}
      </p>
      {!available && (
        <p role="status">This member is unavailable. Check the account before saving for review.</p>
      )}
      {problem && (
        <p role="alert" className="text-destructive">
          {problem}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <Button disabled={board.busy || !available} onClick={() => void save()}>
          Save for review
        </Button>
        <Button variant="outline" disabled={board.busy} onClick={done}>
          Discard changes
        </Button>
      </div>
    </section>
  );
}
