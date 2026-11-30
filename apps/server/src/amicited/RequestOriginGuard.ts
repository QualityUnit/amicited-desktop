import * as NodeNet from "node:net";

import { normalizeHostname } from "@t3tools/shared/hostClassification";
import * as Effect from "effect/Effect";
import * as FindMyWay from "effect/http/FindMyWay";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";

import { ASSET_ROUTE_PREFIX } from "../assets/AssetAccess.ts";
import * as ServerConfig from "../config.ts";
import { DESKTOP_RENDERER_ORIGINS } from "../httpCors.ts";
import { WEBHOOK_ROUTE_PREFIX } from "../scheduledTasks/ScheduledTaskService.ts";

type GuardConfig = Pick<
  ServerConfig.ServerConfig["Service"],
  "host" | "devUrl" | "devAllowedOrigins"
>;

const hostnameOf = (authority: string): string | undefined => {
  try {
    const hostname = new URL(`http://${authority}`).hostname;
    return hostname === "" ? undefined : normalizeHostname(hostname);
  } catch {
    return undefined;
  }
};

const originHostnameOf = (origin: string): string | undefined => {
  try {
    const hostname = new URL(origin).hostname;
    return hostname === "" ? undefined : normalizeHostname(hostname);
  } catch {
    return undefined;
  }
};

// The signed path is the credential: sandboxed previews load assets with Origin null,
// and webhooks arrive through tunnels that keep their public Host. The router's own
// parser with server.ts's param limit (never more) sends an exempt URL to its signed
// route, never the SPA fallback.
const capabilityRoutes = FindMyWay.make<true>({ maxParamLength: 512 });
capabilityRoutes.on(["GET", "HEAD", "OPTIONS"], `${ASSET_ROUTE_PREFIX}/*`, true);
capabilityRoutes.on(
  ["GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH"],
  `${WEBHOOK_ROUTE_PREFIX}/:hookId/:token`,
  true,
);

export const isCapabilityUrl = (
  request: Pick<HttpServerRequest.HttpServerRequest, "method" | "url">,
): boolean => capabilityRoutes.find(request.method, request.url) !== undefined;

type RequestOriginVerdict = "allowed" | "forbidden-host" | "forbidden-origin";

const makeRequestOriginCheck = (config: GuardConfig) => {
  const devOrigins = config.devUrl ? [config.devUrl.origin, ...config.devAllowedOrigins] : [];
  const trustedOrigins = new Set<string>([...DESKTOP_RENDERER_ORIGINS, ...devOrigins]);
  const namedHosts = new Set<string>(["localhost"]);
  const configuredHost = config.host ? hostnameOf(config.host) : undefined;
  if (configuredHost) namedHosts.add(configuredHost);
  for (const origin of devOrigins) {
    const hostname = originHostnameOf(origin);
    if (hostname) namedHosts.add(hostname);
  }

  // DNS rebinding always carries the attacker's name; IP literals cannot be rebound.
  const isAllowedHost = (hostHeader: string | undefined): boolean => {
    if (hostHeader === undefined) return true;
    const hostname = hostnameOf(hostHeader.trim());
    return hostname !== undefined && (NodeNet.isIP(hostname) !== 0 || namedHosts.has(hostname));
  };

  const isAllowedOrigin = (
    origin: string | undefined,
    hostHeader: string | undefined,
    fetchSite: string | undefined,
  ): boolean => {
    if (origin === undefined || trustedOrigins.has(origin)) return true;
    // Vite's proxy rewrites Host, so a dev page is same-origin only by the browser's account.
    if (config.devUrl && fetchSite === "same-origin") return true;
    let originHost: string;
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      return false;
    }
    return originHost !== "" && originHost === hostHeader?.trim().toLowerCase();
  };

  return (
    request: Pick<HttpServerRequest.HttpServerRequest, "method" | "url" | "headers">,
  ): RequestOriginVerdict => {
    if (isCapabilityUrl(request)) return "allowed";
    const host: string | undefined = request.headers.host;
    const origin: string | undefined = request.headers.origin;
    if (!isAllowedHost(host)) return "forbidden-host";
    if (!isAllowedOrigin(origin, host, request.headers["sec-fetch-site"])) {
      return "forbidden-origin";
    }
    return "allowed";
  };
};

export const layer = HttpRouter.middleware(
  Effect.gen(function* () {
    const check = makeRequestOriginCheck(yield* ServerConfig.ServerConfig);
    return (httpEffect) =>
      Effect.flatMap(HttpServerRequest.HttpServerRequest, (request) => {
        const verdict = check(request);
        if (verdict === "allowed") return httpEffect;
        return Effect.succeed(
          HttpServerResponse.text(
            verdict === "forbidden-host" ? "Forbidden host" : "Forbidden origin",
            { status: 403 },
          ),
        );
      });
  }),
  { global: true },
);
