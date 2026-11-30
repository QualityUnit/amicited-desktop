// @effect-diagnostics nodeBuiltinImport:off - This test inspects repository source files directly.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { expect, it } from "vite-plus/test";

const allowlist = {
  "apps/desktop/scripts/electron-launcher.mjs": "Forwards the mapped marker and environment.",
  "apps/server/scripts/cli.ts": "Sets the executable packing flags for the child vp pack.",
  "scripts/amicited/settings-screenshots.ts": "Strips inherited T3 Code settings from the child.",
  "scripts/npm-launcher/amicited.mjs": "Inlines the runtime mapping to ship without dependencies.",
  "scripts/prepare-server-compile-cache.cjs": "Isolates the packaged helper with a temporary home.",
  "scripts/profile-startup.mjs": "Reads the AmICited variable first.",
  "scripts/render-metrics.ts": "Sets the report directory for the child's Vite config.",
  "scripts/setup-worktree.ts": "Reads the project root supplied by the host T3 Code setup action.",
};

it("maps AmICited variables at entry points that mention T3CODE_", () => {
  const root = NodePath.resolve(import.meta.dirname, "../..");
  const files = NodeFS.globSync(
    [
      "vite.config.ts",
      "{apps,packages}/*/vite.config.ts",
      "scripts/*.{ts,mts,mjs,cjs}",
      "scripts/amicited/*.{ts,mts,mjs,cjs}",
      "scripts/npm-launcher/*.mjs",
      "apps/*/scripts/**/*.{ts,mts,mjs,cjs}",
    ],
    { cwd: root, exclude: ["**/*.test.*", "scripts/lib/**"] },
  );
  const usesUpstreamEnv = new Set<string>();
  const missingMapping = [];

  for (const file of files) {
    const path = file.split(NodePath.sep).join("/");
    const source = NodeFS.readFileSync(NodePath.join(root, file), "utf8");
    if (!source.includes("T3CODE_")) continue;
    usesUpstreamEnv.add(path);
    if (
      !Object.hasOwn(allowlist, path) &&
      !/^[ \t]*(?:if \(import\.meta\.main\)\s+)?(?:applyAmicitedEnv|overlayAmicitedEnv)\s*\(/m.test(
        source,
      )
    ) {
      missingMapping.push(path);
    }
  }

  expect(
    missingMapping.sort(),
    "Call overlayAmicitedEnv() from @amicited/identity/env before reading T3CODE_* or allowlist the entry point with a reason.",
  ).toEqual([]);
  expect(
    Object.keys(allowlist).filter((path) => !usesUpstreamEnv.has(path)),
    "Remove stale entries from the T3CODE_* allowlist.",
  ).toEqual([]);
});
