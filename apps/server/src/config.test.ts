import * as HostProcess from "@t3tools/shared/HostProcess";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { deriveServerPaths, ensureServerDirectories } from "./config.ts";

it.effect.skipIf(HostProcess.Platform.defaultValue() === "win32")(
  "creates private state and repairs existing worktree and cache permissions",
  () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const root = yield* fs.makeTempDirectoryScoped();
      const paths = yield* deriveServerPaths(root, undefined);
      yield* ensureServerDirectories(paths);
      yield* fs.chmod(paths.worktreesDir, 0o755);
      yield* fs.chmod(paths.providerStatusCacheDir, 0o755);
      yield* ensureServerDirectories(paths);
      for (const dir of [
        paths.stateDir,
        paths.providerLogsDir,
        paths.worktreesDir,
        paths.providerStatusCacheDir,
      ]) {
        assert.strictEqual((yield* fs.stat(dir)).mode & 0o777, 0o700);
      }
    }).pipe(Effect.scoped, Effect.provide(NodeServices.layer)),
);
