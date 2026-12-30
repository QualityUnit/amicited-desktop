import { isCloudEngine } from "@amicited/cloud-client/localResults";
import { DomainName } from "~/amicited/DomainLogo";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns the report layout. */
import type { Domain } from "@amicited/cloud-client/domains";
import { CloudDashboard } from "./CloudDashboard";
import type { TrackingConfig, TrackingSync, TrackingRun } from "@amicited/cloud-client/tracking";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { MarketingLink } from "@amicited/ui-marketing";
import { Button } from "../components/ui/button";
import { engineLabel } from "./trackingPresentation";
export function FirstCheckReport({
  domain,
  run,
  canRun,
  onStop,
  onFix,
  onRetry,
  engineIds,
  config,
  sync,
}: {
  domain: Domain;
  run: TrackingRun | undefined;
  canRun: boolean;
  onStop(): void;
  onFix(prompt: string): void;
  onRetry?(): void;
  config?: TrackingConfig | undefined;
  sync?: TrackingSync | undefined;
  engineIds?: readonly string[];
}) {
  if (!run) return null;
  const engines = engineIds?.length ? engineIds : [...new Set(run.answers.map((a) => a.engine))];
  const totalPerEngine = Math.round(run.total / (engines.length || 1));
  const answers = run.answers.filter((a) => a.status === "answered");
  const missed = answers.find(
    (a) =>
      !a.mentioned &&
      isCloudEngine(a.engine) &&
      config?.prompts.some((p) => p.id === a.promptId && p.text === a.prompt && p.cloudId),
  );
  const promptId = config?.prompts.find((p) => p.id === missed?.promptId)?.cloudId;
  const available =
    sync?.visibleAnswerAt && answers.some((a) => a.capturedAt === sync.visibleAnswerAt);
  const named = answers.filter((a) => a.mentioned).length;
  const visibility = run.visibility ?? (answers.length ? (named / answers.length) * 100 : null);
  const competitors = [...new Set(answers.flatMap((a) => a.competitorsMentioned))];
  const cited = answers.filter((a) => a.cited).length;
  return (
    <section className="am-first-check" aria-label="First AI visibility check" aria-live="polite">
      <p>
        Tasks {run.answers.length}/{run.total} ·{" "}
        {run.status === "complete"
          ? run.outcome === "failed"
            ? "Could not complete this check"
            : run.outcome === "partial"
              ? "Check finished with partial results"
              : "First check finished"
          : run.status === "running"
            ? "Checking your prompts"
            : "Check interrupted · partial results saved"}
      </p>
      {run.status === "running" && (
        <p>
          This computer is asking AI apps one question at a time. Keep AmICited Desktop running. You
          can use other chats while it runs.{" "}
          {domain.domainId
            ? "Desktop uploads results to your AmICited workspace."
            : "Dashboard sync starts once this website is linked in AmICited."}
        </p>
      )}
      {run.status === "running" && (
        <Button variant="ghost" disabled={!canRun} onClick={onStop}>
          Stop check
        </Button>
      )}
      {domain.domainId && (
        <CloudDashboard
          url={cloudPageUrl("dashboard", domain)}
          title={
            available ? (
              "Your first answer is in AmICited"
            ) : (
              <>
                See the results for <DomainName hostname={domain.hostname} />
              </>
            )
          }
          description={
            sync && sync.state !== "synced"
              ? sync.message
              : "Compare competitors and see cited sources in your browser. Reports can take a few minutes to update after upload."
          }
          action="View in AmICited dashboard"
          status={
            promptId && missed ? (
              <MarketingLink
                href={cloudPageUrl("prompts", { ...domain, promptId })}
                target="_blank"
                rel="noreferrer"
                className="underline underline-offset-4"
              >
                See who was named for “{missed.prompt}”
              </MarketingLink>
            ) : undefined
          }
        />
      )}
      <div className="am-check-summary">
        {run.status === "complete" && (
          <div>
            <strong>{visibility == null ? "Unavailable" : `${Math.round(visibility)}%`}</strong>
            <small>AI visibility</small>
          </div>
        )}
        {run.status === "complete" && (
          <div>
            <strong>
              {answers.some((a) => a.position !== null)
                ? `#${(answers.reduce((n, a) => n + (a.position ?? 0), 0) / answers.filter((a) => a.position !== null).length).toFixed(1)}`
                : "–"}
            </strong>
            <small>Average position</small>
          </div>
        )}
        <div className="am-check-engines">
          {engines.map((engine) => {
            const rows = run.answers.filter((a) => a.engine === engine);
            const checked = rows.filter((a) => a.status === "answered").length;
            const count =
              run.status === "complete" ? rows.filter((a) => a.mentioned).length : checked;
            return (
              <div key={engine}>
                <span>{engineLabel(engine)}</span>
                <span className="am-budget">
                  <span
                    style={{ width: `${totalPerEngine ? (count / totalPerEngine) * 100 : 0}%` }}
                  />
                </span>
                <small>
                  {count} of {totalPerEngine} {run.status === "running" ? "asked" : "named"}
                </small>
              </div>
            );
          })}
        </div>
      </div>
      {run.status === "complete" && (
        <>
          <p>
            AI named {domain.brand} in {named} of {answers.length} answers (
            {visibility == null ? "unavailable" : `${Math.round(visibility)}%`} visibility).
          </p>
          {competitors.length > 0 && (
            <p>
              Other names in the answers include{" "}
              {new Intl.ListFormat("en").format(competitors.slice(0, 4))}.
            </p>
          )}
          <p>
            <DomainName hostname={domain.hostname} /> cited in {cited} of {answers.length} answers.
          </p>
          {domain.domainId && answers.length > 0 && (
            <p>
              Possible next steps to discuss on <DomainName hostname={domain.hostname} />. Ask your
              assistant to review the evidence before drafting anything that goes live.
            </p>
          )}
          {domain.domainId &&
            answers.length > 0 &&
            [
              `Draft a comparison page for ${domain.brand} and ${competitors.slice(0, 2).join(" and ") || "the alternatives buyers ask about"}`,
              "Add clear product and pricing facts to the homepage",
              `Outline a guide answering: ${answers.find((a) => !a.mentioned)?.prompt ?? answers[0]?.prompt ?? "buyers' common questions"}`,
            ].map((fix) => (
              <div className="am-check-fix" key={fix}>
                <span>{fix}</span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    onFix(
                      `${fix}. Show a draft for approval before publishing. Read the answers to ${domain.hostname}'s prompts in AmICited with amicited_cloud_discover and amicited_cloud_call, and use them as evidence.`,
                    )
                  }
                >
                  Draft it
                </Button>
              </div>
            ))}
        </>
      )}
      {onRetry &&
        run.status !== "running" &&
        (run.status !== "complete" || run.outcome === "failed") && (
          <Button variant="outline" disabled={!canRun} onClick={onRetry}>
            Resume check
          </Button>
        )}
      <MarketingLink href={`/prompts?site=${encodeURIComponent(domain.projectId)}`}>
        Local prompts
      </MarketingLink>
      {run.answers.some((a) => a.status === "needs_sign_in" || a.status === "blocked") && (
        <MarketingLink
          href={`/visibility?site=${encodeURIComponent(domain.projectId)}&tab=dashboard`}
        >
          Review AI apps
        </MarketingLink>
      )}
    </section>
  );
}
