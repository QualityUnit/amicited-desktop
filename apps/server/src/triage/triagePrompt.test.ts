// @effect-diagnostics nodeBuiltinImport:off
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { assert, it } from "@effect/vitest";

import {
  buildTriageContext,
  buildTriageLaunchPrompt,
  type TriageContextInput,
  TRIAGE_PLAYBOOK,
} from "./triagePrompt.ts";

it("stays byte-identical to .github/triage/PLAYBOOK.md", () => {
  // Older releases fetch the repository playbook.
  const canonicalPath = NodePath.join(
    import.meta.dirname,
    "../../../../.github/triage/PLAYBOOK.md",
  );
  assert.equal(TRIAGE_PLAYBOOK, NodeFS.readFileSync(canonicalPath, "utf8"));
});

it("launch prompt stays a single argv-safe line naming the prompt file", () => {
  // Windows .cmd shims cannot carry multiline argv.
  const launch = buildTriageLaunchPrompt(String.raw`C:\Users\a b\.t3\userdata\triage\x\prompt.md`);
  assert.notInclude(launch, "\n");
  assert.include(launch, String.raw`C:\Users\a b\.t3\userdata\triage\x\prompt.md`);
  assert.isBelow(launch.length, 1_000);
});

it("takes instructions only from the bundled playbook and reports to AmICited support", () => {
  assert.notMatch(
    TRIAGE_PLAYBOOK,
    /pingdotgg|t3\.codes|T3 Code|newer playbook|raw\.githubusercontent/u,
  );
  assert.include(
    TRIAGE_PLAYBOOK,
    "https://github.com/QualityUnit/amicited-desktop <source-cache-dir>",
  );
  assert.include(TRIAGE_PLAYBOOK, "mailto:support@flowhunt.io");
  assert.notInclude(TRIAGE_PLAYBOOK, "gh issue create");
  // `amicited` is unclaimed on npm, so anything npm resolves for it may be a squatter's.
  assert.notMatch(TRIAGE_PLAYBOOK, /\b(?:npx|bunx|dlx|npm (?:i|install|exec)) amicited\b/u);
});

it("context file labels the CLI version as the CLI's, not the user's build", () => {
  const context = buildTriageContext({
    ...contextInput,
    entry: { kind: "cli", cliVersion: "0.0.42", launchedAs: "npx amicited triage" },
    server: "running (pid 42, http://127.0.0.1:3773, version 0.0.43-nightly.20260923.2173)",
  });
  assert.include(context, "- Repo: https://github.com/QualityUnit/amicited-desktop\n");
  assert.notInclude(context, "Installed version");
  assert.notInclude(context, "Release tag");
  assert.include(context, "- Triage CLI version: 0.0.42 (");
  assert.include(context, "version 0.0.43-nightly.20260923.2173");
  assert.notInclude(context, "runs inside AmICited");
});

it("in-app context warns the agent off its own server and points at the clone in progress", () => {
  const context = buildTriageContext({
    ...contextInput,
    entry: { kind: "app", client: "T3 Code Desktop version 0.1.1 on macos" },
    server: "running (pid 42, version 0.1.1); this session runs inside it",
    sourceClone: {
      _tag: "cloning",
      directory: "/home/u/.t3/source/abc123",
      ref: "v0.1.1",
      commit: "abc123",
      serverVersion: "0.1.1",
    },
  });
  assert.notInclude(context, "Triage CLI version");
  assert.include(context, "- Started from: T3 Code Desktop version 0.1.1 on macos (");
  assert.include(context, "## This session runs inside AmICited");
  assert.include(context, "/home/u/.t3/source/abc123  (v0.1.1, commit abc123)");
  assert.include(context, "Wait for it instead of\ncloning again.");
});

const contextInput = {
  generatedAt: "2026-09-24T00:00:00.000Z",
  os: "linux x64 (7.2.0)",
  nodeVersion: "v26.8.2",
  paths: {
    stateDir: "/home/u/.t3/userdata",
    dbPath: "/home/u/.t3/userdata/state.sqlite",
    settingsPath: "/home/u/.t3/userdata/settings.json",
    logsDir: "/home/u/.t3/userdata/logs",
    serviceLogPath: "/home/u/.t3/userdata/logs/boot-service.log",
    desktopBackendLogGlob: "/home/u/.t3/userdata/logs/server-child*.log*",
    serverTracePath: "/home/u/.t3/userdata/logs/server.trace.ndjson",
    providerEventLogPath: "/home/u/.t3/userdata/logs/provider/events.log",
    terminalLogsDir: "/home/u/.t3/userdata/logs/terminals",
    providerStatusCacheDir: "/home/u/.t3/caches",
    secretsDir: "/home/u/.t3/userdata/secrets",
    sourceCacheDir: "/home/u/.t3/source",
  },
} satisfies Omit<TriageContextInput, "entry" | "server">;
