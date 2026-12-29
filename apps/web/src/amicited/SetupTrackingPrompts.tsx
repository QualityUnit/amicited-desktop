import { DomainName } from "~/amicited/DomainLogo";
import { ArrowRight, ChevronDown } from "lucide-react";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns the setup layout. */
import { useState, useEffect, useEffectEvent } from "react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import type { TrackingConfig } from "@amicited/cloud-client/tracking";
import type { Domain } from "@amicited/cloud-client/domains";
import type { EnvironmentId } from "@t3tools/contracts";
import { newMessageId } from "../lib/utils";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { uploadNote } from "./trackingPresentation";
import { SetupPromptReview } from "./SetupPromptReview";
import { BudgetBar, useTracking } from "./amicitedTracking";
import { AmicitedPlanLink, CountryMenu, useWorkspacePlan } from "./amicitedPlan";
type SetupTrackingProps = {
  domain: Domain;
  destination: EnvironmentId;
  engines: readonly import("@amicited/cloud-client/tracking").TrackingEngine[];
  initialPrompts: readonly string[];
  onComplete(config?: TrackingConfig): Promise<void>;
};
export function SetupTrackingPrompts(props: SetupTrackingProps) {
  const state = useTracking(props.destination);
  return state.loaded ? (
    <TrackingPromptsSetupForm {...props} state={state} />
  ) : (
    <p role="status">Loading prompts…</p>
  );
}
function TrackingPromptsSetupForm({
  domain,
  destination,
  engines,
  initialPrompts,
  onComplete,
  state,
}: SetupTrackingProps & { state: ReturnType<typeof useTracking> }) {
  const plan = useWorkspacePlan(domain.workspaceId, destination);
  const saved = state.snapshot.configs.find((c) => c.projectId === domain.projectId);
  const [prompts, setPrompts] = useState<TrackingConfig["prompts"]>(
    () =>
      saved?.prompts ??
      initialPrompts.map((text) => ({
        id: newMessageId(),
        text,
        enabled: true,
        created: new Date().toISOString(),
      })),
  );
  const [time, setTime] = useState(saved?.time ?? "09:00");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggestionAttempt, setSuggestionAttempt] = useState(0);
  const [suggestedAttempt, setSuggestedAttempt] = useState(-1);
  const wantsSuggestions = !((saved || initialPrompts.length) && suggestionAttempt === 0);
  const suggesting = wantsSuggestions && suggestedAttempt !== suggestionAttempt;
  const suggest = useEffectEvent(state.suggest);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Suggestions come from the environment service once on entering setup.
  useEffect(() => {
    if (!wantsSuggestions) return;
    let active = true;
    const attempt = suggestionAttempt;
    void suggest({
      environmentId: destination,
      input: { projectId: domain.projectId, category: "" },
    }).then((r) => {
      if (!active) return;
      setSuggestedAttempt(attempt);
      const failure =
        r._tag === "Failure" ? Option.getOrNull(Cause.findErrorOption(r.cause)) : null;
      const suggestions = r._tag === "Success" ? r.value : [];
      if (r._tag === "Failure")
        setError(
          failure && "message" in failure
            ? failure.message
            : `Couldn't suggest prompts for ${domain.hostname}. Add your own, or try again.`,
        );
      const suggested = suggestions.map((text) => ({
        id: newMessageId(),
        text,
        enabled: true,
        created: new Date().toISOString(),
      }));
      setPrompts((current) => (current.length ? current : suggested));
    });
    return () => {
      active = false;
    };
  }, [destination, domain.projectId, domain.hostname, wantsSuggestions, suggestionAttempt]);
  const { limit } = state.snapshot.usage;
  const usedElsewhere =
    state.snapshot.usage.used - (saved?.prompts.filter((p) => p.enabled).length ?? 0);
  const selected = prompts.filter((p) => p.enabled && p.text.trim()).length;
  const capacity = Math.max(0, limit - usedElsewhere);
  const used = usedElsewhere + selected;
  const over = used - limit;
  const hasBlank = prompts.some((p) => !p.text.trim());
  const promptProblem = hasBlank
    ? "Write or remove the empty prompt."
    : !prompts.some((p) => p.enabled)
      ? "Choose at least one prompt to track."
      : over > 0
        ? `Uncheck ${over} ${over === 1 ? "prompt" : "prompts"} to fit ${limit} a day.`
        : null;
  const canFinish = !busy && state.canSave && engines.length > 0 && !promptProblem;
  const finish = async (run: boolean) => {
    setBusy(true);
    setError("");
    try {
      const config = {
        projectId: domain.projectId,
        country: state.snapshot.country,
        time,
        engines,
        prompts,
      };
      const result = await state.save({ environmentId: destination, input: { config } });
      if (result._tag !== "Success") {
        setError("Could not save prompts. Please try again.");
        setBusy(false);
        return;
      }
      if (result.value.status === "limit_reached") {
        setError(
          `Make room for these prompts. One limit of ${limit} applies across all workspaces on this computer.`,
        );
        setBusy(false);
        return;
      }
      await onComplete(run ? config : undefined);
    } catch {
      setError("Could not finish setup. Your saved prompts are safe; please try again.");
    }
    setBusy(false);
  };
  return (
    <section className="am-prompt-setup">
      {initialPrompts.length ? (
        <p className="am-muted">
          Saved prompts for <DomainName hostname={domain.hostname} />
        </p>
      ) : suggesting ? (
        <p className="am-muted">
          Drafting prompts for <DomainName hostname={domain.hostname} />…
        </p>
      ) : null}
      <SetupPromptReview
        prompts={prompts}
        setPrompts={setPrompts}
        busy={busy}
        capacity={capacity}
      />
      <p className="am-muted">
        {used} of {limit} free prompts a day · Shared on this computer
      </p>
      <BudgetBar used={used} />
      <p className="am-muted">
        Keep Desktop running for daily checks.{" "}
        {uploadNote(state.snapshot.country, engines, !!domain.domainId)}
      </p>
      <div className="am-prompt-controls">
        <CountryMenu
          country={state.snapshot.country}
          name={countryName(state.snapshot.country)}
          plan={plan}
          left={Math.max(0, limit - used)}
          limit={limit}
          trigger={<Button variant="outline" size="sm" />}
        >
          Asked from {countryName(state.snapshot.country)} <ChevronDown aria-hidden="true" />
        </CountryMenu>
        <Label>
          Daily at
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Label>
      </div>
      {(!plan.offersHidden || plan.tier === "paid") && (
        <p className="am-muted">
          More prompts and countries in the cloud. <AmicitedPlanLink plan={plan} />
        </p>
      )}
      {engines.length === 0 && <p role="status">Choose at least one AI app to track.</p>}
      {promptProblem && <p role="status">{promptProblem}</p>}
      {error && (
        <p role="alert">
          {error}{" "}
          <Button
            variant="link"
            onClick={() => {
              setError("");
              setSuggestionAttempt((n) => n + 1);
            }}
          >
            Try again
          </Button>
        </p>
      )}
      <footer data-am="am-setup-submit">
        <Button size="xl" disabled={!canFinish || !state.canRun} onClick={() => void finish(true)}>
          Run first check <ArrowRight aria-hidden="true" />
        </Button>
        <Button variant="ghost" disabled={!canFinish} onClick={() => void finish(false)}>
          Wait until {time}
        </Button>
      </footer>
    </section>
  );
}

function countryName(country: string) {
  return country === "ZZ"
    ? "Location unavailable"
    : (new Intl.DisplayNames([navigator.language], { type: "region" }).of(country) ??
        "Location unavailable");
}
