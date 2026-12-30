import { type ReactNode, useEffect, useEffectEvent, useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import type { Domain } from "@amicited/cloud-client/domains";
import type { SetupAnswers, SetupReview } from "@amicited/cloud-client/rpc";
import { validSetupPhone } from "@amicited/cloud-client/setup";
import type { TrackingConfig } from "@amicited/cloud-client/tracking";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { ArrowRight } from "lucide-react";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";
import { Button } from "../components/ui/button";
import { Input } from "../components/ui/input";
import { Label } from "../components/ui/label";
import { Spinner } from "../components/ui/spinner";
import { newMessageId } from "../lib/utils";
import { SetupLayout } from "./SetupLayout";
import { SetupPromptReview } from "./SetupPromptReview";
import { countryName } from "./amicitedTracking";
import { DomainName } from "./DomainLogo";

const prepareCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.setup.prepare",
  label: "setup:prepare",
});
const startCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.setup.start",
  label: "setup:start",
});
const auditCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.issues.runAudit",
  label: "setup:audit",
});

const channels = [
  ["X", "X"],
  ["I", "Instagram"],
  ["G", "Google"],
  ["A", "AI search"],
  ["R", "Friend or colleague"],
  ["O", "Other"],
] as const;
type Channel = NonNullable<SetupAnswers["profile"]>["channel"];

function failureMessage(cause: Cause.Cause<unknown>, fallback: string) {
  const error = Option.getOrNull(Cause.findErrorOption(cause));
  return error &&
    typeof error === "object" &&
    "message" in error &&
    typeof error.message === "string"
    ? error.message
    : fallback;
}

export function SetupCloudTracking({
  domain,
  assistant,
  environmentId,
  back,
  finish,
  saveError,
  country,
  suggest,
}: {
  domain: Domain;
  assistant: { ready: boolean; control: ReactNode };
  environmentId: EnvironmentId;
  back(): void;
  finish(prompts: readonly string[]): Promise<void>;
  saveError: string;
  country: string;
  suggest: boolean;
}) {
  const prepare = useAtomCommand(prepareCommand, { reportFailure: false });
  const start = useAtomCommand(startCommand, { reportFailure: false });
  const audit = useAtomCommand(auditCommand, { reportFailure: false });
  const canPrepare = useAtomValue(prepareCommand.permissionAtom(environmentId));
  const canStart = useAtomValue(startCommand.permissionAtom(environmentId));
  const canAudit = useAtomValue(auditCommand.permissionAtom(environmentId));
  const [review, setReview] = useState<SetupReview>();
  const [prompts, setPrompts] = useState<TrackingConfig["prompts"]>([]);
  const [profile, setProfile] = useState(false);
  const [channel, setChannel] = useState<Channel>();
  const [other, setOther] = useState("");
  const [phone, setPhone] = useState("");
  const [request, setRequest] = useState({ suggest });
  const [error, setError] = useState("");
  const [stage, setStage] = useState<"review" | "audit" | "finish">("review");
  const [busy, setBusy] = useState(false);
  const projectId = domain.projectId;
  const load = useEffectEvent(prepare);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Load the signed-in workspace's prompt list and profile requirements for this website.
  useEffect(() => {
    if (!canPrepare || !country) return;
    let active = true;
    void load({ environmentId, input: { projectId, country, suggest: request.suggest } }).then(
      (result) => {
        if (!active) return;
        if (result._tag !== "Success") {
          setError(failureMessage(result.cause, "Could not load cloud setup."));
          return;
        }
        const next = result.value;
        setReview(next);
        setPrompts(
          next.prompts.map((text, index) => ({
            id: newMessageId(),
            text,
            enabled: index < Math.min(next.limit, 5),
            created: new Date().toISOString(),
          })),
        );
      },
    );
    return () => {
      active = false;
    };
  }, [canPrepare, country, environmentId, projectId, request]);
  const selected = prompts.filter((row) => row.enabled).map((row) => row.text.trim());
  const invalid =
    selected.length === 0 ||
    selected.length > (review?.limit ?? 0) ||
    prompts.some((row) => !row.text.trim()) ||
    new Set(selected).size !== selected.length;
  const profileInvalid = !channel || !validSetupPhone(phone) || (channel === "O" && !other.trim());
  const nextProfile = review?.needsProfile && !profile;
  const goBack = () => {
    if (busy || stage !== "review") return;
    setError("");
    if (profile) setProfile(false);
    else back();
  };
  const escape = useEffectEvent((event: KeyboardEvent) => {
    if (
      event.key === "Escape" &&
      !event.defaultPrevented &&
      !event.isComposing &&
      !event.repeat &&
      !document.querySelector('[role="dialog"], [role="menu"], [role="listbox"]')
    ) {
      event.preventDefault();
      goBack();
    }
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Escape must respect the current profile step and in-flight submission.
  useEffect(() => {
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, []);
  const submit = async () => {
    if (!review || !country || busy) return;
    if (nextProfile) {
      setProfile(true);
      setError("");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (stage === "review") {
        const result = await start({
          environmentId,
          input: {
            projectId,
            reviewId: review.reviewId,
            answers: {
              prompts: selected,
              country,
              timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
              ...(profile && channel
                ? { profile: { phone, channel, other: channel === "O" ? other : "" } }
                : {}),
            },
          },
        });
        if (result._tag !== "Success") {
          setError(failureMessage(result.cause, "Could not start cloud checks."));
          return;
        }
        setStage(assistant.ready ? "audit" : "finish");
      }
      if (stage === "audit" || (stage === "review" && assistant.ready)) {
        const result = await audit({ environmentId, input: { projectId } });
        if (result._tag !== "Success") {
          setError(failureMessage(result.cause, "Could not start the agent audit."));
          return;
        }
        setStage("finish");
      }
      await finish(selected);
    } catch {
      setError("Could not complete setup. Try again.");
    }
  };
  return (
    <SetupLayout
      step={profile ? "profile" : "prompts"}
      cloud
      needsProfile={review?.needsProfile ?? true}
      title={
        stage === "finish"
          ? "Checks started"
          : stage === "audit"
            ? "Cloud checks started"
            : profile
              ? "A bit about you"
              : "Review your prompts"
      }
      summary={
        <>
          <DomainName hostname={domain.hostname} />
          {country && <> · {countryName(country)}</>}
        </>
      }
      {...(stage === "review" ? { back: goBack } : {})}
      busy={busy}
    >
      {!canPrepare || !canStart || !canAudit ? (
        <p role="alert">You need permission to set up cloud checks and run audits.</p>
      ) : !review ? (
        error ? (
          <Button
            onClick={() => {
              setError("");
              setRequest({ ...request });
            }}
          >
            Try again
          </Button>
        ) : (
          <p role="status" className="flex items-center gap-2">
            <Spinner /> Loading prompts…
          </p>
        )
      ) : (
        <>
          {stage === "review" &&
            (profile ? (
              <fieldset disabled={busy} data-am="am-setup-profile">
                <legend>How did you find us?</legend>
                <div>
                  {channels.map(([value, label]) => (
                    <label key={value}>
                      <input
                        type="radio"
                        name="channel"
                        checked={channel === value}
                        onChange={() => setChannel(value)}
                      />
                      {label}
                    </label>
                  ))}
                </div>
                {channel === "O" && (
                  <Input
                    aria-label="Where did you hear about us?"
                    placeholder="Where did you hear about us?"
                    maxLength={30}
                    value={other}
                    onChange={(event) => setOther(event.target.value)}
                  />
                )}
                <Label htmlFor="setup-phone">Phone number (optional)</Label>
                <Input
                  id="setup-phone"
                  type="tel"
                  autoComplete="tel"
                  maxLength={32}
                  value={phone}
                  onChange={(event) => setPhone(event.target.value)}
                />
                {!validSetupPhone(phone) && (
                  <p role="alert">Use a phone number with 6 to 15 digits.</p>
                )}
              </fieldset>
            ) : (
              <div className="grid gap-2">
                <p className="text-sm text-muted-foreground">
                  {review.saved
                    ? "Choose saved prompts to check again."
                    : review.prompts.length
                      ? "Choose what to check in AI answers."
                      : "Add a question your customers might ask."}
                </p>
                {!request.suggest && !prompts.length && (
                  <Button
                    variant="outline"
                    onClick={() => {
                      setReview(undefined);
                      setRequest({ suggest: true });
                    }}
                  >
                    Suggest prompts from my website
                  </Button>
                )}
                <fieldset disabled={busy} className="min-w-0">
                  <SetupPromptReview
                    prompts={prompts}
                    setPrompts={setPrompts}
                    capacity={review.limit}
                    busy={busy}
                  />
                </fieldset>
                {selected.length > review.limit && (
                  <p role="alert">Choose up to {review.limit} prompts.</p>
                )}
                {new Set(selected).size !== selected.length && (
                  <p role="alert">Remove duplicate prompts.</p>
                )}
              </div>
            ))}
          {!nextProfile && stage !== "finish" && (
            <fieldset disabled={busy} className="min-w-0">
              {assistant.control}
            </fieldset>
          )}
          {stage === "review" && !nextProfile && (
            <p className="text-sm text-muted-foreground">
              Run {selected.length} {selected.length === 1 ? "prompt" : "prompts"} once in the
              cloud. Cloud credits may apply.{" "}
              {assistant.ready
                ? "Your assistant will also start daily website audits."
                : "Choose an assistant to include daily website audits."}
            </p>
          )}
          {review.activationRequired && stage === "review" && (
            <p className="text-sm">
              Your trial needs activation.{" "}
              <a
                href={`https://app.flowhunt.io/activate?app=amicited&ws=${encodeURIComponent(domain.workspaceId ?? "")}`}
                target="_blank"
                rel="noreferrer"
              >
                Activate in AmICited
              </a>
            </p>
          )}
          <Button
            size="xl"
            disabled={busy || invalid || (profile && profileInvalid)}
            onClick={() => void submit().finally(() => setBusy(false))}
          >
            {busy ? (
              <>
                <Spinner />
                {stage === "review"
                  ? "Starting cloud checks…"
                  : stage === "audit"
                    ? "Starting audit…"
                    : "Finishing…"}
              </>
            ) : (
              <>
                {stage === "finish"
                  ? "Finish setup"
                  : stage === "audit"
                    ? "Retry audit"
                    : nextProfile
                      ? "Continue"
                      : assistant.ready
                        ? "Start checks and audit"
                        : "Start cloud checks"}{" "}
                <ArrowRight aria-hidden="true" />
              </>
            )}
          </Button>
          {stage === "audit" && !busy && (
            <Button variant="ghost" onClick={() => void finish(selected)}>
              Finish without an audit
            </Button>
          )}
        </>
      )}
      {(error || saveError) && <p role="alert">{error || saveError}</p>}
    </SetupLayout>
  );
}
