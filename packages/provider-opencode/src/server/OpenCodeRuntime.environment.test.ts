import type { OpencodeClient } from "@opencode-ai/sdk/v2";
import * as NodeServices from "@effect/platform-node/NodeServices";
import { it as effectIt } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import { describe, expect, it } from "vite-plus/test";

import * as OpenCodeRuntime from "./OpenCodeRuntime.ts";
import * as OpenCodeServerLedger from "./OpenCodeServerLedger.ts";

describe("resolveOpenCodeServerPassword", () => {
  it("uses the settings password when local settings and environment differ", () => {
    expect(
      OpenCodeRuntime.resolveOpenCodeServerPassword(
        {
          external: false,
          serverPassword: "settings-password",
          environment: { OPENCODE_SERVER_PASSWORD: "environment-password" },
        },
        {},
      ),
    ).toBe("settings-password");
  });

  it("does not send an inherited local password to an external server", () => {
    expect(
      OpenCodeRuntime.resolveOpenCodeServerPassword(
        { external: true, environment: { OPENCODE_SERVER_PASSWORD: "local-secret" } },
        { OPENCODE_SERVER_PASSWORD: "inherited-secret" },
      ),
    ).toBeUndefined();
  });
});

function makeHealthClient(
  result: (options?: { readonly signal?: AbortSignal }) => Promise<unknown>,
): OpencodeClient {
  return {
    global: {
      health: result,
    },
  } as unknown as OpencodeClient;
}

describe("verifyOpenCodeServerVersion", () => {
  effectIt.effect("rejects a server below the supported version", () =>
    Effect.gen(function* () {
      const error = yield* OpenCodeRuntime.verifyOpenCodeServerVersion(
        makeHealthClient(() => Promise.resolve({ data: { healthy: true, version: "1.14.18" } })),
      ).pipe(Effect.flip);
      expect(error).toBeInstanceOf(OpenCodeRuntime.OpenCodeRuntimeError);
      expect(error.detail).toContain("v1.14.18 is too old");
    }),
  );
});

// Like `opencode serve` 1.x: Basic auth only when OPENCODE_SERVER_PASSWORD is set.
const FAKE_SERVER = `import { createServer } from "node:http";
const password = process.env.OPENCODE_SERVER_PASSWORD;
const expected = password ? "Basic " + Buffer.from("opencode:" + password).toString("base64") : undefined;
const server = createServer((request, response) => {
  if (expected !== undefined && request.headers.authorization !== expected) {
    response.writeHead(401);
    response.end();
    return;
  }
  response.writeHead(200, { "content-type": "application/json" });
  response.end(JSON.stringify({ healthy: true, version: "1.14.19" }));
});
server.listen(0, "127.0.0.1", () => {
  process.stdout.write("opencode server listening on http://127.0.0.1:" + server.address().port + "\\n");
});
`;

describe("startOpenCodeServerProcess", () => {
  effectIt.live("protects a managed server with a password when none is configured", () =>
    Effect.gen(function* () {
      const fs = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const isWindows = (yield* HostProcess.Platform) === "win32";
      const directory = yield* fs.makeTempDirectoryScoped({ prefix: "t3-opencode1-fake-" });
      const binaryPath = path.join(directory, isWindows ? "opencode.cmd" : "opencode");
      const scriptPath = path.join(directory, "opencode.mjs");
      yield* fs.writeFileString(scriptPath, FAKE_SERVER);
      yield* fs.writeFileString(
        binaryPath,
        isWindows
          ? `@echo off\r\n"${yield* HostProcess.ExecutablePath}" "${scriptPath}" %*\r\n`
          : `#!/bin/sh\nexec "${yield* HostProcess.ExecutablePath}" "${scriptPath}" "$@"\n`,
      );
      if (!isWindows) yield* fs.chmod(binaryPath, 0o755);
      const { OPENCODE_SERVER_PASSWORD: _ambient, ...environment } = yield* HostProcess.Environment;

      const runtime = yield* OpenCodeRuntime.OpenCodeRuntime;
      const server = yield* runtime.connectToOpenCodeServer({
        binaryPath,
        directory,
        serverPassword: "",
        environment,
      });
      const anonymous = yield* HttpClient.get(`${server.url}/global/health`);

      const callerVersion = yield* OpenCodeRuntime.verifyOpenCodeServerVersion(
        runtime.createOpenCodeSdkClient({
          baseUrl: server.url,
          directory,
          ...(server.serverPassword !== undefined ? { serverPassword: server.serverPassword } : {}),
        }),
      );

      expect(anonymous.status).toBe(401);
      expect(callerVersion).toBe("1.14.19");
      expect(server.serverPassword?.length ?? 0).toBeGreaterThanOrEqual(32);
    }).pipe(
      Effect.scoped,
      Effect.provide(
        OpenCodeRuntime.layer.pipe(
          Layer.provide(OpenCodeServerLedger.layerTest),
          Layer.provideMerge(Layer.mergeAll(NodeServices.layer, FetchHttpClient.layer)),
        ),
      ),
    ),
  );
});
