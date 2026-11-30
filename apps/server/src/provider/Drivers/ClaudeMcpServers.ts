import { MCP_SERVER_KEY } from "@amicited/identity";
import type { ClaudeSettings } from "@t3tools/contracts";
import * as HostProcess from "@t3tools/shared/HostProcess";
import { fromLenientJson } from "@t3tools/shared/schemaJson";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";

import { resolveClaudeConfigDirPath } from "./ClaudeSkills.ts";

const ServerNames = Schema.optional(Schema.Record(Schema.String, Schema.Unknown));
const decodeConfig = Schema.decodeUnknownEffect(
  fromLenientJson(
    Schema.Struct({
      mcpServers: ServerNames,
      projects: Schema.optional(
        Schema.Record(Schema.String, Schema.Struct({ mcpServers: ServerNames })),
      ),
    }),
  ),
);

/**
 * Names from Claude's user, local and project MCP scopes across every project Claude has run in,
 * read from disk: the probe runs outside any project, and starting servers would run them all.
 */
export const discoverClaudeMcpServerNames = Effect.fn("discoverClaudeMcpServerNames")(function* (
  config: Pick<ClaudeSettings, "homePath">,
  cwd: string | undefined,
  environment: NodeJS.ProcessEnv,
): Effect.fn.Return<ReadonlyArray<string>, never, FileSystem.FileSystem | Path.Path> {
  const fileSystem = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const home = yield* HostProcess.HomeDirectory;
  const configDir = yield* resolveClaudeConfigDirPath(config, environment, cwd);
  // Claude keeps `.claude.json` beside the default `~/.claude`, and inside a custom config dir.
  const globalConfig =
    configDir === path.join(home, ".claude")
      ? path.join(home, ".claude.json")
      : path.join(configDir, ".claude.json");
  const read = (file: string) =>
    fileSystem.readFileString(file).pipe(
      Effect.flatMap(decodeConfig),
      Effect.orElseSucceed(() => undefined),
    );
  const global = yield* read(globalConfig);
  const projects = Object.entries(global?.projects ?? {});
  const projectRoots = new Set([...projects.map(([root]) => root), ...(cwd ? [cwd] : [])]);
  const projectFiles = yield* Effect.forEach(
    projectRoots,
    (root) => read(path.join(root, ".mcp.json")),
    { concurrency: 8 },
  );
  const names = new Set([
    ...Object.keys(global?.mcpServers ?? {}),
    ...projects.flatMap(([, project]) => Object.keys(project.mcpServers ?? {})),
    ...projectFiles.flatMap((file) => Object.keys(file?.mcpServers ?? {})),
  ]);
  names.delete(MCP_SERVER_KEY);
  return [...names].filter((name) => name.trim() !== "").sort();
});
