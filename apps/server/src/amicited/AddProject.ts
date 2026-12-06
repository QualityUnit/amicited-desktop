import { domainByProject } from "@amicited/cloud-client/domainModel";
import { DomainFailure } from "@amicited/cloud-client/rpc";
import { CommandId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import type { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import type { ProjectService } from "../project/ProjectService.ts";
import { WorkspacePaths } from "../workspace/WorkspacePaths.ts";
import type { AmicitedCloud } from "./Cloud.ts";
import { logSetupFailure, SetupRequestError } from "./logSetupFailure.ts";

/** Adds a marketer project with no website, in a chosen folder or a new managed one. */
export const addProject = Effect.fn("AmicitedCloud.addProject")(function* (
  input: { workspaceId: string; name: string; folder?: string | null | undefined },
  cloud: AmicitedCloud["Service"],
  projects: ProjectService["Service"],
  managedFolders: ManagedProjectFolders["Service"],
) {
  const name = input.name.trim();
  if (!name) return yield* new DomainFailure({ message: "Enter a project name." });
  const registry = cloud.projects;
  if (!registry) return yield* new DomainFailure({ message: "Projects are unavailable." });
  if (cloud.account && !cloud.account.workspaceIds().includes(input.workspaceId))
    return yield* new DomainFailure({
      message: "This workspace is no longer available. Reopen the project form.",
    });
  const failure = (message: string) => (error: unknown) =>
    logSetupFailure(message, error).pipe(Effect.andThen(new DomainFailure({ message })));
  if (!input.folder) {
    const created = yield* managedFolders
      .createNamedProject({ name })
      .pipe(Effect.catch(failure("Could not create this project. Please try again.")));
    return yield* Effect.tryPromise({
      try: () => registry.register(created.projectId, null, input.workspaceId),
      catch: (cause) => new SetupRequestError({ cause }),
    }).pipe(Effect.catch(failure("Could not save this project. Please try again.")));
  }
  const workspacePaths = yield* WorkspacePaths;
  const folder = yield* workspacePaths
    .normalizeWorkspaceRoot(input.folder)
    .pipe(Effect.catch(failure("Could not read this folder. Check the path and try again.")));
  const existing = yield* projects
    .getByWorkspaceRoot(folder)
    .pipe(Effect.catch(failure("Could not read this folder. Please try again.")));
  const domains = yield* Effect.tryPromise({
    try: () => cloud.domains?.metadata() ?? Promise.resolve([]),
    catch: (cause) => new SetupRequestError({ cause }),
  }).pipe(Effect.catch(failure("Could not read your domains. Please try again.")));
  if (
    domains.some(
      (domain) =>
        domain.siteFiles === folder ||
        domain.chatProjects?.some((project) => project.siteFiles === folder),
    ) ||
    (Option.isSome(existing) && domainByProject(domains, existing.value.id))
  )
    return yield* new DomainFailure({ message: "This folder already belongs to a domain." });
  let projectId: ProjectId;
  if (Option.isSome(existing)) projectId = existing.value.id;
  else {
    const random = yield* SecureRandom.SecureRandom;
    const id = ProjectId.make(yield* random.uuidV4());
    const project = yield* projects
      .create({
        projectId: id,
        commandId: CommandId.make(`amicited-project:${id}`),
        title: name,
        workspaceRoot: folder,
      })
      .pipe(Effect.catch(failure("Could not create this project. Please try again.")));
    projectId = project.id;
  }
  return yield* Effect.tryPromise({
    try: () => registry.register(projectId, folder, input.workspaceId),
    catch: (cause) => new SetupRequestError({ cause }),
  }).pipe(
    Effect.catch(({ cause }) =>
      cause instanceof Error && /another workspace/.test(cause.message)
        ? Effect.fail(
            new DomainFailure({
              message: "This folder is already a project in another workspace.",
            }),
          )
        : failure("Could not save this project. Please try again.")(cause),
    ),
  );
});
