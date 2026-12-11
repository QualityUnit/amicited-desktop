import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";

import * as DesktopIpc from "./DesktopIpc.ts";

const makeFakeIpcMain = () => {
  const handlers = new Map<string, DesktopIpc.DesktopIpcHandleListener>();
  const listeners = new Map<string, DesktopIpc.DesktopIpcSyncListener>();
  const ipcMain: DesktopIpc.DesktopIpcMain = {
    removeHandler: (channel) => void handlers.delete(channel),
    handle: (channel, listener) => void handlers.set(channel, listener),
    removeAllListeners: (channel) => void listeners.delete(channel),
    on: (channel, listener) => void listeners.set(channel, listener),
  };
  return { ipcMain, handlers, listeners };
};

const makeSender = (input: {
  readonly type: string;
  readonly url: string;
  readonly topFrame?: boolean;
}) => {
  const top = { url: input.url, parent: null };
  return {
    sender: { id: 1, getType: () => input.type },
    senderFrame: input.topFrame === false ? { url: input.url, parent: top } : top,
  };
};

const appSender = makeSender({ type: "window", url: "amicited://app/threads" });
const untrustedSenders = [
  ["a preview guest page", makeSender({ type: "webview", url: "https://evil.example/" })],
  ["a preview guest on the app origin", makeSender({ type: "webview", url: "amicited://app/" })],
  ["a window on a web origin", makeSender({ type: "window", url: "https://evil.example/" })],
  [
    "a subframe of the app window",
    makeSender({ type: "window", url: "amicited://app/", topFrame: false }),
  ],
  ["a window on another custom host", makeSender({ type: "window", url: "amicited://evil/" })],
  ["a destroyed frame", { sender: { id: 1, getType: () => "window" }, senderFrame: null }],
] as const;

describe("DesktopIpc", () => {
  it.effect("only the app window's top frame reaches invoke handlers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ipcMain, handlers } = makeFakeIpcMain();
        let calls = 0;
        yield* DesktopIpc.make(ipcMain).handle({
          channel: "desktop:test",
          handler: () => Effect.sync(() => ++calls),
        });
        const listener = handlers.get("desktop:test");
        assert.isDefined(listener);

        assert.strictEqual(yield* Effect.promise(async () => listener(appSender, null)), 1);
        for (const [label, event] of untrustedSenders) {
          const rejected = yield* Effect.promise(async () => {
            try {
              await listener(event, null);
              return false;
            } catch {
              return true;
            }
          });
          assert.isTrue(rejected, label);
        }
        assert.strictEqual(calls, 1);
      }),
    ),
  );

  it.effect("only the app window's top frame reaches sync handlers", () =>
    Effect.scoped(
      Effect.gen(function* () {
        const { ipcMain, listeners } = makeFakeIpcMain();
        let calls = 0;
        yield* DesktopIpc.make(ipcMain).handleSync({
          channel: "desktop:test-sync",
          handler: () => Effect.sync(() => ++calls),
        });
        const listener = listeners.get("desktop:test-sync");
        assert.isDefined(listener);

        const trusted = { ...appSender, returnValue: undefined as unknown };
        listener(trusted);
        assert.strictEqual(trusted.returnValue, 1);
        for (const [label, sender] of untrustedSenders) {
          const event = { ...sender, returnValue: undefined as unknown };
          listener(event);
          // A sync caller blocks until returnValue is set, so a rejection must still answer.
          assert.isNull(event.returnValue, label);
        }
        assert.strictEqual(calls, 1);
      }),
    ),
  );
});
