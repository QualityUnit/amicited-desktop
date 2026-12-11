// @effect-diagnostics nodeBuiltinImport:off -- Runs before the CLI's Effect runtime loads.
import { CLI_NAME } from "@amicited/identity";
import * as NodeModule from "node:module";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeSea from "node:sea";

export function enableCliCompileCache(): void {
  try {
    // AppImage paths change each launch; SEA has no separate modules to cache.
    if (process.env.APPIMAGE || NodeSea.isSea()) return;
    const cacheRoot =
      process.env.XDG_CACHE_HOME ||
      // The temp directory is per-user only on macOS and Windows; other Unixes share /tmp.
      // oxlint-disable-next-line t3code/no-global-process-runtime -- Runs before the CLI's Effect runtime loads.
      (process.platform === "darwin" || process.platform === "win32"
        ? NodeOS.tmpdir()
        : NodePath.join(NodeOS.homedir(), ".cache"));
    NodeModule.enableCompileCache(NodePath.join(cacheRoot, CLI_NAME, "compile-cache"));
  } catch {}
}
