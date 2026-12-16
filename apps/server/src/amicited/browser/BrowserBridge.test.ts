import { assert, it } from "@effect/vitest";
import { bridgeNonce, bridgePath, bridgeProof } from "@amicited/visibility/bridge";
import { inspect } from "@amicited/visibility/page";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { bridgePage, make } from "./BrowserBridge.ts";

class Refused extends Schema.TaggedError<Refused>()("Refused", {}) {}
const connect = (port: number, origin: string) =>
  Effect.callback<WebSocket, Refused>((resume) => {
    const socket = new WebSocket(`ws://127.0.0.1:${port}${bridgePath}`, { headers: { origin } });
    socket.onopen = () => resume(Effect.succeed(socket));
    socket.onerror = () => resume(Effect.fail(new Refused()));
  });
const nextFrame = (socket: WebSocket) =>
  Effect.callback<{ type: string; nonce?: string; proof?: string; key?: string }>((resume) => {
    socket.onmessage = (event) => resume(Effect.succeed(JSON.parse(String(event.data))));
    socket.onclose = () => resume(Effect.succeed({ type: "closed" }));
  });
const hello = (nonce: string, proof: string) =>
  JSON.stringify({
    type: "hello",
    nonce,
    proof,
    extensionVersion: "0.1.0",
    browser: { name: "Firefox", version: "156.0" },
    scripts: ["inspect"],
  });
const secret = "a".repeat(64);

it.live(
  "accepts only paired extensions, proves itself to them, relays page script calls, and shuts down while connected",
  () =>
    Effect.gen(function* () {
      const bridge = yield* make({ port: 0, secret });
      const port = bridge.port!;
      const refused = yield* Effect.exit(connect(port, "https://evil.example"));
      assert.equal(refused._tag, "Failure");

      const origin = "moz-extension://4d1c0e2a-0000-4000-8000-000000000000";
      const unpaired = yield* connect(port, origin);
      const unpairedChallenge = yield* nextFrame(unpaired);
      const forged = yield* Effect.promise(() =>
        bridgeProof("b".repeat(64), "connector", unpairedChallenge.nonce!, "n"),
      );
      unpaired.send(hello("n", forged));
      assert.equal((yield* nextFrame(unpaired)).type, "closed");
      assert.isNull(yield* bridge.current);

      // The landing tab's one-time code pairs once and hands over the secret.
      const code = new URL(bridge.pairingUrl()!).hash.slice(1);
      const pairWith = Effect.fn(function* (key: string) {
        const socket = yield* connect(port, origin);
        const challenge = yield* nextFrame(socket);
        assert.equal(challenge.type, "challenge");
        const nonce = bridgeNonce();
        const proof = yield* Effect.promise(() =>
          bridgeProof(key, "connector", challenge.nonce!, nonce),
        );
        socket.send(hello(nonce, proof));
        const welcome = yield* nextFrame(socket);
        const expected = yield* Effect.promise(() =>
          bridgeProof(key, "app", challenge.nonce!, nonce),
        );
        return { socket, welcome, expected };
      });
      const both = yield* Effect.all([pairWith(code), pairWith(code)], { concurrency: 2 });
      const [paired, loser] = both[0].welcome.type === "closed" ? [both[1], both[0]] : both;
      assert.deepEqual(paired.welcome, { type: "welcome", proof: paired.expected, key: secret });
      assert.equal(loser.welcome.type, "closed");
      paired.socket.close();

      const { socket, welcome, expected } = yield* pairWith(secret);
      assert.deepEqual(welcome, { type: "welcome", proof: expected });
      socket.onmessage = (event) => {
        const call = JSON.parse(String(event.data)) as { id: number; method: string };
        socket.send(
          JSON.stringify({
            type: "result",
            id: call.id,
            ok: call.method === "run",
            ...(call.method === "run"
              ? {
                  value: {
                    url: "https://www.perplexity.ai/",
                    title: "Perplexity",
                    visible: [true],
                  },
                }
              : { error: "No such tab" }),
          }),
        );
      };
      const connection = (yield* bridge.awaitConnection("5 seconds"))!;
      assert.equal(connection.info.family, "firefox");
      assert.isNull(bridge.pairingUrl());
      const page = bridgePage(connection, 7);
      const state = yield* Effect.promise(() => page.run(inspect, { selectors: ["main"] }));
      assert.deepEqual(state.visible, [true]);
      const failed = yield* Effect.exit(
        Effect.tryPromise({
          try: () => page.goto("https://example.com/"),
          catch: () => new Refused(),
        }),
      );
      assert.equal(failed._tag, "Failure");
    }).pipe(Effect.scoped),
);
