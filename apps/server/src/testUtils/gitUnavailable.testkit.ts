import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import * as GitManager from "../git/GitManager.ts";
import * as GitWorkflow from "../git/GitWorkflowService.ts";
import * as ProcessRunner from "../processRunner.ts";
import * as GitVcsDriver from "../vcs/GitVcsDriver.ts";
import * as VcsDriverRegistry from "../vcs/VcsDriverRegistry.ts";
import * as VcsProcess from "../vcs/VcsProcess.ts";

export const gitUnavailableModes = ["missing binary", "macOS stub"] as const;

export const layerGitReads = GitWorkflow.layer.pipe(
  Layer.provide(Layer.mock(GitManager.GitManager)({})),
  Layer.provide(VcsDriverRegistry.layer),
  Layer.provideMerge(GitVcsDriver.layer),
  Layer.provide(VcsProcess.layer),
);

const xcrunError =
  "xcrun: error: invalid active developer path (/Library/Developer/CommandLineTools), missing xcrun at: /Library/Developer/CommandLineTools/usr/bin/xcrun";

export const hideGit = Effect.fn("test.hideGit")(
  function* (mode: (typeof gitUnavailableModes)[number]) {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const bin = yield* fs.makeTempDirectoryScoped({ prefix: "t3-nogit-bin-" });
    const windows = (yield* HostProcess.Platform) === "win32";
    if (mode === "macOS stub") {
      const executable = path.join(bin, windows ? "git.cmd" : "git");
      yield* fs.writeFileString(
        executable,
        windows
          ? `@echo off\r\n>&2 echo ${xcrunError.replaceAll("(", "^(").replaceAll(")", "^)")}\r\nexit /b 1\r\n`
          : `#!/bin/sh\nprintf '%s\\n' '${xcrunError}' >&2\nexit 1\n`,
      );
      if (!windows) yield* fs.chmod(executable, 0o755);
    }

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
    const probe = runner.run({ command: "git", args: ["--version"], cwd: bin });
    if (mode === "macOS stub") {
      const result = yield* probe;
      assert.equal(result.code, 1);
      assert.include(result.stderr, xcrunError);
    } else {
      const error = yield* Effect.flip(probe);
      if (error._tag !== "ProcessSpawnError") return yield* Effect.die(error);
      const cause = error.cause;
      assert.isTrue(PlatformError.isPlatformError(cause) && cause.reason._tag === "NotFound");
    }

    // Probe a separate VcsProcess instance so we don't warm the negative cache under test.
    yield* Effect.gen(function* () {
      const vcs = yield* VcsProcess.VcsProcess;
      const error = yield* Effect.flip(
        vcs.run({ operation: "test.hideGit", command: "git", args: ["--version"], cwd: bin }),
      );
      if (error._tag !== "VcsProcessSpawnError") return yield* Effect.die(error);
      const cause = error.cause;
      assert.isTrue(PlatformError.isPlatformError(cause) && cause.reason._tag === "NotFound");
    }).pipe(Effect.provide(VcsProcess.layer, { local: true }));
  },
  Effect.provide(ProcessRunner.layer.pipe(Layer.provideMerge(NodeServices.layer))),
);
