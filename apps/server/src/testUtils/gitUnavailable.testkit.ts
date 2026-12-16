import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as PlatformError from "effect/PlatformError";

import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

export const layerGitReads = GitWorkflow.layer.pipe(
  Layer.provide(Layer.mock(GitManager.GitManager)({})),
  Layer.provide(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provide(VcsProcess.layer),
);

/** Points this worker's PATH at an empty folder, so spawning `git` really fails, then restores it. */
export const hideGit = Effect.fn("test.hideGit")(
  function* () {
    const fs = yield* FileSystem.FileSystem;
    const bin = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-bin-" });
    // Node's spawner inherits process.env, and the macOS resolver keys its cache by PATH.
    const environment = yield* HostProcess.Environment;
    yield* Effect.acquireRelease(
      Effect.sync(() => {
        const previous = environment.PATH;
        environment.PATH = bin;
        return previous;
      }),
      (previous) =>
        Effect.sync(() => {
          if (previous === undefined) delete environment.PATH;
          else environment.PATH = previous;
        }),
    );

    const runner = yield* ProcessRunner.ProcessRunner;
    const error = yield* Effect.flip(runner.run({ command: "git", args: ["--version"], cwd: bin }));
    if (error._tag !== "ProcessSpawnError") return yield* Effect.die(error);
    const cause = error.cause;
    assert.isTrue(PlatformError.isPlatformError(cause) && cause.reason._tag === "NotFound");
  },
  Effect.provide(ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer))),
);
