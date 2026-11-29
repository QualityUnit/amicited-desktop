import { expect, it } from "@effect/vitest";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { vi } from "vite-plus/test";

const { fromPartition } = vi.hoisted(() => ({ fromPartition: vi.fn() }));
vi.mock("electron", () => ({
  BrowserWindow: { fromWebContents: () => null },
  session: { fromPartition },
}));

import * as ElectronDialog from "../electron/ElectronDialog.ts";
import { resolvePartitionScope } from "../ipc/methods/preview.ts";
import * as BrowserSession from "../preview/BrowserSession.ts";
import * as ConnectionsUserAgent from "./ConnectionsUserAgent.ts";

const native =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) AmICitedDesktop/0.1.10 Chrome/152.0.7977.169 Electron/44.10.1 Safari/537.36";
const stripped =
  "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) AmICitedDesktop/0.1.10 Chrome/152.0.7977.169 Safari/537.36";

const layer = ConnectionsUserAgent.layer.pipe(
  Layer.provide(
    Layer.mergeAll(
      NodeServices.layer,
      NodeCrypto.layer,
      Layer.succeed(ElectronDialog.ElectronDialog, {
        pickFolder: () => Effect.die("unused"),
        pickFiles: () => Effect.die("unused"),
        showMessageBox: () => Effect.die("unused"),
        showErrorBox: () => Effect.void,
      }),
    ),
  ),
);

it.effect("drops only the Electron token, and only from the connections profile", () => {
  fromPartition.mockImplementation(() => {
    let userAgent = native;
    return {
      getUserAgent: () => userAgent,
      setUserAgent: (next: string) => {
        userAgent = next;
      },
      setPermissionRequestHandler: () => undefined,
      setPermissionCheckHandler: () => undefined,
    };
  });
  return Effect.gen(function* () {
    const sessions = yield* BrowserSession.BrowserSession;
    const open = (profileId?: string) => {
      const { scope, persistent, namespace } = resolvePartitionScope("env-1", profileId);
      return sessions.getSession(scope, persistent, namespace);
    };
    expect((yield* open("connections")).getUserAgent()).toBe(stripped);
    expect((yield* open("connections")).getUserAgent()).toBe(stripped);
    expect((yield* open("work")).getUserAgent()).toBe(native);
    expect((yield* open()).getUserAgent()).toBe(native);
  }).pipe(Effect.provide(layer));
});
