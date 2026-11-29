import { CloudDomainError } from "@amicited/cloud-client/domains";
import { DomainFailure, type ConfigureDomain } from "@amicited/cloud-client/rpc";
import { CommandId, ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Option from "effect/Option";
import type { ManagedProjectFolders } from "../project/ManagedProjectFolders.ts";
import type { ProjectService } from "../project/ProjectService.ts";
import { WorkspacePaths } from "../workspace/WorkspacePaths.ts";
import type { AmicitedCloud } from "./Cloud.ts";

export const configureDomain = Effect.fn("AmicitedCloud.configureDomain")(function* (
  input: typeof ConfigureDomain.Type,
  cloud: AmicitedCloud["Service"],
  projects: ProjectService["Service"],
  managedFolders: ManagedProjectFolders["Service"],
) {
  const workspacePaths = yield* WorkspacePaths;
  const random = yield* SecureRandom.SecureRandom;
  const context = yield* Effect.context<never>();
  const run = Effect.runPromiseWith(context);
  const siteFiles = input.siteFiles
    ? yield* workspacePaths.normalizeWorkspaceRoot(input.siteFiles).pipe(
        Effect.mapError(
          () =>
            new DomainFailure({
              message: "Could not read this folder. Check the path and try again.",
            }),
        ),
      )
    : null;
  return yield* Effect.tryPromise({
    try: async () => {
      if (!cloud.domains) throw new Error("Domains unavailable");
      return cloud.domains.configure({ ...input, siteFiles }, async (hostname, path, copiedId) => {
        if (!path) {
          const project = await run(managedFolders.createNamedProject({ name: hostname }));
          return { projectId: project.projectId, siteFiles: null };
        }
        const existing = await run(projects.getByWorkspaceRoot(path));
        if (Option.isSome(existing)) {
          if (copiedId !== undefined && existing.value.id !== copiedId)
            throw new CloudDomainError("The copied project no longer matches this folder.");
          return { projectId: existing.value.id, siteFiles: path };
        }
        if (copiedId !== undefined)
          throw new CloudDomainError(
            "The copied project no longer exists. Choose its folder to continue.",
          );
        const projectId = ProjectId.make(await run(random.uuidV4()));
        const project = await run(
          projects.create({
            projectId,
            commandId: CommandId.make(`domain-folder:${projectId}`),
            title: hostname,
            workspaceRoot: path,
          }),
        );
        return { projectId: project.id, siteFiles: project.workspaceRoot };
      });
    },
    catch: (error) =>
      new DomainFailure({
        message:
          error instanceof CloudDomainError
            ? error.message
            : "Could not save this domain. Check the website and site folder and try again.",
      }),
  });
});
