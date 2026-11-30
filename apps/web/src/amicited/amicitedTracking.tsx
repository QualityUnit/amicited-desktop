import { useRef } from "react";
import { readDomain } from "../marketingDomainStore";
import { domainByProject } from "@amicited/cloud-client/domainModel";
import { usePersistedThreadRun } from "./threadTracking";
import { FirstCheckReport } from "./FirstCheckReport";
import { answerStatus, engineLabel } from "./trackingPresentation";
import { threadEnvironment } from "../state/threads";
import { useOrchestrationCommand } from "../state/use-orchestration-command";
import { useThreadShell } from "../state/entities";
import { useDomains } from "../marketingDomains";
import { newThreadId } from "../lib/utils";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns these marketing styles. */
import { useAtomRefresh, useAtomValue } from "@effect/atom-react";
import * as Atom from "effect/reactivity/Atom";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Option from "effect/Option";
import {
  createEnvironmentRpcSubscriptionAtomFamily,
  createEnvironmentRpcCommand,
} from "@t3tools/client-runtime/state/runtime";
import {
  type TrackingSnapshot,
  type TrackingConfig,
  type TrackingSync,
  type TrackingAnswer,
} from "@amicited/cloud-client/tracking";
import { useRelativeTimeState } from "../hooks/useRelativeTimeState";
import type { Domain } from "@amicited/cloud-client/domains";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { usePrimaryEnvironmentId } from "../state/environments";
import { useNewThreadHandler } from "../hooks/useHandleNewThread";
import { MarketingLink } from "@amicited/ui-marketing";
import {
  Dialog,
  DialogPopup,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogPanel,
} from "../components/ui/dialog";
const emptySnapshot: TrackingSnapshot = {
  country: "ZZ",
  configs: [],
  runs: [],
  usage: { consumed: 0, used: 0, limit: 20, domains: [] },
};
const empty = Atom.make(AsyncResult.success(emptySnapshot));
const denied = Atom.make(false);
const subscription = createEnvironmentRpcSubscriptionAtomFamily(connectionAtomRuntime, {
  tag: "amicited.tracking.subscribe",
  label: "tracking",
  idleTtlMs: 0,
});
const detailCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.detail",
  label: "tracking:detail",
});
const saveCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.save",
  label: "tracking:save",
});
const runCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.run",
  label: "tracking:run",
});
const suggestCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tracking.suggest",
  label: "tracking:suggest",
});
/** @public Slice 4 uses the same commands for onboarding and first-check progress. */
export function useTracking(destination?: EnvironmentId) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ?? primary;
  const atom = environmentId ? subscription({ environmentId, input: undefined }) : empty;
  const result = useAtomValue(atom);
  const retry = useAtomRefresh(atom);
  const snapshot = Option.getOrElse(AsyncResult.value(result), () => emptySnapshot);
  const save = useAtomCommand(saveCommand),
    run = useAtomCommand(runCommand),
    suggest = useAtomCommand(suggestCommand),
    detail = useAtomCommand(detailCommand);
  const canSave = useAtomValue(environmentId ? saveCommand.permissionAtom(environmentId) : denied);
  const canRun = useAtomValue(environmentId ? runCommand.permissionAtom(environmentId) : denied);
  return {
    snapshot,
    loaded: Option.isSome(AsyncResult.value(result)),
    failed: AsyncResult.isFailure(result),
    retry,
    environmentId,
    canSave,
    canRun,
    save,
    run,
    suggest,
    detail,
  };
}
/** One collected answer: its excerpt or failure reason, and the links it cited. */
export function AnswerDialog({
  answer,
  onClose,
}: {
  answer: TrackingAnswer | null;
  onClose(): void;
}) {
  const popup = useRef<HTMLDivElement>(null);
  return (
    <Dialog open={answer !== null} onOpenChange={(open) => !open && onClose()}>
      {/* Focusing the first source link would scroll a long answer to its end. */}
      <DialogPopup ref={popup} initialFocus={popup}>
        <DialogHeader>
          <DialogTitle>{answer ? engineLabel(answer.engine) : "Answer"}</DialogTitle>
          <DialogDescription>{answer?.prompt}</DialogDescription>
        </DialogHeader>
        <DialogPanel>
          <p className="text-sm text-muted-foreground">
            {answerStatus(answer ?? undefined)}
            {answer?.capturedAt && ` · ${new Date(answer.capturedAt).toLocaleString()}`}
          </p>
          <p className="whitespace-pre-wrap">
            {answer?.text || answer?.excerpt || answer?.reason || "No answer was collected."}
          </p>
          {[...new Set(answer?.sources?.map((source) => source.url) ?? answer?.citations)]
            .filter((url) => /^https?:\/\//i.test(url))
            .map((url) => (
              <p key={url}>
                <a href={url} target="_blank" rel="noreferrer">
                  {url}
                </a>
              </p>
            ))}
          {answer?.status === "needs_sign_in" && (
            <MarketingLink href="/marketing-settings">Sign in again in Connections</MarketingLink>
          )}
        </DialogPanel>
      </DialogPopup>
    </Dialog>
  );
}
/** Whether this domain's answers reached its AmICited workspace, and when they last did. */
export function SyncStatus({
  sync,
  upgradeUrl,
  onOpenDashboard,
}: {
  sync: TrackingSync | undefined;
  upgradeUrl: string;
  /** Opens the synced answers in the AmICited dashboard; missing until the website is in one. */
  onOpenDashboard?: (() => void) | undefined;
}) {
  const synced = useRelativeTimeState(sync?.lastSyncedAt ?? null);
  if (!sync) return null;
  const overLimit = sync.overLimit ?? 0;
  const otherSkipped = overLimit ? 0 : sync.skipped;
  const ago =
    synced.status === "relative"
      ? synced.suffix
        ? `${synced.value} ${synced.suffix}`
        : synced.value
      : null;
  return (
    <>
      <p className="am-muted">
        {sync.state === "synced" && sync.lastSyncedAt ? (
          <>Synced to AmICited{ago ? ` · ${ago}` : ""}</>
        ) : (
          <>
            {sync.message}
            {ago ? ` · last synced ${ago}` : ""}
          </>
        )}
        {otherSkipped ? ` · ${otherSkipped} answers not accepted by AmICited` : ""}
        {onOpenDashboard && sync.lastSyncedAt && (
          <>
            {" · "}
            <button
              type="button"
              className="underline underline-offset-4"
              onClick={onOpenDashboard}
            >
              View in AmICited
            </button>
          </>
        )}
      </p>
      {overLimit > 0 && (
        <p>
          {overLimit === 1 ? "1 prompt isn't" : `${overLimit} prompts aren't`} in your AmICited
          dashboard: your plan's prompt limit is reached. They still run here.{" "}
          <a href={upgradeUrl} target="_blank" rel="noreferrer">
            Upgrade plan
          </a>
        </p>
      )}
    </>
  );
}
function TrackingChatCard({
  domain,
  destination,
  threadId,
  run,
}: {
  domain: Domain;
  destination: EnvironmentId;
  threadId: string;
  run: import("@amicited/cloud-client/tracking").TrackingRun;
}) {
  const state = useTracking(destination);
  const newThread = useNewThreadHandler();

  return (
    <FirstCheckReport
      domain={domain}
      run={run}
      canRun={state.canRun}
      engineIds={
        state.snapshot.configs.find((c) => c.projectId === domain.projectId)?.engines ?? []
      }
      onRetry={() => {
        void state.run({
          environmentId: destination,
          input: { projectId: domain.projectId, threadId },
        });
      }}
      onStop={() => {
        void state.run({
          environmentId: destination,
          input: { projectId: domain.projectId, stop: true },
        });
      }}
      onFix={(prompt) => {
        void newThread(scopeProjectRef(destination, ProjectId.make(domain.projectId)), {
          prompt,
          sendImmediately: true,
        });
      }}
    />
  );
}

export function TrackingThreadCard({
  threadRef,
  run,
}: {
  threadRef: import("@t3tools/contracts").ScopedThreadRef | null;
  run: import("@amicited/cloud-client/tracking").TrackingRun | null;
}) {
  const thread = useThreadShell(threadRef);
  const domains = useDomains(threadRef?.environmentId);
  const domain = domainByProject(domains.rows, thread?.projectId);
  return threadRef && domain && run ? (
    <TrackingChatCard
      domain={domain}
      destination={threadRef.environmentId}
      threadId={threadRef.threadId}
      run={run}
    />
  ) : null;
}

export function useFirstCheckChat() {
  const environmentId = usePrimaryEnvironmentId();
  const create = useOrchestrationCommand(threadEnvironment.create);
  const run = useAtomCommand(runCommand);
  return async (
    projectId: string,
    modelSelection: import("@t3tools/contracts").ModelSelection,
    config?: TrackingConfig,
  ) => {
    if (!environmentId) return null;
    const threadId = newThreadId();
    const result = await create({
      environmentId,
      input: {
        threadId,
        projectId: ProjectId.make(readDomain(environmentId, projectId)?.chatProjectId ?? projectId),
        title: "First AI visibility check",
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
        branch: null,
        worktreePath: null,
        createdAt: new Date().toISOString(),
      },
    });
    if (result._tag !== "Success") return null;
    if (config) {
      const started = await run({ environmentId, input: { projectId, threadId } });
      if (started._tag !== "Success") return null;
    }
    return threadId;
  };
}

export function BudgetBar({ used }: { used: number }) {
  return (
    <span
      className="am-budget"
      role="progressbar"
      aria-label="Free prompts"
      aria-valuemin={0}
      aria-valuemax={20}
      aria-valuenow={used}
    >
      <span style={{ width: `${Math.min(100, used * 5)}%` }} />
    </span>
  );
}

export function countryName(country: string) {
  return country === "ZZ"
    ? "Location unavailable"
    : (new Intl.DisplayNames([navigator.language], { type: "region" }).of(country) ??
        "Location unavailable");
}

export function useThreadTrackingRun(
  threadRef: import("@t3tools/contracts").ScopedThreadRef | null,
) {
  const tracking = useTracking(threadRef?.environmentId);
  const milestones = tracking.snapshot.runs
    .map((run) => `${run.id}:${run.status}:${run.answered ?? run.answers.length}`)
    .join(";");
  return usePersistedThreadRun(threadRef, milestones);
}
