import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

// Any job on main can write the Actions cache that release runs read, so a
// release run must never restore one: a poisoned entry would ship signed.
const noCacheEnv = /^env:\n(?: {2}.*\n)*? {2}T3CODE_NO_ACTIONS_CACHE: "true"$/m;
const cacheGuard = "env.T3CODE_NO_ACTIONS_CACHE != 'true'";

it.layer(NodeServices.layer)("release workflows and the Actions cache", (it) => {
  it.effect("release runs restore no Actions cache entries", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const repo = yield* path.fromFileUrl(new URL("..", import.meta.url));
      const read = (file: string) => fs.readFileString(path.join(repo, file));

      const release = yield* read(".github/workflows/release.yml");
      const called = [...release.matchAll(/uses: \.\/(\.github\/workflows\/[\w-]+\.yml)/g)].map(
        (match) => match[1]!,
      );
      assert.include(called, ".github/workflows/release-desktop.yml");
      // Preflight refuses build refs whose setup-ci-deps predates the opt-out.
      assert.include(release, `grep -qF "${cacheGuard}"`);

      for (const file of [".github/workflows/release.yml", ...new Set(called)]) {
        const workflow = yield* read(file);
        assert.notMatch(workflow, /uses: actions\/cache/, file);
        if (workflow.includes("uses: ./.github/actions/setup-ci-deps")) {
          assert.match(workflow, noCacheEnv, file);
        }
      }

      const setup = yield* read(".github/actions/setup-ci-deps/action.yml");
      const cacheSteps = setup
        .split(/^ {4}- /m)
        .filter((step) => /uses: actions\/cache/.test(step));
      assert.isAbove(cacheSteps.length, 0);
      for (const step of cacheSteps) {
        assert.include(step, cacheGuard, step);
      }
    }),
  );
});
