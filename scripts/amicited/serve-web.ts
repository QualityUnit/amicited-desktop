// @effect-diagnostics nodeBuiltinImport:off - Standalone Vite process resolves its owning workspace and working directory.
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import { applyAmicitedEnv } from "@amicited/identity/env";
// Vite's proxy reads T3CODE_PORT and T3CODE_SINGLE_ORIGIN_DEV; the harness sets AMICITED_*.
applyAmicitedEnv();
const requireWeb = NodeModule.createRequire(
  NodePath.resolve(import.meta.dirname, "../../apps/web/package.json"),
);
process.chdir(NodePath.resolve(import.meta.dirname, "../../apps/web"));
const { createServer } = await import(requireWeb.resolve("vite"));
const server = await createServer({
  server: { host: "127.0.0.1", port: Number(process.env.PORT), strictPort: true },
});
await server.listen();
server.printUrls();
process.once("SIGTERM", () => {
  void server.close().then(() => process.exit());
});
