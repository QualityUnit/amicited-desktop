import { ArrowRight, ChevronDown, Info, Sparkles } from "lucide-react";
/* oxlint-disable shadcn/no-unknown-classes -- AmICited owns the setup layout. */
import { useState } from "react";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import type { TrackingConfig } from "@amicited/cloud-client/tracking";
import type { Domain } from "@amicited/cloud-client/domains";
import type { EnvironmentId } from "@t3tools/contracts";
import { newMessageId } from "../lib/utils";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Popover, PopoverPopup, PopoverTrigger } from "../components/ui/popover";
import { isCloudEngine } from "@amicited/cloud-client/localResults";
import { engineLabel, uploadNote } from "./trackingPresentation";
import { newPrompts } from "./promptInput";
import { SetupPromptReview } from "./SetupPromptReview";
import { BudgetBar, useTracking } from "./amicitedTracking";
import { AmicitedPlanLink, CountryMenu, useWorkspacePlan } from "./amicitedPlan";
type SetupTrackingProps = {
  domain: Domain;
  destination: EnvironmentId;
  engines: readonly import("@amicited/cloud-client/tracking").TrackingEngine[];
  cloudPrompts: readonly string[];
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
  cloudPrompts,
  onComplete,
  state,
}: SetupTrackingProps & { state: ReturnType<typeof useTracking> }) {
  const plan = useWorkspacePlan(domain.workspaceId, destination);
  const saved = state.snapshot.configs.find((c) => c.projectId === domain.projectId);
  const [prompts, setPrompts] = useState<TrackingConfig["prompts"]>(saved?.prompts ?? []);
  const { limit } = state.snapshot.usage;
  const usedElsewhere =
    state.snapshot.usage.used - (saved?.prompts.filter((p) => p.enabled).length ?? 0);
  const capacity = Math.max(0, limit - usedElsewhere);
  const [time, setTime] = useState(saved?.time ?? "09:00");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const suggest = async () => {
    setError("");
    setSuggesting(true);
    const result = await state.suggest({
      environmentId: destination,
      input: { projectId: domain.projectId, category: "", avoid: cloudPrompts },
    });
    setSuggesting(false);
    if (result._tag === "Failure") {
      const failure = Option.getOrNull(Cause.findErrorOption(result.cause));
      setError(
        failure && "message" in failure
          ? failure.message
          : "Couldn’t suggest prompts. Add your own or try again.",
      );
      return;
    }
    const fresh = newPrompts(result.value, cloudPrompts);
    if (!fresh.length) {
      setError("No new suggestions. Add your own prompt or try again.");
      return;
    }
    setPrompts(
      fresh.map((text, index) => ({
        id: newMessageId(),
        text,
        enabled: index < capacity,
        created: new Date().toISOString(),
      })),
    );
  };
  const selected = prompts.filter((p) => p.enabled && p.text.trim()).length;
  const checks = selected * engines.length;
  const canUpload =
    state.snapshot.country !== "ZZ" && !!domain.domainId && engines.some(isCloudEngine);
  const localOnly = engines.filter((id) => !isCloudEngine(id));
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
        prompts: prompts.filter((p) => p.enabled || saved?.prompts.some((old) => old.id === p.id)),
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
      {prompts.length === 0 && capacity > 0 && (
        <>
          <p className="am-muted">
            Add keywords or questions.
            {cloudPrompts.length > 0 && " Your cloud checks stay separate."}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="outline" disabled={suggesting || busy} onClick={() => void suggest()}>
              <Sparkles aria-hidden /> {suggesting ? "Suggesting…" : "Suggest new prompts"}
            </Button>
            {(!plan.name || plan.tier === "paid") && (
              <span className="am-muted">Suggestions can use workspace credits.</span>
            )}
          </div>
        </>
      )}
      <SetupPromptReview
        prompts={prompts}
        setPrompts={setPrompts}
        busy={busy || suggesting}
        capacity={capacity}
      />
      <div className="flex flex-wrap items-center justify-between gap-1">
        <span className="am-muted">
          {used} of {limit} free prompts a day
        </span>
        {checks > 0 && (
          <Popover>
            <PopoverTrigger render={<Button variant="ghost-muted" size="xs" />}>
              {checks} daily {checks === 1 ? "check" : "checks"} <Info aria-hidden />
            </PopoverTrigger>
            <PopoverPopup align="end" width="md">
              <div className="space-y-2 text-sm">
                <p>
                  {selected} {selected === 1 ? "prompt" : "prompts"} ×{" "}
                  {new Intl.ListFormat("en").format(engines.map(engineLabel))}
                </p>
                <p>{uploadNote(state.snapshot.country, engines, !!domain.domainId)}</p>
                <p>The {limit} free prompts are shared across workspaces on this computer.</p>
              </div>
            </PopoverPopup>
          </Popover>
        )}
      </div>
      <BudgetBar used={used} />
      <div className="am-prompt-controls">
        <CountryMenu
          country={state.snapshot.country}
          name={countryName(state.snapshot.country)}
          plan={plan}
          left={Math.max(0, limit - used)}
          limit={limit}
          trigger={
            <Button
              variant="outline"
              size="sm"
              aria-label={`Asked from ${countryName(state.snapshot.country)}`}
            />
          }
        >
          {countryName(state.snapshot.country)} <ChevronDown aria-hidden="true" />
        </CountryMenu>
        <Label>
          Daily at
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Label>
      </div>
      {checks > 0 && (
        <p className="am-muted">
          Keep Desktop open.{" "}
          {canUpload ? (
            <>
              Results sync to AmICited.
              {localOnly.length > 0 && ` ${localOnly.map(engineLabel).join(", ")} stays local.`}
            </>
          ) : state.snapshot.country === "ZZ" ? (
            "Location unknown. Uploads are off."
          ) : (
            "Results stay on this computer."
          )}
        </p>
      )}
      {used >= limit && (!plan.offersHidden || plan.tier === "paid") && (
        <p className="am-muted">
          You’ve reached the daily limit on this computer. Track more prompts in the cloud.{" "}
          <AmicitedPlanLink plan={plan} />
        </p>
      )}
      {engines.length === 0 && <p role="status">Choose at least one AI app to track.</p>}
      {prompts.length > 0 && promptProblem && <p role="status">{promptProblem}</p>}
      {error && <p role="alert">{error}</p>}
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
