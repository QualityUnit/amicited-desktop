/* oxlint-disable shadcn/no-unknown-classes -- AmICited marketing styles own the choice tiles. */
import type { LocalProject } from "@amicited/cloud-client/projects";
import { useAtomValue } from "@effect/atom-react";
import { scopeProjectRef } from "@t3tools/client-runtime/environment";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import { ProjectId, type EnvironmentId } from "@t3tools/contracts";
import * as Cause from "effect/Cause";
import * as Option from "effect/Option";
import { ArrowLeft, FolderOpen, FolderPlus, Globe, MoreHorizontal } from "lucide-react";
import {
  useEffect,
  useEffectEvent,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
  type FormEvent,
} from "react";
import { useAmicitedAccount } from "./amicited/amicitedAccount";
import { SettingsRow, SettingsSection } from "./components/settings/settingsLayout";
import { SidebarProjectFolderHeader } from "./components/sidebar/SidebarProjectFolderHeader";
import { Button } from "./components/ui/button";
import {
  Dialog,
  DialogFooter,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "./components/ui/dialog";
import { Input } from "./components/ui/input";
import { Label } from "./components/ui/label";
import { Menu, MenuItem, MenuPopup, MenuTrigger } from "./components/ui/menu";
import { toastManager } from "./components/ui/toast";
import { Tooltip, TooltipPopup, TooltipTrigger } from "./components/ui/tooltip";
import { connectionAtomRuntime } from "./connection/runtime";
import { useNewThreadHandler } from "./hooks/useHandleNewThread";
import { createLocalApi } from "./localApi";
import { displayFolder, useDesktopFolderBackend } from "./marketingDomains";
import {
  emptyLocalProjects,
  localProjectCache,
  publishLocalProjects,
  subscribe,
} from "./marketingDomainStore";
import { useEnvironment, usePrimaryEnvironmentId } from "./state/environments";
import { useProject, useProjects } from "./state/entities";
import { projectEnvironment } from "./state/projects";
import { useAtomCommand } from "./state/use-atom-command";
import { useOrchestrationCommand } from "./state/use-orchestration-command";

const listCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.projects.list",
  label: "projects:list",
});
const addCommand = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.projects.add",
  label: "projects:add",
});

/** Marketer projects with no website in the current AmICited workspace. */
export function useLocalProjects(destination?: EnvironmentId | null) {
  const primary = usePrimaryEnvironmentId();
  const environmentId = destination ?? primary;
  const read = useAtomCommand(listCommand);
  const phase = useEnvironment(environmentId)?.connection.phase;
  const rows = useSyncExternalStore(subscribe, () =>
    environmentId
      ? (localProjectCache.get(environmentId) ?? emptyLocalProjects)
      : emptyLocalProjects,
  );
  const refresh = useEffectEvent(async () => {
    if (!environmentId) return;
    const result = await read({ environmentId, input: undefined });
    if (result._tag === "Success") publishLocalProjects(environmentId, result.value);
  });
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- The project list lives on the connected environment.
  useEffect(() => {
    if (environmentId && phase === "connected") void refresh();
  }, [environmentId, phase]);
  return { rows, environmentId, refresh };
}

const folderName = (path: string) => path.split(/[\\/]/).filter(Boolean).at(-1) ?? "";

const choices = [
  {
    id: "domain",
    title: "Domain",
    detail: "A website to audit and track in AI answers",
    Icon: Globe,
  },
  {
    id: "project",
    title: "Project",
    detail: "Chats in a folder, with no website connected",
    Icon: FolderPlus,
  },
] as const;

/** Adds a project; given `onChooseDomain`, it first asks whether to add a domain or a project. */
export function NewProjectDialog({
  open,
  onOpenChange,
  destination,
  onChooseDomain,
}: {
  open: boolean;
  onOpenChange(open: boolean): void;
  destination?: EnvironmentId | null | undefined;
  onChooseDomain?: () => void;
}) {
  const [choosing, setChoosing] = useState(true);
  const choiceId = useId();
  const { current, environmentId } = useAmicitedAccount(destination);
  const { refresh } = useLocalProjects(environmentId);
  const desktopBackend = useDesktopFolderBackend(environmentId);
  const add = useAtomCommand(addCommand);
  const canAdd = useAtomValue(addCommand.permissionAtom(environmentId));
  const newThread = useNewThreadHandler();
  const nameId = useId();
  const [name, setName] = useState("");
  const [nameEdited, setNameEdited] = useState(false);
  const [folder, setFolder] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const pickVersion = useRef(0);
  const reset = () => {
    pickVersion.current++;
    setChoosing(true);
    setName("");
    setNameEdited(false);
    setFolder("");
    setError("");
  };
  const close = (value: boolean) => {
    if (busy) return;
    if (!value) reset();
    onOpenChange(value);
  };
  const chooseFolder = (path: string) => {
    setFolder(path);
    if (!nameEdited) setName(folderName(path));
  };
  const ready = Boolean(
    environmentId && current && !current.sessionEnded && canAdd && name.trim() && !busy,
  );
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!ready || !environmentId || !current) return;
    setBusy(true);
    setError("");
    void (async () => {
      const result = await add({
        environmentId,
        input: { workspaceId: current.id, name: name.trim(), folder: folder.trim() || null },
      });
      if (result._tag !== "Success") {
        const failure = Option.getOrNull(Cause.findErrorOption(result.cause));
        setError(
          failure && "message" in failure
            ? failure.message
            : "Could not add this project. Please try again.",
        );
        return;
      }
      await refresh();
      onOpenChange(false);
      reset();
      await newThread(scopeProjectRef(environmentId, ProjectId.make(result.value.projectId)));
    })()
      .catch(() => setError("Could not add this project. Please try again."))
      .finally(() => setBusy(false));
  };
  if (onChooseDomain && choosing)
    return (
      <Dialog open={open} onOpenChange={close}>
        <DialogPopup aria-label="Add a domain or project" className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Add a domain or project</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <div className="am-source-grid am-choice-grid">
              {choices.map(({ id, title, detail, Icon }) => (
                <button
                  key={id}
                  type="button"
                  className="am-cms-tile"
                  aria-labelledby={`${choiceId}-${id}-title`}
                  aria-describedby={`${choiceId}-${id}`}
                  onClick={() => {
                    if (id === "project") {
                      setChoosing(false);
                      return;
                    }
                    close(false);
                    onChooseDomain();
                  }}
                >
                  <Icon aria-hidden="true" className="size-5" />
                  <span id={`${choiceId}-${id}-title`} className="text-sm font-medium">
                    {title}
                  </span>
                  <small id={`${choiceId}-${id}`}>{detail}</small>
                </button>
              ))}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
          </DialogFooter>
        </DialogPopup>
      </Dialog>
    );
  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogPopup aria-label="New project" className="max-w-lg">
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={submit}>
          <DialogHeader>
            <div className="flex items-center gap-2">
              {onChooseDomain && (
                <Tooltip>
                  <TooltipTrigger
                    render={
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label="Back"
                        disabled={busy}
                        onClick={() => setChoosing(true)}
                      />
                    }
                  >
                    <ArrowLeft aria-hidden="true" />
                  </TooltipTrigger>
                  <TooltipPopup>Back</TooltipPopup>
                </Tooltip>
              )}
              <DialogTitle>New project</DialogTitle>
            </div>
            <p className="text-sm text-muted-foreground">
              Chat without connecting a website. Add a domain later if you need one.
            </p>
          </DialogHeader>
          <DialogPanel>
            <div className="flex flex-col gap-4">
              <div className="grid gap-1.5">
                <Label htmlFor={nameId}>Name</Label>
                <Input
                  id={nameId}
                  required
                  autoFocus
                  disabled={busy}
                  value={name}
                  placeholder="Q3 campaign"
                  onChange={(event) => {
                    setNameEdited(true);
                    setName(event.target.value);
                  }}
                />
              </div>
              <fieldset className="grid min-w-0 gap-1.5">
                <legend className="mb-1.5 text-sm font-medium">Location (optional)</legend>
                {desktopBackend !== null ? (
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">
                      {folder ? (
                        <code className="text-xs select-text">{displayFolder(folder)}</code>
                      ) : (
                        "A new folder is created for you"
                      )}
                    </span>
                    {folder && (
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={busy}
                        onClick={() => {
                          pickVersion.current++;
                          setFolder("");
                        }}
                      >
                        Clear
                      </Button>
                    )}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={busy}
                      onClick={() => {
                        const version = ++pickVersion.current;
                        void createLocalApi()
                          .dialogs.pickFolder({ targetEnvironmentId: desktopBackend })
                          .then((path) => {
                            if (path && version === pickVersion.current) chooseFolder(path);
                          })
                          .catch(() => setError("Could not open the folder picker."));
                      }}
                    >
                      <FolderOpen aria-hidden="true" />
                      {folder ? "Change folder" : "Choose folder"}
                    </Button>
                  </div>
                ) : (
                  <Input
                    aria-label="Folder path"
                    disabled={busy}
                    placeholder="Leave empty to create a new folder"
                    value={folder}
                    onChange={(event) => chooseFolder(event.target.value)}
                  />
                )}
              </fieldset>
              {error && <p role="alert">{error}</p>}
            </div>
          </DialogPanel>
          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => close(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={!ready}>
              {busy ? "Adding…" : "Add project"}
            </Button>
          </DialogFooter>
        </form>
      </DialogPopup>
    </Dialog>
  );
}

function LocalProjectActions({
  project: local,
  destination,
}: {
  project: LocalProject;
  destination: EnvironmentId;
}) {
  const project = useProject(scopeProjectRef(destination, ProjectId.make(local.projectId)));
  const update = useOrchestrationCommand(projectEnvironment.update);
  const remove = useOrchestrationCommand(projectEnvironment.delete);
  const { refresh } = useLocalProjects(destination);
  const [renaming, setRenaming] = useState(false);
  const [title, setTitle] = useState("");
  if (!project) return null;
  return (
    <>
      <Menu>
        <MenuTrigger
          aria-label={`Project actions for ${project.title}`}
          render={<Button variant="ghost" size="icon-xs" />}
        >
          <MoreHorizontal />
        </MenuTrigger>
        <MenuPopup>
          <MenuItem
            onClick={() => {
              setTitle(project.title);
              setRenaming(true);
            }}
          >
            Rename project
          </MenuItem>
          <MenuItem
            onClick={() =>
              void update({
                environmentId: destination,
                input: { projectId: project.id, archived: !project.archivedAt },
              })
            }
          >
            {project.archivedAt ? "Restore project" : "Archive project"}
          </MenuItem>
          <MenuItem
            variant="destructive"
            onClick={() => {
              void (async () => {
                if (
                  !(await createLocalApi().dialogs.confirm(
                    `Remove ${project.title} and its chats? Files in its folder are kept.`,
                    { variant: "destructive", confirmLabel: "Remove project" },
                  ))
                )
                  return;
                const result = await remove({
                  environmentId: destination,
                  input: { projectId: project.id, force: true },
                });
                if (result._tag !== "Success")
                  toastManager.add({ type: "error", title: "Could not remove this project" });
                else await refresh();
              })();
            }}
          >
            Remove project
          </MenuItem>
        </MenuPopup>
      </Menu>
      <Dialog open={renaming} onOpenChange={setRenaming}>
        <DialogPopup>
          <DialogHeader>
            <DialogTitle>Rename project</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <form
              onSubmit={(event) => {
                event.preventDefault();
                void update({
                  environmentId: destination,
                  input: { projectId: project.id, title: title.trim() },
                }).then((result) => {
                  if (result._tag === "Success") setRenaming(false);
                });
              }}
            >
              <Input
                aria-label="Project name"
                value={title}
                onChange={(event) => setTitle(event.target.value)}
                required
              />
              <Button type="submit">Save</Button>
            </form>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </>
  );
}

export function LocalProjectFolderHeader({
  project,
  destination,
  ...props
}: ComponentProps<typeof SidebarProjectFolderHeader> & {
  project: LocalProject;
  destination: EnvironmentId;
}) {
  return (
    <SidebarProjectFolderHeader
      {...props}
      newThreadLabel="New chat"
      keepChevron
      pinNewThread
      emphasizeName
      actions={<LocalProjectActions project={project} destination={destination} />}
    />
  );
}

export function LocalProjectsSettings({ onAdd }: { onAdd(): void }) {
  const { rows, environmentId } = useLocalProjects();
  const projects = useProjects();
  const shown = rows.flatMap((row) => {
    const project = projects.find(
      (candidate) => candidate.id === row.projectId && candidate.environmentId === environmentId,
    );
    return project ? [{ row, project }] : [];
  });
  return (
    <SettingsSection
      title="Projects"
      headerAction={
        <Button size="xs" variant="outline" onClick={onAdd}>
          Add project
        </Button>
      }
    >
      {shown.length === 0 && (
        <SettingsRow
          title="No projects yet"
          description="Add a project to chat without connecting a website."
        />
      )}
      {shown.map(({ row, project }) => (
        <SettingsRow
          key={row.projectId}
          title={project.title}
          description={[
            row.folder ? displayFolder(row.folder) : "Folder created for you",
            project.archivedAt ? "Archived" : "",
          ]
            .filter(Boolean)
            .join(" · ")}
          control={
            environmentId ? <LocalProjectActions project={row} destination={environmentId} /> : null
          }
        />
      ))}
    </SettingsSection>
  );
}
