import { randomUUID } from "~/lib/utils";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import type { LinkedInJob } from "@amicited/cloud-client/linkedin";
import type { EnvironmentId } from "@t3tools/contracts";
import { ArrowLeft, CalendarClock, Plus, RefreshCw } from "lucide-react";
import { useRef, useState } from "react";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import { CloudDashboard } from "../CloudDashboard";
import { Compose } from "./Compose";
import { Images } from "./Content";
import { MemberAccount } from "./MemberAccount";
import { Review } from "./Review";
import { accountLabel, usePublishing, type Board } from "./usePublishing";

function directoryUrl(workspaceId: string) {
  const url = new URL(cloudPageUrl("linkedin-accounts", { workspaceId }));
  const local = import.meta.env.DEV && import.meta.env.VITE_AMICITED_CLOUD_ORIGIN;
  if (
    typeof local === "string" &&
    /^http:\/\/(?:127\.0\.0\.1|localhost):[0-9]{1,5}$/.test(local) &&
    URL.canParse(local)
  )
    return new URL(url.pathname + url.search, local).href;
  return url.href;
}

export function Schedule({ board }: { board: Board }) {
  const { snapshot, run, busy } = board;
  const { accounts, capacity, jobs, needs_review } = snapshot;
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const visible = accounts.filter(
    (row) => !search || row.requested || accountLabel(row).toLowerCase().includes(search),
  );
  const plan = capacity && capacity.plan.charAt(0).toUpperCase() + capacity.plan.slice(1);
  const [composer, select] = useState<{ account: string; job?: LinkedInJob }>();
  const [selected, expand] = useState<{ id: string | null; request: string | null }>();
  const reserved = useRef<string | null>(null);
  const draft = accounts.find((a) => a.account_id === composer?.account);
  const active =
    selected && selected.request === needs_review
      ? selected.id
      : (needs_review ??
        jobs.find((j) => j.state === "awaiting_member" || j.state === "unverified")?.job_id);
  const add = async () => {
    if (reserved.current === null) reserved.current = randomUUID();
    if (await run({ action: "reserve", request_id: reserved.current })) {
      reserved.current = null;
      setQuery("");
    }
  };
  return (
    <>
      <section
        className="flex flex-col rounded-xl border bg-card px-4"
        aria-label="Member accounts"
      >
        <div className="flex flex-wrap items-center justify-between gap-3 py-4">
          <div>
            <div className="font-semibold">Member accounts</div>
            <div className="text-sm text-muted-foreground">
              {capacity
                ? capacity.used === null
                  ? `${accounts.length} in this workspace · ${plan} plan limit ${capacity.limit}`
                  : `${capacity.used} of ${capacity.limit} used · ${plan}`
                : "Offline · last known accounts"}
            </div>
          </div>
          <Button size="sm" disabled={busy || !capacity?.can_add} onClick={() => void add()}>
            <Plus />
            Add account
          </Button>
        </div>
        {capacity && !capacity.can_add && (
          <p className="pb-3 text-sm text-muted-foreground">
            Manage your plan and reservations in Cloud to add another account.
          </p>
        )}
        {window.desktopBridge?.linkedInProfile && snapshot.retired_profiles.length > 0 && (
          <p role="status" className="pb-3 text-sm text-muted-foreground">
            Clearing removed members’ local browser data. Desktop retries any incomplete cleanup
            when you’re signed in.
          </p>
        )}
        {(accounts.length > 4 || query) && (
          <div className="pb-3">
            <Input
              type="search"
              aria-label="Find a member"
              placeholder="Search by LinkedIn name"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
        <div className="divide-y border-t">
          {!accounts.length && (
            <div className="py-5 text-muted-foreground">
              Add an account here or reserve one in Cloud. Each member signs in on this computer.
            </div>
          )}
          {accounts.length > 0 && !visible.length && (
            <p className="py-5 text-muted-foreground">No matching members.</p>
          )}
          {visible.map((row) => (
            <MemberAccount
              key={`${row.account_id}:${row.revision}`}
              row={row}
              board={board}
              compose={() => select({ account: row.account_id })}
            />
          ))}
        </div>
      </section>
      {composer && draft && (
        <Compose
          key={composer.job?.job_id ?? draft.account_id}
          board={board}
          account={draft}
          job={composer.job}
          done={() => {
            select(undefined);
            expand(undefined);
          }}
        />
      )}
      <section className="flex flex-col gap-2.5" aria-label="Schedule and history">
        <div className="flex items-center gap-2 font-semibold">
          <CalendarClock className="size-4" />
          Schedule and history
        </div>
        {!jobs.length && (
          <div className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
            Prepare a post or ask the agent to schedule one. You’ll review it here before delivery.
          </div>
        )}
        {jobs.map((job) => (
          <Review
            key={job.job_id}
            job={job}
            board={board}
            edit={() => select({ account: job.account_id, job })}
            showHandoff={() => expand({ id: job.job_id, request: null })}
            expanded={job.job_id === active}
            toggle={() =>
              expand({ id: job.job_id === active ? null : job.job_id, request: needs_review })
            }
          />
        ))}
      </section>
      <Images key={snapshot.requesting_thread ?? ""} board={board} />
    </>
  );
}

export function PublishingPage({
  environmentId,
  workspaceId,
  onBack,
}: {
  environmentId: EnvironmentId;
  workspaceId: string;
  onBack: () => void;
}) {
  const controls = usePublishing(environmentId, workspaceId);
  const { snapshot, busy, error, allowed } = controls;
  return (
    <div className="flex min-w-0 flex-col gap-5 text-sm">
      <div className="flex items-center justify-between">
        <Button variant="ghost" size="sm" onClick={onBack}>
          <ArrowLeft />
          Connections
        </Button>
        <Button
          variant="ghost"
          size="sm"
          disabled={busy || !allowed}
          onClick={() => {
            controls.setError(undefined);
            void controls.run({ action: "refresh" });
          }}
        >
          <RefreshCw />
          Refresh
        </Button>
      </div>
      <header className="grid gap-1">
        <h1 className="text-2xl font-semibold tracking-tight">LinkedIn publishing</h1>
        <p className="text-muted-foreground">
          Credentials, content and schedules stay on this computer. Cloud manages account slots and
          decides when a task can start.
        </p>
      </header>
      <CloudDashboard
        url={directoryUrl(workspaceId)}
        title="LinkedIn accounts in Cloud"
        action="Manage in Cloud"
        description="Assign members, pause accounts or check your workspace limits."
      />
      {error && (
        <div
          role="alert"
          className="flex items-center justify-between gap-3 rounded-lg border border-destructive/30 bg-destructive/5 p-3"
        >
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => controls.setError(undefined)}>
            Dismiss
          </Button>
        </div>
      )}
      {!allowed ? (
        <p role="status">You need permission to manage this environment’s account settings.</p>
      ) : snapshot ? (
        <Schedule board={{ ...controls, snapshot }} />
      ) : !error ? (
        <p role="status">Checking LinkedIn accounts…</p>
      ) : null}
    </div>
  );
}
