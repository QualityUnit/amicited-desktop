import { DomainName } from "~/amicited/DomainLogo";
import type { Domain } from "@amicited/cloud-client/domains";
import {
  agentColors,
  agentFaces,
  agentTemplates,
  defaultAgentColor,
  defaultAgentFace,
} from "@amicited/cloud-client/setup";
import {
  ProjectId,
  type EnvironmentId,
  type ModelSelection,
  type AgentColor,
  type AgentDraft,
  type AgentFace,
  type AgentSaveInput,
  type MarketingAgent,
} from "@t3tools/contracts";
import {
  Bot,
  CalendarClock,
  ChevronDown,
  ChevronRight,
  Globe,
  MessageSquarePlus,
} from "lucide-react";
import { useId, useState, type ReactNode } from "react";

import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { ProviderModelPicker } from "../components/chat/ProviderModelPicker";
import { useEnvironmentSettings } from "../hooks/useSettings";
import { getCustomModelOptionsByInstance } from "../modelSelection";
import { providerInstanceEntriesFor } from "../providerInstances";
import { useProject } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { useNowMinute } from "../hooks/useNowMinute";
import { SettingsGroup } from "../components/settings/SettingsGroup";
import { SettingsRow } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { Dialog, DialogFooter, DialogPanel, DialogPopup } from "../components/ui/dialog";
import { Input } from "../components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "../components/ui/select";
import {
  SidebarGroup,
  SidebarMenu,
  SidebarMenuItem,
  sidebarMenuButtonVariants,
} from "../components/ui/sidebar";
import { Switch } from "../components/ui/switch";
import { Textarea } from "../components/ui/textarea";
import { Toggle, ToggleGroup } from "../components/ui/toggle-group";
import {
  WorkspaceBreadcrumb,
  WorkspaceBreadcrumbItem,
  WorkspaceBreadcrumbSeparator,
} from "../components/WorkspaceBreadcrumb";
import { AgentAvatar, agentAvatarState } from "./AgentAvatar";
import {
  agentScheduleFromDraft,
  defaultAgentSchedule,
  formatRunTime,
  previewAgentRuns,
  scheduleDraft,
  scheduleSummary,
  weekdays,
  type ScheduleDraft,
} from "./agentSchedule";

export type AgentTemplate = (typeof agentTemplates)[number];

export function AgentTemplateChoices({
  onChoose,
  compact = false,
}: {
  onChoose: (template: AgentTemplate) => void;
  compact?: boolean;
}) {
  return agentTemplates.map((template) => (
    <SettingsRow
      key={template.id}
      className="cursor-pointer transition-colors hover:bg-muted/40"
      onClick={() => onChoose(template)}
      title={
        <span className="flex items-center gap-2">
          <AgentAvatar agent={template} size={24} />
          {template.name}
        </span>
      }
      description={compact ? undefined : template.description}
      control={
        <Button
          size="sm"
          variant={compact ? "ghost" : "outline"}
          aria-label={`Use ${template.name}`}
        >
          {compact ? <ChevronRight /> : "Use template"}
        </Button>
      }
    />
  ));
}

const localTimeZone = Intl.DateTimeFormat().resolvedOptions().timeZone;

const steps = [
  { label: "Agent", Icon: Bot },
  { label: "Domain", Icon: Globe },
  { label: "Schedule", Icon: CalendarClock },
] as const;
const scheduleOptions = [
  { value: "interval", label: "At an interval" },
  { value: "fixed_time", label: "At a time of day" },
  { value: "once", label: "Once" },
] as const;
type Step = 0 | 1 | 2;

function Choice<T extends string>({
  label,
  current,
  items,
  onChange,
}: {
  label: string;
  current: T;
  items: readonly { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
}) {
  return (
    <Select
      value={current}
      items={items}
      onValueChange={(value) => value !== null && onChange(value)}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectPopup>
        {items.map(({ value, label }) => (
          <SelectItem key={value} value={value}>
            {label}
          </SelectItem>
        ))}
      </SelectPopup>
    </Select>
  );
}

function ScheduleFields({
  draft,
  change,
  scheduleTimeZone,
}: {
  draft: ScheduleDraft;
  change: (patch: Partial<ScheduleDraft>) => void;
  scheduleTimeZone: string | undefined;
}) {
  if (draft.mode === "webhook")
    return (
      <p className="text-sm text-muted-foreground">
        {scheduleSummary({ type: "webhook", signature: null })}.
      </p>
    );
  return (
    <SettingsGroup>
      <SettingsRow
        title="Frequency"
        control={
          <Choice<Exclude<ScheduleDraft["mode"], "webhook">>
            label="Frequency"
            current={draft.mode}
            items={scheduleOptions}
            onChange={(mode) => change({ mode })}
          />
        }
      />
      {draft.mode === "interval" && (
        <SettingsRow
          title="Repeat every"
          control={
            <div className="flex items-center gap-2">
              <div className="w-20">
                <Input
                  aria-label="Repeat every"
                  type="number"
                  min={1}
                  step={1}
                  value={draft.amount}
                  onChange={(event) => change({ amount: event.target.value })}
                />
              </div>
              <Choice
                label="Interval unit"
                current={draft.unit}
                items={[
                  { value: "minutes", label: "Minutes" },
                  { value: "hours", label: "Hours" },
                ]}
                onChange={(unit) => change({ unit })}
              />
            </div>
          }
        />
      )}
      {draft.mode === "fixed_time" && (
        <>
          <SettingsRow
            title="Time of day"
            description={
              scheduleTimeZone && scheduleTimeZone !== localTimeZone
                ? `Time zone: ${scheduleTimeZone}`
                : undefined
            }
            control={
              <Input
                aria-label="Time of day"
                type="time"
                value={draft.time}
                onChange={(event) => change({ time: event.target.value })}
              />
            }
          />
          <SettingsRow
            title="Days"
            description={
              draft.days.length === 0
                ? "Every day. Select days to limit the schedule."
                : "Runs on the selected days."
            }
          >
            <ToggleGroup
              aria-label="Days of the week"
              multiple
              value={draft.days.map(String)}
              onValueChange={(days) => change({ days: days.map(Number) })}
              className="mt-2 flex-wrap"
            >
              {weekdays.map((name, index) => (
                <Toggle key={name} value={String(index)} size="sm">
                  {name}
                </Toggle>
              ))}
            </ToggleGroup>
          </SettingsRow>
          <SettingsRow
            title="Catch up on missed runs"
            description="Run once when the computer comes back online."
            control={
              <Switch
                aria-label="Catch up on missed runs"
                checked={draft.catchUp}
                onCheckedChange={(catchUp) => change({ catchUp })}
              />
            }
          />
        </>
      )}
      {draft.mode === "once" && (
        <SettingsRow
          title="Date and time"
          control={
            <Input
              aria-label="Date and time"
              type="datetime-local"
              value={draft.once}
              onChange={(event) => change({ once: event.target.value })}
            />
          }
        />
      )}
    </SettingsGroup>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      {children}
    </label>
  );
}

const lookLabel = (value: string) => value.charAt(0).toUpperCase() + value.slice(1);

function AgentLookFields({
  color,
  avatar,
  onColor,
  onFace,
}: {
  color: AgentColor;
  avatar: AgentFace;
  onColor: (color: AgentColor) => void;
  onFace: (avatar: AgentFace) => void;
}) {
  return (
    <Collapsible>
      <SettingsGroup>
        <SettingsRow
          title="Look"
          control={
            <CollapsibleTrigger
              aria-label={`Look · ${lookLabel(color)} · ${lookLabel(avatar)}`}
              render={<Button variant="ghost" size="sm" />}
            >
              {lookLabel(color)} · {lookLabel(avatar)} <ChevronDown />
            </CollapsibleTrigger>
          }
        >
          <CollapsiblePanel animate={false}>
            <div className="flex flex-col gap-2 pt-2 pb-1 @min-[32rem]/settings-row:flex-row @min-[32rem]/settings-row:gap-4">
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Color</div>
                <ToggleGroup
                  aria-label="Color"
                  value={[color]}
                  onValueChange={([value]) => {
                    const selected = agentColors.find((color) => color === value);
                    if (selected) onColor(selected);
                  }}
                  variant="default"
                  className="max-w-full flex-wrap"
                >
                  {agentColors.map((value) => (
                    <Toggle
                      key={value}
                      value={value}
                      aria-label={lookLabel(value)}
                      title={lookLabel(value)}
                    >
                      <span
                        aria-hidden="true"
                        className="size-4 rounded-sm"
                        style={{ backgroundColor: `var(--am-agent-${value})` }}
                      />
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">Face</div>
                <ToggleGroup
                  aria-label="Face"
                  value={[avatar]}
                  onValueChange={([value]) => {
                    const selected = agentFaces.find((face) => face === value);
                    if (selected) onFace(selected);
                  }}
                  variant="default"
                  className="max-w-full flex-wrap"
                >
                  {agentFaces.map((value) => (
                    <Toggle
                      key={value}
                      value={value}
                      aria-label={lookLabel(value)}
                      title={lookLabel(value)}
                    >
                      <AgentAvatar agent={{ color, avatar: value }} size={20} />
                    </Toggle>
                  ))}
                </ToggleGroup>
              </div>
            </div>
          </CollapsiblePanel>
        </SettingsRow>
      </SettingsGroup>
    </Collapsible>
  );
}

function AgentProvider({
  environmentId,
  projectId,
  selection,
  onChange,
}: {
  environmentId: EnvironmentId;
  projectId: ProjectId;
  selection: ModelSelection | null;
  onChange: (selection: ModelSelection | null) => void;
}) {
  const settings = useEnvironmentSettings(environmentId);
  const providers = useEnvironmentProviders().get(environmentId) ?? [];
  const project = useProject(scopeProjectRef(environmentId, projectId));
  const entries = providerInstanceEntriesFor(providers, settings, projectId);
  const active =
    selection ??
    project?.defaultModelSelection ??
    settings.defaultModelSelection ??
    settings.textGenerationModelSelection;
  return (
    <SettingsRow
      title="Provider and model"
      description={
        selection ? "Used only for this agent." : "Uses the domain’s default when you save."
      }
      control={
        <div className="flex flex-wrap items-center justify-end gap-1">
          <ProviderModelPicker
            environmentId={environmentId}
            activeInstanceId={active.instanceId}
            model={active.model}
            lockedProvider={null}
            instanceEntries={entries}
            modelOptionsByInstance={getCustomModelOptionsByInstance(
              settings,
              providers,
              active.instanceId,
              active.model,
            )}
            isComposerOwned={false}
            triggerAriaLabel="Choose provider and model"
            popupAlign="end"
            onInstanceModelChange={(instanceId, model) => onChange({ instanceId, model })}
          />
          {selection && (
            <Button variant="ghost" size="xs" onClick={() => onChange(null)}>
              Use default
            </Button>
          )}
        </div>
      }
    />
  );
}

export function AgentDialog({
  environmentId,
  editing,
  draft,
  template,
  domains,
  usedColors,
  selectedDomain,
  scheduleTimeZone,
  onClose,
  onSave,
  onDescribe,
}: {
  environmentId: EnvironmentId;
  editing?: MarketingAgent | undefined;
  draft?: AgentDraft | undefined;
  template?: AgentTemplate | undefined;
  domains: readonly Domain[];
  usedColors: readonly AgentColor[];
  selectedDomain?: string | undefined;
  scheduleTimeZone?: string | undefined;
  onClose: () => void;
  onSave: (input: AgentSaveInput) => Promise<void>;
  onDescribe: (projectId: ProjectId, description: string) => Promise<void>;
}) {
  const [step, setStep] = useState<Step>(draft ? 1 : 0);
  const [mode, setMode] = useState(editing || draft || template ? "fields" : "choose");
  const [name, setName] = useState(editing?.name ?? draft?.name ?? template?.name ?? "");
  const [description, setDescription] = useState(
    editing?.description ?? draft?.description ?? template?.description ?? "",
  );
  const [instruction, setInstruction] = useState(
    editing?.instruction ?? draft?.instruction ?? template?.instruction ?? "",
  );
  const [templateId, setTemplateId] = useState<string | null>(
    editing?.templateId ?? template?.id ?? null,
  );
  const [modelSelection, setModelSelection] = useState<ModelSelection | null>(
    editing?.modelSelection ?? null,
  );
  const [color, setColor] = useState<AgentColor>();
  const [avatar, setAvatar] = useState<AgentFace>();
  const [projectId, setProjectId] = useState(
    editing?.projectId ?? draft?.projectId ?? selectedDomain ?? domains[0]?.projectId ?? "",
  );
  const [schedule, setSchedule] = useState(() =>
    scheduleDraft(
      editing?.schedule ?? draft?.schedule ?? template?.schedule ?? defaultAgentSchedule,
    ),
  );
  const [request, setRequest] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const title = editing ? "Edit agent" : "New agent";
  const currentStep = steps[step];
  const availableColor = defaultAgentColor(
    usedColors,
    agentTemplates.find((item) => item.id === templateId)?.color,
  );
  const look = {
    name: name.trim() || "New agent",
    color: color ?? editing?.color ?? availableColor,
    avatar: avatar ?? editing?.avatar ?? defaultAgentFace(name, templateId),
  };
  const domainReady = domains.some(
    (domain) =>
      domain.projectId === projectId ||
      domain.chatProjects?.some((chat) => chat.projectId === projectId),
  );
  const nameErrorId = useId();
  const instructionErrorId = useId();
  const missingName = !name.trim();
  const missingInstruction = !instruction.trim();
  const fieldsReady = mode === "fields" && !missingName && !missingInstruction;
  const parsedSchedule = agentScheduleFromDraft(schedule);
  const now = new Date(`${useNowMinute()}Z`);
  const unchangedOnce =
    parsedSchedule &&
    parsedSchedule !== "keep" &&
    parsedSchedule.type === "once" &&
    editing?.schedule.type === "once" &&
    editing.schedule.runAt === parsedSchedule.runAt;
  const invalidOnce =
    parsedSchedule &&
    parsedSchedule !== "keep" &&
    parsedSchedule.type === "once" &&
    !unchangedOnce &&
    Date.parse(parsedSchedule.runAt) <= now.getTime();
  const next =
    parsedSchedule && parsedSchedule !== "keep"
      ? previewAgentRuns(
          parsedSchedule,
          now,
          unchangedOnce ? (editing?.nextRunAt ?? undefined) : undefined,
          scheduleTimeZone,
        )
      : [];
  const choose = (choice: AgentTemplate) => {
    setName(choice.name);
    setDescription(choice.description);
    setInstruction(choice.instruction);
    setTemplateId(choice.id);
    setAvatar(undefined);
    setSchedule(scheduleDraft(choice.schedule));
    setMode("fields");
  };
  const submit = async () => {
    if (busy) return;
    if (step === 0 && mode !== "describe") {
      if (fieldsReady) setStep(1);
      return;
    }
    if (step === 1) {
      if (domainReady) setStep(2);
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (step === 0 && request.trim() && domainReady) {
        await onDescribe(ProjectId.make(projectId), request.trim());
      } else if (step === 2 && fieldsReady && domainReady && parsedSchedule && !invalidOnce) {
        await onSave({
          ...(editing ? { id: editing.id } : {}),
          ...(draft ? { draftId: draft.id } : {}),
          name: name.trim(),
          description: description.trim(),
          instruction: instruction.trim(),
          projectId: ProjectId.make(projectId),
          templateId,
          modelSelection,
          ...(color !== undefined ? { color } : {}),
          ...(avatar !== undefined ? { avatar } : {}),
          schedule: parsedSchedule,
        });
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Something went wrong. Try again.");
    }
    setBusy(false);
  };
  const submitDisabled =
    busy ||
    (step === 0 && (mode === "describe" ? !request.trim() || !domainReady : !fieldsReady)) ||
    (step === 1 && !domainReady) ||
    (step === 2 && (!fieldsReady || !domainReady || !parsedSchedule || Boolean(invalidOnce)));
  const domainOptions = domains.map((domain) => ({
    value: domain.projectId,
    label: <DomainName hostname={domain.hostname} />,
  }));
  const linkedDomain = domains.find((domain) =>
    domain.chatProjects?.some((chat) => chat.projectId === projectId),
  );
  if (linkedDomain && !domainOptions.some((option) => option.value === projectId))
    domainOptions.unshift({
      value: projectId,
      label: <DomainName hostname={linkedDomain.hostname} />,
    });

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) onClose();
      }}
    >
      <DialogPopup aria-label={title} className="max-w-3xl">
        <form
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className="flex h-[34rem] max-h-full min-h-0">
            <nav
              aria-label="Setup steps"
              className="flex w-36 shrink-0 flex-col rounded-ss-2xl border-e bg-sidebar text-sidebar-foreground max-sm:w-12"
            >
              <SidebarGroup>
                <SidebarMenu>
                  {steps.map(({ label, Icon }, index) => (
                    <SidebarMenuItem key={label}>
                      <button
                        type="button"
                        className={sidebarMenuButtonVariants()}
                        data-active={step === index}
                        aria-current={step === index ? "step" : undefined}
                        disabled={
                          busy || (index > 0 && !fieldsReady) || (index === 2 && !domainReady)
                        }
                        onClick={() => {
                          if (index === 0 || index === 1 || index === 2) setStep(index);
                        }}
                      >
                        <Icon aria-hidden="true" />
                        <span className="max-sm:sr-only">{label}</span>
                      </button>
                    </SidebarMenuItem>
                  ))}
                </SidebarMenu>
              </SidebarGroup>
            </nav>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <header className="flex h-12 shrink-0 items-center border-b ps-5 pe-12">
                <WorkspaceBreadcrumb ariaLabel="Agent setup breadcrumb">
                  <WorkspaceBreadcrumbItem>{title}</WorkspaceBreadcrumbItem>
                  <WorkspaceBreadcrumbSeparator />
                  <WorkspaceBreadcrumbItem current>{currentStep.label}</WorkspaceBreadcrumbItem>
                </WorkspaceBreadcrumb>
              </header>
              <DialogPanel>
                <div className="flex flex-col gap-4">
                  {step === 0 && mode === "choose" && (
                    <>
                      <h2 className="text-base font-semibold">Choose an agent</h2>
                      <SettingsGroup>
                        <AgentTemplateChoices onChoose={choose} compact />
                        <SettingsRow
                          className="cursor-pointer transition-colors hover:bg-muted/40"
                          onClick={() => setMode("describe")}
                          title="Describe your own"
                          description="Draft an agent together in a chat."
                          control={
                            <Button size="sm" variant="outline">
                              <MessageSquarePlus /> Describe
                            </Button>
                          }
                        />
                      </SettingsGroup>
                    </>
                  )}
                  {step === 0 && mode === "fields" && (
                    <>
                      <div className="flex items-start gap-2">
                        <div className="pt-7">
                          <AgentAvatar
                            agent={look}
                            size={28}
                            state={editing ? agentAvatarState(editing) : "listening"}
                          />
                        </div>
                        <div className="min-w-0 flex-1">
                          <Field label="Name">
                            <Input
                              maxLength={120}
                              aria-invalid={missingName}
                              aria-describedby={missingName ? nameErrorId : undefined}
                              value={name}
                              onChange={(event) => setName(event.target.value)}
                            />
                          </Field>
                          {missingName && (
                            <p
                              role="alert"
                              className="mt-1 text-xs text-destructive-foreground"
                              id={nameErrorId}
                            >
                              Enter an agent name.
                            </p>
                          )}
                        </div>
                      </div>
                      <AgentLookFields
                        color={look.color}
                        avatar={look.avatar}
                        onColor={setColor}
                        onFace={setAvatar}
                      />
                      <Field label="Description">
                        <Input
                          maxLength={500}
                          value={description}
                          onChange={(event) => setDescription(event.target.value)}
                        />
                      </Field>
                      <Field label="Instruction for each run">
                        <Textarea
                          rows={6}
                          aria-invalid={missingInstruction}
                          aria-describedby={missingInstruction ? instructionErrorId : undefined}
                          value={instruction}
                          onChange={(event) => setInstruction(event.target.value)}
                        />
                      </Field>
                      {missingInstruction && (
                        <p
                          role="alert"
                          className="mt-1 text-xs text-destructive-foreground"
                          id={instructionErrorId}
                        >
                          Enter an instruction for each run.
                        </p>
                      )}
                      {!editing && !draft && (
                        <div>
                          <Button variant="outline" onClick={() => setMode("choose")}>
                            Change template
                          </Button>
                        </div>
                      )}
                    </>
                  )}
                  {step === 0 && mode === "describe" && (
                    <>
                      <Field label="What should your agent do?">
                        <Textarea
                          rows={5}
                          value={request}
                          onChange={(event) => setRequest(event.target.value)}
                        />
                      </Field>
                      <p className="text-sm text-muted-foreground">
                        A chat will open to draft your agent. Finish setup there when the draft is
                        ready.
                      </p>
                      <div>
                        <Button variant="outline" onClick={() => setMode("choose")}>
                          Back to templates
                        </Button>
                      </div>
                    </>
                  )}
                  {step === 1 && (
                    <SettingsGroup>
                      <SettingsRow
                        title="Domain"
                        description="Each run opens a new chat in this domain."
                        control={
                          <Choice
                            label="Domain"
                            current={projectId}
                            items={domainOptions}
                            onChange={setProjectId}
                          />
                        }
                      />
                      {domainReady && (
                        <AgentProvider
                          environmentId={environmentId}
                          projectId={ProjectId.make(projectId)}
                          selection={modelSelection}
                          onChange={setModelSelection}
                        />
                      )}
                    </SettingsGroup>
                  )}
                  {step === 2 && (
                    <>
                      <ScheduleFields
                        draft={schedule}
                        scheduleTimeZone={scheduleTimeZone}
                        change={(patch) => setSchedule((old) => ({ ...old, ...patch }))}
                      />
                      {invalidOnce && (
                        <p className="text-sm text-destructive-foreground">
                          Choose a future date and time.
                        </p>
                      )}
                      {parsedSchedule && parsedSchedule !== "keep" && !invalidOnce && (
                        <div className="flex flex-col gap-2 text-sm">
                          <p className="font-medium">{scheduleSummary(parsedSchedule)}</p>
                          {next.length > 0 && (
                            <div>
                              <h3 className="mb-1 text-xs font-medium text-muted-foreground">
                                Upcoming times
                              </h3>
                              <ul className="space-y-1 text-muted-foreground tabular-nums">
                                {next.map((run) => (
                                  <li key={run}>{formatRunTime(run)}</li>
                                ))}
                              </ul>
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  )}
                  {error && (
                    <p role="alert" className="text-sm text-destructive-foreground">
                      {error}
                    </p>
                  )}
                </div>
              </DialogPanel>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            {step > 0 && (
              <Button
                type="button"
                variant="outline"
                disabled={busy}
                onClick={() => setStep(step === 2 ? 1 : 0)}
              >
                Back
              </Button>
            )}
            <Button type="submit" disabled={submitDisabled}>
              {busy ? (
                "Working…"
              ) : step === 2 ? (
                editing ? (
                  "Save changes"
                ) : (
                  "Create agent"
                )
              ) : mode === "describe" ? (
                "Start chat"
              ) : (
                <>
                  Continue <ChevronRight />
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}
