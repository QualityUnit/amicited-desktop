import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, describe, it } from "@effect/vitest";
import { CloudClient } from "@amicited/cloud-client";
import { DomainConnections } from "@amicited/cloud-client/domains";
import { LocalProjects } from "@amicited/cloud-client/projects";
import { ProjectId } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import type * as Scope from "effect/Scope";

import { addProject } from "../amicited/AddProject.ts";
import { configureDomain } from "../amicited/ConfigureDomain.ts";
import * as ServerConfig from "../config.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as RuntimeLayer from "../orchestration-v2/runtimeLayer.ts";
import * as SqlitePersistence from "../persistence/Sqlite.ts";
import * as ServerSettings from "../serverSettings.ts";
import * as SourceControlProviderRegistry from "../sourceControl/SourceControlProviderRegistry.ts";
import * as SourceControlRepositoryService from "../sourceControl/SourceControlRepositoryService.ts";
import {
  gitUnavailableModes,
  hideGit,
  layerGitReads,
} from "../testUtils/gitUnavailable.testkit.ts";
import * as WorkspacePaths from "../workspace/WorkspacePaths.ts";
import * as ManagedProjectFolders from "./ManagedProjectFolders.ts";
import * as ProjectEnrichmentService from "./ProjectEnrichmentService.ts";
import * as ProjectFaviconResolver from "./ProjectFaviconResolver.ts";
import * as ProjectService from "./ProjectService.ts";
import * as RepositoryIdentityResolver from "./RepositoryIdentityResolver.ts";
import * as T3ProjectFileLoader from "./T3ProjectFileLoader.ts";

const layerNode = Layer.merge(NodeServices.layer, NodeCrypto.layer);
const workspaceId = "test-workspace";

const layerForProjects = (baseDir: string) =>
  Layer.merge(
    ManagedProjectFolders.layer,
    SourceControlRepositoryService.layer.pipe(
      Layer.provide(
        Layer.mock(SourceControlProviderRegistry.SourceControlProviderRegistry)({
          resolveLink: () => undefined,
        }),
      ),
    ),
  ).pipe(
    Layer.provideMerge(RuntimeLayer.layerProjectService),
    Layer.provide(ProjectEnrichmentService.layer),
    Layer.provide(Layer.merge(RepositoryIdentityResolver.layer, ProjectFaviconResolver.layer)),
    Layer.provide(T3ProjectFileLoader.layer),
    Layer.provideMerge(WorkspacePaths.layer),
    Layer.provideMerge(layerGitReads),
    Layer.provide(SqlitePersistence.layerMemory),
    Layer.provide(ServerSettings.layerTest()),
    Layer.provide(ServerConfig.layerTest(baseDir, baseDir)),
    Layer.provideMerge(layerNode),
  );

const withProjects = <A, E>(
  mode: (typeof gitUnavailableModes)[number],
  body: Effect.Effect<
    A,
    E,
    | ManagedProjectFolders.ManagedProjectFolders
    | ProjectService.ProjectService
    | SourceControlRepositoryService.SourceControlRepositoryService
    | GitWorkflow.GitWorkflowService
    | WorkspacePaths.WorkspacePaths
    | Layer.Success<typeof layerNode>
    | Scope.Scope
  >,
) =>
  Effect.gen(function* () {
    yield* hideGit(mode);
    const fs = yield* FileSystem.FileSystem;
    const baseDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-projects-" });
    return yield* body.pipe(Effect.provide(layerForProjects(baseDir)));
  }).pipe(Effect.scoped, Effect.provide(layerNode));

const createCloudFixture = () => {
  const secrets = {
    read: async () => undefined,
    write: async () => {},
    clear: async () => {},
  };
  const cloud = new CloudClient({
    secrets,
    openExternal: async () => {
      throw new Error("Unexpected external navigation");
    },
  });
  const workspaceIds = () => [workspaceId];
  cloud.domains = new DomainConnections({
    read: async () => [],
    write: async () => {},
    secrets: () => secrets,
    legacy: secrets,
    client: () => cloud,
    changed: () => {},
    account: {
      resolveCloudDomain: async () => "cloud-domain",
      currentId: () => workspaceId,
      workspaceIds,
      client: () => cloud,
    },
  });
  cloud.projects = new LocalProjects({
    read: async () => [],
    write: async () => {},
    workspaces: () => ({ current: workspaceId, ids: workspaceIds() }),
  });
  return cloud;
};

const assertManagedProject = Effect.fn("test.assertManagedProject")(function* (
  projectId: string,
  title: string,
) {
  const projects = yield* ProjectService.ProjectService;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const project = Option.getOrThrow(yield* projects.getById(ProjectId.make(projectId)));
  assert.equal(project.title, title);
  assert.include(yield* fs.readFileString(path.join(project.workspaceRoot, "README.md")), title);
  assert.isFalse(yield* fs.exists(path.join(project.workspaceRoot, ".git")));
  return project.workspaceRoot;
});

describe.each(gitUnavailableModes)("Git unavailable (%s)", (mode) => {
  it.effect("creates a named project with a README and no repository", () =>
    withProjects(
      mode,
      Effect.gen(function* () {
        const folders = yield* ManagedProjectFolders.ManagedProjectFolders;
        const project = yield* folders.createNamedProject({ name: "Campaign Plan" });
        assert.equal(
          yield* assertManagedProject(project.projectId, "Campaign Plan"),
          project.workspaceRoot,
        );
        assert.isUndefined(project.commitError);
      }),
    ),
  );

  it.effect("configures a domain without a site folder", () =>
    withProjects(
      mode,
      Effect.gen(function* () {
        const domain = yield* configureDomain(
          { workspaceId, website: "https://example.com", brand: "Example", mode: "cloud" },
          createCloudFixture(),
          yield* ProjectService.ProjectService,
          yield* ManagedProjectFolders.ManagedProjectFolders,
        );
        assert.isNull(domain.siteFiles);
        assert.equal(domain.domainId, "cloud-domain");
        yield* assertManagedProject(domain.projectId, "example.com");
      }),
    ),
  );
});

it.effect("adds an AmICited project without choosing a folder", () =>
  withProjects(
    "missing binary",
    Effect.gen(function* () {
      const record = yield* addProject(
        { workspaceId, name: "Campaign Research" },
        createCloudFixture(),
        yield* ProjectService.ProjectService,
        yield* ManagedProjectFolders.ManagedProjectFolders,
      );
      assert.isNull(record.folder);
      assert.equal(record.workspaceId, workspaceId);
      yield* assertManagedProject(record.projectId, "Campaign Research");
    }),
  ),
);

it.effect("reports a non-repository for status when the macOS Git stub is on PATH", () =>
  withProjects(
    "macOS stub",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-status-" });
      const workflow = yield* GitWorkflow.GitWorkflowService;
      assert.isFalse((yield* workflow.localStatus({ cwd })).isRepo);
    }),
  ),
);

it.effect("explains that cloning needs Git instead of attempting a network request", () =>
  withProjects(
    "missing binary",
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cwd = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-clone-" });
      const repositories = yield* SourceControlRepositoryService.SourceControlRepositoryService;
      const error = yield* Effect.flip(
        repositories.cloneRepository({
          remoteUrl: "https://example.invalid/repository.git",
          destinationPath: path.join(cwd, "repository"),
        }),
      );
      assert.match(error.detail, /needs Git|requires Git/i);
    }),
  ),
);
