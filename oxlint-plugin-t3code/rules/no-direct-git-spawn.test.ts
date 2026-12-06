import { assert, describe } from "@effect/vitest";

import { createOxlintRuleHarness } from "../test/utils.ts";

const name = "t3code/no-direct-git-spawn";
const rule = createOxlintRuleHarness(name);

const directGitSpawn = `
  import * as NodeChildProcess from "node:child_process";
  NodeChildProcess.spawn("git", ["status"]);
`;

describe(name, () => {
  rule.invalid(
    "reports direct Node subprocess calls, their import aliases, and promisified calls",
    `
      import * as NodeChildProcess from "node:child_process";
      import { exec as shell, execFile as launch } from "child_process";
      import * as NodeUtil from "node:util";
      NodeChildProcess.spawn("git", ["status"]);
      NodeChildProcess.spawnSync("/usr/bin/git", ["status"]);
      NodeChildProcess.execSync("git status");
      NodeChildProcess.execFileSync("git.exe", ["status"]);
      shell("git status");
      launch("git", ["status"]);
      NodeUtil.promisify(launch)("git", ["status"]);
    `,
    (output) => assert.lengthOf([...output.matchAll(/Run Git through VcsProcess instead\./g)], 7),
  );

  rule.invalid(
    "reports an Effect ChildProcess command",
    `
      import { ChildProcess as Child } from "effect/process";
      Child.make(\`git\`, ["status"]);
    `,
  );

  rule.invalid(
    "reports commands sent to the low-level ProcessRunner through different bindings",
    `
      import * as Runner from "../processRunner.ts";
      import { ProcessRunner as Process } from "../processRunner.ts";
      import * as Effect from "effect/Effect";
      Effect.gen(function* () {
        const service = yield* Runner.ProcessRunner;
        yield* service.run({ command: "git", args: ["status"] });
      });
      Process.use((runner) => runner.run({ command: "git", args: ["status"] }));
      Process.pipe(Effect.flatMap((runner) => runner.run({ command: "git", args: [] })));
    `,
    (output) => assert.lengthOf([...output.matchAll(/Run Git through VcsProcess instead\./g)], 3),
  );

  rule.valid(
    "allows VcsProcess, SourceControlHost adapters, and unrelated commands",
    `
      import * as NodeChildProcess from "node:child_process";
      import * as Vcs from "../vcs/VcsProcess.ts";
      import * as Runner from "../processRunner.ts";
      import * as Effect from "effect/Effect";
      import { SourceControlHost } from "@t3tools/source-control-core/server/SourceControlHost";
      Effect.gen(function* () {
        const processes = yield* Vcs.VcsProcess;
        const raw = yield* Runner.ProcessRunner;
        const host = yield* SourceControlHost;
        yield* processes.run({ command: "git" });
        yield* host.process.run({ command: "git" });
        yield* raw.run({ command: "rg", args: ["git"] });
      });
      NodeChildProcess.exec("echo git");
    `,
  );

  createOxlintRuleHarness(name, { filename: "apps/server/src/vcs/VcsProcess.ts" }).valid(
    "allows the designated VCS layer",
    directGitSpawn,
  );

  createOxlintRuleHarness(name, { filename: "project/Workspace.testkit.ts" }).valid(
    "allows test fixtures",
    directGitSpawn,
  );

  createOxlintRuleHarness(name, { filename: "project/Workspace.nogit.test.ts" }).valid(
    "allows tests",
    directGitSpawn,
  );

  createOxlintRuleHarness(name, {
    filename: "packages/provider-testing/src/replayWorkspace.ts",
  }).valid("allows published test helpers", directGitSpawn);

  createOxlintRuleHarness(name, { filename: "scripts/release.ts" }).valid(
    "allows tooling scripts",
    directGitSpawn,
  );
});
