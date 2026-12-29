import { DomainName } from "~/amicited/DomainLogo";
import { LockIcon } from "lucide-react";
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
import { Checkbox } from "../components/ui/checkbox";
import { uploadNote } from "./trackingPresentation";
import { BudgetBar, useTracking } from "./amicitedTracking";
import { AmicitedPlanLink, CountryMenu, useWorkspacePlan } from "./amicitedPlan";
type SetupTrackingProps = {
  domain: Domain;
  destination: EnvironmentId;
  engines: readonly import("@amicited/cloud-client/tracking").TrackingEngine[];
  initialPrompts: readonly string[];
  onBack(): void;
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
  onBack,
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
  const [editing, setEditing] = useState<string | null>(null);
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
  const used = usedElsewhere + prompts.filter((p) => p.enabled && p.text.trim()).length;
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
  const addPrompt = () => {
    const id = newMessageId();
    setPrompts((rows) => [
      ...rows,
      { id, text: "", enabled: true, created: new Date().toISOString() },
    ]);
    setEditing(id);
  };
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
      <p className="am-muted">
        {initialPrompts.length ? (
          <>
            We started with the {initialPrompts.length} prompts you already have in AmICited for{" "}
            <DomainName hostname={domain.hostname} />.
          </>
        ) : suggesting ? (
          <>
            Drafting suggestions from <DomainName hostname={domain.hostname} />. You can add your
            own prompts now.
          </>
        ) : (
          "Choose questions your buyers might ask AI."
        )}
      </p>
      <p>
        {used} of {limit} free prompts a day · One limit for this computer, across workspaces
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
          Asked from {countryName(state.snapshot.country)} (this computer) ⌄
        </CountryMenu>
        <Label>
          Checked daily at
          <Input type="time" value={time} onChange={(e) => setTime(e.target.value)} />
        </Label>
      </div>
      <div className="am-prompt-list">
        {prompts.map((p) => (
          <div key={p.id} className="am-prompt-row">
            <Checkbox
              aria-label={`Track ${p.text}`}
              checked={p.enabled}
              onCheckedChange={(enabled) =>
                setPrompts((rows) =>
                  rows.map((row) => (row.id === p.id ? { ...row, enabled } : row)),
                )
              }
            />
            {editing === p.id || !p.text.trim() ? (
              <Input
                aria-label="Prompt"
                autoFocus
                value={p.text}
                onChange={(e) =>
                  setPrompts((rows) =>
                    rows.map((row) => (row.id === p.id ? { ...row, text: e.target.value } : row)),
                  )
                }
                onBlur={() => setEditing(null)}
              />
            ) : (
              <span>{p.text}</span>
            )}
            <Button variant="ghost" size="sm" onClick={() => setEditing(p.id)}>
              Edit
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => setPrompts((rows) => rows.filter((row) => row.id !== p.id))}
            >
              Remove
            </Button>
          </div>
        ))}
      </div>
      <Button variant="ghost" disabled={hasBlank || used >= limit} onClick={addPrompt}>
        Add a prompt
      </Button>
      {(!plan.offersHidden || plan.tier === "paid") && (
        <p>
          Other countries and more than {limit} prompts a day run in the cloud.{" "}
          <AmicitedPlanLink
            plan={plan}
            className="inline-flex items-center gap-1"
            trialLabel={
              <>
                <LockIcon aria-hidden className="size-3.5" />
                <span>AmICited</span> · Start 7-day trial
              </>
            }
          />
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
      <footer data-am="am-setup-footer">
        <Button variant="ghost" onClick={onBack}>
          Back
        </Button>
        <div className="flex gap-2">
          <Button variant="ghost" disabled={!canFinish} onClick={() => void finish(false)}>
            Wait until {time}
          </Button>
          <Button disabled={!canFinish || !state.canRun} onClick={() => void finish(true)}>
            Run first check
          </Button>
        </div>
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
