import { WorkerProfileName, type WorkerSettings } from "@amicited/cloud-client/workers";
import {
  FileTextIcon,
  Link2Icon,
  NetworkIcon,
  SearchIcon,
  TagsIcon,
  CodeIcon,
  UnlinkIcon,
  GlobeIcon,
} from "lucide-react";
import { Link } from "@tanstack/react-router";
import { useId, useState, type ReactNode } from "react";

import { SettingsRow, SettingsSection } from "~/components/settings/settingsLayout";
import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";
import { Switch } from "~/components/ui/switch";
import { isElectron } from "~/env";
import { useAmicitedAccount, useSelectAmicitedWorkspace } from "../amicitedAccount";
import { WorkspaceSelect } from "../SetupWebsitePicker";

import {
  communityTerms,
  formatMbps,
  formatVolume,
  isExecuting,
  profileNames,
  workerKinds,
} from "./workerPresentation";
import { useWorkers, type WorkersController } from "./workerRpc";

const taskTypes = [
  ["ads.discover", SearchIcon, "Search public ad libraries for your workspace."],
  [
    "website.discover_external_links",
    GlobeIcon,
    "Find external links on partner pages. Paid community scans earn 0.001 credits per eligible page. Independent checks are unpaid.",
  ],
  ["website.extract_content", FileTextIcon, "Read the main text of a page."],
  ["website.extract_links", Link2Icon, "Collect links from a page."],
  ["website.extract_metadata", TagsIcon, "Read page titles and descriptions."],
  ["website.extract_sitemap", NetworkIcon, "List URLs from a sitemap."],
  ["website.extract_structured_data", CodeIcon, "Read structured data from a page."],
  ["website.check_broken_links", UnlinkIcon, "Check whether linked pages are reachable."],
] as const;

const profiles = WorkerProfileName.literals;

export function WorkerSettingsSection() {
  return isElectron ? <WorkerSettingsConnection /> : null;
}

function WorkerSettingsConnection() {
  const controller = useWorkers();
  return (
    <WorkerSettingsPanel
      controller={controller}
      workspaceSelector={<WorkerWorkspaceSetting offline={controller.offline} />}
    />
  );
}

function WorkerWorkspaceSetting({ offline }: { offline: boolean }) {
  const labelId = useId();
  const { account, current, environmentId } = useAmicitedAccount();
  const { canSelect, selectWorkspace } = useSelectAmicitedWorkspace(environmentId);
  const [switching, setSwitching] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!account?.accountWide || account.state !== "signed_in" || !current) return null;
  return (
    <SettingsRow
      title={<span id={labelId}>Worker workspace</span>}
      description="Choose which workspace provides personal tasks, including Ad Library searches."
      status={
        switching ? (
          <span role="status">Switching workspace…</span>
        ) : failed ? (
          <span role="alert">Could not switch workspaces. Try again.</span>
        ) : undefined
      }
      control={
        <WorkspaceSelect
          labelId={labelId}
          current={current}
          workspaces={account.workspaces}
          disabled={offline || !canSelect || switching}
          onChange={async ({ id }) => {
            setFailed(false);
            setSwitching(true);
            setFailed(!(await selectWorkspace(id)));
            setSwitching(false);
          }}
        />
      }
    />
  );
}

export function WorkerSettingsPanel({
  controller,
  workspaceSelector,
}: {
  controller: WorkersController;
  workspaceSelector?: ReactNode;
}) {
  const { snapshot, offline, canUpdate } = controller;
  const sharingNoteId = useId();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [browserInstall, setBrowserInstall] = useState<"installing" | "failed" | null>(null);
  if (snapshot?.supported === false) return null;
  if (!snapshot) {
    return (
      <SettingsSection title="Background workers" id="background-workers">
        <p className="p-3 text-sm text-muted-foreground" role="status">
          {offline
            ? "Worker settings are unavailable while this device is disconnected."
            : "Loading worker settings…"}
        </p>
      </SettingsSection>
    );
  }
  const { settings } = snapshot;
  const disabled = busy || offline || !canUpdate;

  async function save(patch: Partial<WorkerSettings>) {
    setError(false);
    setBusy(true);
    setError(!(await controller.update({ ...settings, ...patch })));
    setBusy(false);
  }

  async function installBrowser() {
    setBrowserInstall("installing");
    setBrowserInstall((await controller.installBrowser()) ? null : "failed");
  }

  return (
    <SettingsSection
      title="Background workers"
      id="background-workers"
      headerAction={
        <Button
          size="compact"
          variant="outline"
          render={<Link to="/usage" search={{ tab: "workers" }} />}
        >
          Worker earnings
        </Button>
      }
    >
      <div className="space-y-2 px-4 py-3 text-sm">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h3 className="font-medium">{profileNames[snapshot.profile]}</h3>
          <p className="text-xs text-muted-foreground">
            {offline
              ? "Offline · last reported usage"
              : (snapshot.reason ?? statusNames[snapshot.status])}
          </p>
        </div>
        <dl className="grid gap-2 text-xs sm:grid-cols-2 lg:grid-cols-3">
          <NetworkMetric
            label="Download"
            value={offline ? "–" : formatMbps(snapshot.downloadMbps)}
          />
          <NetworkMetric label="Upload" value={offline ? "–" : formatMbps(snapshot.uploadMbps)} />
          <NetworkMetric
            label="Data used today"
            value={`${formatVolume(snapshot.bytesToday)} · ${snapshot.remainingBytes === null ? "unlimited" : `${formatVolume(snapshot.remainingBytes)} left`}`}
          />
          <NetworkMetric
            label="Active workers"
            value={`${offline ? "–" : snapshot.workers.filter(isExecuting).length} / ${snapshot.maxWorkers}`}
          />
          <NetworkMetric
            label="Device CPU"
            value={
              offline || snapshot.cpuPercent === null ? "–" : `${Math.round(snapshot.cpuPercent)}%`
            }
          />
          <NetworkMetric
            label="Worker process memory"
            value={
              offline || snapshot.memoryMb === null
                ? "–"
                : formatVolume(snapshot.memoryMb * 1_000_000)
            }
          />
        </dl>
        <p className="text-xs text-muted-foreground">
          Uploads and downloads share the daily allowance. The allowance resets at local midnight.
        </p>
        {error ? (
          <p role="alert" className="text-destructive-foreground">
            Could not save your worker settings. Try again.
          </p>
        ) : null}
      </div>
      {workspaceSelector}
      {snapshot.browserReady ? null : (
        <SettingsRow
          title="Internal browser setup"
          description="Download the internal browser once to let workers load and process websites."
          status={
            browserInstall === "failed" ? (
              <span role="alert">Could not install the browser. Try again.</span>
            ) : undefined
          }
          control={
            <Button
              size="sm"
              variant="outline"
              disabled={offline || !controller.canInstallBrowser || browserInstall === "installing"}
              onClick={() => void installBrowser()}
            >
              {browserInstall === "installing" ? "Downloading browser…" : "Install browser"}
            </Button>
          }
        />
      )}
      <SettingsRow
        title="Personal tasks"
        description="Use this device to process website tasks for your workspace."
        control={
          <Switch
            aria-label="Personal tasks"
            disabled={disabled}
            checked={settings.personal}
            onCheckedChange={(personal) => void save({ personal })}
          />
        }
      />
      <SettingsRow
        title="Show Worker Browser"
        description="Starting with the next task, show a read-only window when an eligible personal Meta search loads successfully. Each worker keeps a separate Meta profile per account and workspace. Regular tabs use their own profiles, and community tasks use fresh profiles."
        control={
          <Switch
            aria-label="Show Worker Browser"
            disabled={disabled}
            checked={settings.showWorkerBrowser ?? false}
            onCheckedChange={(showWorkerBrowser) => void save({ showWorkerBrowser })}
          />
        }
      />
      <SettingsRow
        title="Community tasks"
        description={communityTerms}
        control={
          <Switch
            aria-label="Community tasks"
            disabled={disabled}
            checked={settings.community}
            onCheckedChange={(community) => void save({ community })}
          />
        }
      />
      <fieldset className="min-w-0 px-3 py-4 sm:px-4">
        <legend className="sr-only">Task types</legend>
        <div className="mb-3 flex items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">Task types</h3>
          <span className="rounded-full bg-muted px-2 py-1 text-xs tabular-nums text-muted-foreground">
            {taskTypes.filter(([kind]) => settings.categories.includes(kind)).length} of{" "}
            {taskTypes.length} enabled
          </span>
        </div>
        <div className="grid gap-2 lg:grid-cols-2">
          {taskTypes.map(([kind, Icon, description]) => {
            const enabled = settings.categories.includes(kind);
            return (
              <div
                key={kind}
                className={`flex items-start gap-3 rounded-lg border p-3 ${enabled ? "border-primary/20 bg-primary/5" : "border-border"}`}
              >
                <Icon
                  aria-hidden
                  className={`mt-0.5 size-4 shrink-0 ${enabled ? "text-primary" : "text-muted-foreground"}`}
                />
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium">{workerKinds[kind]}</div>
                  <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                    {description}
                  </p>
                </div>
                <Switch
                  aria-label={`Allow ${workerKinds[kind]} tasks`}
                  aria-describedby={
                    settings.personal && kind === "website.discover_external_links"
                      ? sharingNoteId
                      : undefined
                  }
                  disabled={disabled}
                  checked={enabled}
                  onCheckedChange={(allowed) =>
                    void save({
                      categories: allowed
                        ? [...settings.categories, kind]
                        : settings.categories.filter((category) => category !== kind),
                    })
                  }
                />
              </div>
            );
          })}
        </div>
        {settings.personal && (
          <p id={sharingNoteId} className="mt-3 text-xs leading-relaxed text-muted-foreground">
            <strong>Personal partner scans.</strong> Other workspaces can reuse complete results
            from eligible public HTTPS pages. Independent desktops check 100% before sharing, then
            5% after 20 consecutive matches and 1% after 100, for both your account and this
            installation. Suspicious activity resets checks to 100%. Selected results stay private
            without a match. Checks cost no extra credits.
          </p>
        )}
      </fieldset>
      <SettingsRow
        title="Connection profile"
        description="Choose a profile manually for a hotspot or an incorrectly detected connection."
        control={
          <Select
            value={settings.profile}
            disabled={disabled}
            onValueChange={(profile) => {
              const selected = profiles.find((candidate) => candidate === profile);
              if (profile === "auto" || selected !== undefined) {
                void save({ profile: selected ?? "auto" });
              }
            }}
          >
            <SelectTrigger size="sm" aria-label="Connection profile">
              <SelectValue>
                {settings.profile === "auto"
                  ? "Detect automatically"
                  : profileNames[settings.profile]}
              </SelectValue>
            </SelectTrigger>
            <SelectPopup>
              <SelectItem value="auto">Detect automatically</SelectItem>
              {profiles.map((profile) => (
                <SelectItem key={profile} value={profile}>
                  {profileNames[profile]}
                </SelectItem>
              ))}
            </SelectPopup>
          </Select>
        }
      />
      <SettingsRow
        title="Treat automatic connections as metered"
        description="Use the Mobile data profile when detection is automatic. Its limits apply immediately. To allow work, enable that profile."
        control={
          <Switch
            aria-label="Treat automatic connections as metered"
            disabled={disabled}
            checked={settings.metered}
            onCheckedChange={(metered) => void save({ metered })}
          />
        }
      />
      {profiles.map((profile) => (
        <NetworkProfile
          key={profile}
          profile={profile}
          settings={settings.profiles[profile]}
          disabled={disabled}
          save={(patch) =>
            void save({
              profiles: {
                ...settings.profiles,
                [profile]: { ...settings.profiles[profile], ...patch },
              },
            })
          }
        />
      ))}
      <SettingsRow
        title="Only when idle"
        control={
          <Switch
            aria-label="Only when idle"
            disabled={disabled}
            checked={settings.idleOnly}
            onCheckedChange={(idleOnly) => void save({ idleOnly })}
          />
        }
      />
      <SettingsRow
        title="Only when connected to power"
        control={
          <Switch
            aria-label="Only when connected to power"
            disabled={disabled}
            checked={settings.powerOnly}
            onCheckedChange={(powerOnly) => void save({ powerOnly })}
          />
        }
      />
      <SettingsRow
        title="Maximum CPU usage"
        description="Pause workers while device CPU usage is above this threshold."
        control={
          <NumberLimit
            label="Maximum CPU usage (%)"
            value={settings.maxCpuPercent}
            disabled={disabled}
            min={1}
            max={100}
            fallback={80}
            onChange={(maxCpuPercent) => void save({ maxCpuPercent })}
          />
        }
      />
      <SettingsRow
        title="Maximum memory (MB)"
        description="Pause workers while the worker process is above this threshold."
        control={
          <NumberLimit
            label="Maximum memory (MB)"
            value={settings.maxMemoryMb}
            disabled={disabled}
            fallback={1024}
            onChange={(maxMemoryMb) => void save({ maxMemoryMb })}
          />
        }
      />
    </SettingsSection>
  );
}

const statusNames = {
  paused: "Paused",
  waiting: "Waiting for tasks",
  active: "Processing tasks",
  blocked: "Waiting",
  failed: "Failed",
} as const;

function NetworkMetric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-md bg-muted/50 px-2.5 py-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="mt-1 font-medium tabular-nums">{value}</dd>
    </div>
  );
}

function NetworkProfile({
  profile,
  settings,
  disabled,
  save,
}: {
  profile: WorkerProfileName;
  settings: WorkerSettings["profiles"][WorkerProfileName];
  disabled: boolean;
  save: (patch: Partial<WorkerSettings["profiles"][WorkerProfileName]>) => void;
}) {
  const name = profileNames[profile];
  return (
    <fieldset className="min-w-0 px-4 pb-3">
      <legend className="pt-3 text-sm font-medium">{name}</legend>
      <label className="my-2 flex items-center justify-between gap-2 text-sm text-muted-foreground">
        Allow background work
        <Switch
          checked={settings.enabled}
          aria-label={`Allow background work on ${name}`}
          disabled={disabled}
          onCheckedChange={(enabled) => save({ enabled })}
        />
      </label>
      <div className="grid gap-3 sm:grid-cols-2">
        <ProfileField title="Download limit (Mbps)">
          <NumberLimit
            label={`${name} download limit (Mbps)`}
            value={settings.downloadMbps}
            disabled={disabled}
            fallback={5}
            onChange={(downloadMbps) => save({ downloadMbps })}
          />
        </ProfileField>
        <ProfileField title="Upload limit (Mbps)">
          <NumberLimit
            label={`${name} upload limit (Mbps)`}
            value={settings.uploadMbps}
            disabled={disabled}
            fallback={2}
            onChange={(uploadMbps) => save({ uploadMbps })}
          />
        </ProfileField>
        <ProfileField title="Daily allowance (MB)">
          <NumberLimit
            label={`${name} daily allowance (MB)`}
            value={settings.dailyMb}
            disabled={disabled}
            fallback={1_000}
            onChange={(dailyMb) => save({ dailyMb })}
          />
        </ProfileField>
        <ProfileField title="Parallel workers">
          <div className="w-24">
            <NumericSetting
              key={settings.workers}
              label={`${name} parallel workers`}
              value={settings.workers}
              disabled={disabled}
              min={1}
              max={64}
              whole
              onChange={(workers) => save({ workers })}
            />
          </div>
        </ProfileField>
      </div>
    </fieldset>
  );
}

function ProfileField({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1">
      <p className="text-xs text-muted-foreground">{title}</p>
      {children}
    </div>
  );
}

function NumberLimit({
  label,
  value,
  fallback,
  disabled,
  onChange,
  min = 0.001,
  max = 1_000_000,
}: {
  label: string;
  value: number | null;
  fallback: number;
  disabled: boolean;
  onChange: (value: number | null) => void;
  min?: number;
  max?: number;
}) {
  return (
    <div className="flex items-center gap-2">
      {value === null ? null : (
        <div className="w-24">
          <NumericSetting
            key={value}
            label={label}
            value={value}
            disabled={disabled}
            min={min}
            max={max}
            onChange={onChange}
          />
        </div>
      )}
      <Button
        size="compact"
        variant={value === null ? "secondary" : "outline"}
        aria-label={`Unlimited ${label}`}
        aria-pressed={value === null}
        disabled={disabled}
        onClick={() => onChange(value === null ? fallback : null)}
      >
        Unlimited
      </Button>
    </div>
  );
}

function NumericSetting({
  label,
  value,
  disabled,
  min,
  max,
  whole = false,
  onChange,
}: {
  label: string;
  value: number;
  disabled: boolean;
  min: number;
  max: number;
  whole?: boolean;
  onChange: (value: number) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const number = draft === null ? value : Number(draft);
  const valid =
    draft === null ||
    (number !== null &&
      draft.trim() !== "" &&
      number >= min &&
      number <= max &&
      (!whole || Number.isInteger(number)));
  return (
    <Input
      nativeInput
      size="sm"
      type="number"
      aria-label={label}
      aria-invalid={!valid || undefined}
      min={min}
      max={max}
      step={whole ? 1 : "any"}
      value={draft ?? value}
      disabled={disabled}
      onChange={(event) => setDraft(event.currentTarget.value)}
      onBlur={() => {
        if (draft !== null && valid && number !== null && number !== value) onChange(number);
        setDraft(null);
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
      }}
    />
  );
}
