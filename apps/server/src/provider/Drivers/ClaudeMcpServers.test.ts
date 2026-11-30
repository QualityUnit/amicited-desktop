import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { discoverClaudeMcpServerNames } from "./ClaudeMcpServers.ts";

it.layer(NodeServices.layer)("discoverClaudeMcpServerNames", (it) => {
  // The provider probe runs from the app's state dir, so project servers come from Claude's project list.
  it.effect("reads user, local and project servers of every Claude project", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-mcp-" });
      const configDir = path.join(tempDir, "claude-home");
      const project = path.join(tempDir, "project");
      const other = path.join(tempDir, "other");
      yield* fs.makeDirectory(configDir, { recursive: true });
      yield* fs.makeDirectory(project, { recursive: true });
      yield* fs.makeDirectory(other, { recursive: true });
      yield* fs.writeFileString(
        path.join(configDir, ".claude.json"),
        JSON.stringify({
          mcpServers: { github: { command: "gh-mcp" }, "amicited-local": { url: "x" } },
          projects: {
            [project]: { mcpServers: { "docs.local": { command: "docs" } } },
            [other]: { mcpServers: { elsewhere: { command: "x" } } },
            [path.join(tempDir, "deleted")]: {},
          },
        }),
      );
      yield* fs.writeFileString(
        path.join(project, ".mcp.json"),
        JSON.stringify({ mcpServers: { linear: { url: "https://mcp.linear.app" }, github: {} } }),
      );
      yield* fs.writeFileString(
        path.join(other, ".mcp.json"),
        JSON.stringify({ mcpServers: { "qa-echo": { command: "echo" } } }),
      );

      assert.deepEqual(
        yield* discoverClaudeMcpServerNames({ homePath: configDir }, configDir, {}),
        ["docs.local", "elsewhere", "github", "linear", "qa-echo"],
      );
    }),
  );

  it.effect("treats missing or malformed config as no servers", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const tempDir = yield* fs.makeTempDirectoryScoped({ prefix: "t3-claude-mcp-" });
      yield* fs.writeFileString(path.join(tempDir, ".claude.json"), "{not json");

      assert.deepEqual(
        yield* discoverClaudeMcpServerNames({ homePath: tempDir }, path.join(tempDir, "none"), {}),
        [],
      );
    }),
  );
});
