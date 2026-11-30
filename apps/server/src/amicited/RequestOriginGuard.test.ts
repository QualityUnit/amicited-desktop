import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { HttpRouter, HttpServerResponse } from "effect/http";
import { describe, expect, it } from "vite-plus/test";

import * as ServerConfig from "../config.ts";
import * as ServerHttp from "../http.ts";
import * as RequestOriginGuard from "./RequestOriginGuard.ts";

const handlerFor = (overrides: Partial<ServerConfig.ServerConfig["Service"]>) => {
  const layerConfig = Layer.effect(
    ServerConfig.ServerConfig,
    Effect.map(ServerConfig.ServerConfig, (config) =>
      ServerConfig.make({ ...config, ...overrides }),
    ),
  ).pipe(Layer.provide(ServerConfig.layerTest(process.cwd(), { prefix: "origin-guard-test-" })));
  const layerRoute = Layer.effectDiscard(
    Effect.gen(function* () {
      const router = yield* HttpRouter.HttpRouter;
      yield* router.add("GET", "/.well-known/t3/environment", HttpServerResponse.text("ok"));
      yield* router.add("GET", "/ws", HttpServerResponse.text("ok"));
      yield* router.add("GET", "/api/environment", HttpServerResponse.text("ok"));
      yield* router.add("GET", "/api/assets/*", HttpServerResponse.text("ok"));
      yield* router.add("GET", "/api/hooks/*", HttpServerResponse.text("ok"));
    }),
  );
  return HttpRouter.toWebHandler(
    Layer.mergeAll(layerRoute, RequestOriginGuard.layer, ServerHttp.layerBrowserApiCors).pipe(
      Layer.provide(layerConfig),
      Layer.provide(NodeServices.layer),
    ),
    { disableLogger: true },
  );
};

describe("RequestOriginGuard", () => {
  it("refuses foreign Host and Origin headers on every route", async () => {
    const packaged = handlerFor({});
    const dev = handlerFor({
      devUrl: new URL("http://devbox.example:5733"),
      host: "lan-box.example",
    });
    try {
      const cases = [
        { path: "/.well-known/t3/environment", host: "127.0.0.1:3873", status: 200 },
        { path: "/.well-known/t3/environment", host: "localhost:3873", status: 200 },
        { path: "/.well-known/t3/environment", host: "LOCALHOST.:3873", status: 200 },
        { path: "/.well-known/t3/environment", host: "[::1]:3873", status: 200 },
        { path: "/.well-known/t3/environment", host: "172.20.1.5:3873", status: 200 },
        { path: "/.well-known/t3/environment", host: "rebind.evil.example:3873", status: 403 },
        { path: "/.well-known/t3/environment", host: "foo.localhost:3873", status: 403 },
        { path: "/no-such-route", host: "rebind.evil.example:3873", status: 403 },
        { path: "/ws", host: "127.0.0.1:3873", origin: "amicited://app", status: 200 },
        { path: "/ws", host: "localhost:3873", origin: "http://localhost:3873", status: 200 },
        { path: "/ws", host: "127.0.0.1:3873", origin: "http://localhost:3873", status: 403 },
        { path: "/ws", host: "127.0.0.1:3873", origin: "https://evil.example", status: 403 },
        { path: "/ws", host: "127.0.0.1:3873", origin: "null", status: 403 },
        { path: "/ws", host: "devbox.example:5733", status: 403 },
        {
          path: "/api/environment",
          host: "127.0.0.1:3873",
          origin: "http://localhost:5733",
          fetchSite: "same-origin",
          status: 200,
        },
        { path: "/api/assets/sig/app.js", host: "127.0.0.1:3873", origin: "null", status: 200 },
        { path: "/api/hooks/token", host: "abc.tunnel.example", status: 200 },
        {
          handler: dev,
          path: "/ws",
          host: "devbox.example:5733",
          origin: "http://devbox.example:5733",
          status: 200,
        },
        { handler: dev, path: "/ws", host: "lan-box.example:3873", status: 200 },
        { handler: dev, path: "/ws", host: "rebind.evil.example:3873", status: 403 },
      ];
      for (const { handler = packaged, path, host, origin, fetchSite, status } of cases) {
        const response = await handler.handler(
          new Request(`http://${host}${path}`, {
            headers: {
              host,
              ...(origin ? { origin } : {}),
              ...(fetchSite ? { "sec-fetch-site": fetchSite } : {}),
            },
          }),
        );
        expect({ host, origin, path, status: response.status }).toEqual({
          host,
          origin,
          path,
          status,
        });
      }
    } finally {
      await packaged.dispose();
      await dev.dispose();
    }
  });
});
