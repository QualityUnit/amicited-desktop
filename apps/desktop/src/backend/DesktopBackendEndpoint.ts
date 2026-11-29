import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Ref from "effect/Ref";

const DESKTOP_LOOPBACK_HOST = "127.0.0.1";

export interface DesktopBackendEndpointConfig {
  readonly port: number;
  readonly bindHost: string;
  readonly httpBaseUrl: URL;
}

const loopbackConfig = (port: number): DesktopBackendEndpointConfig => ({
  port,
  bindHost: DESKTOP_LOOPBACK_HOST,
  httpBaseUrl: new URL(`http://${DESKTOP_LOOPBACK_HOST}:${port}`),
});

export class DesktopBackendEndpoint extends Context.Service<
  DesktopBackendEndpoint,
  {
    readonly backendConfig: Effect.Effect<DesktopBackendEndpointConfig>;
    readonly configure: (port: number) => Effect.Effect<DesktopBackendEndpointConfig>;
  }
>()("@t3tools/desktop/backend/DesktopBackendEndpoint") {}

export const layer = Layer.effect(
  DesktopBackendEndpoint,
  Effect.gen(function* () {
    const configRef = yield* Ref.make(loopbackConfig(0));
    return DesktopBackendEndpoint.of({
      backendConfig: Ref.get(configRef),
      configure: Effect.fn("DesktopBackendEndpoint.configure")(function* (port) {
        const config = loopbackConfig(port);
        yield* Ref.set(configRef, config);
        return config;
      }),
    });
  }),
);
