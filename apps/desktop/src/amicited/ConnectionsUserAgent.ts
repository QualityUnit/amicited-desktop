/** Removes the `Electron/` token from AmICited's `connections` profile User-Agent. */
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import * as BrowserSession from "../preview/BrowserSession.ts";

/** The server's profile for AI app sign-ins and tracking checks (`ServerBrowser.connectionPage`). */
const CONNECTIONS_PROFILE_ID = "connections";

/** ChatGPT's signed-out sentinel request answers 401 to any User-Agent carrying `Electron/`. */
const withoutElectronToken = (userAgent: string): string => userAgent.replace(/ Electron\/\S+/, "");

const isConnectionsScope = (scope: string | undefined) => {
  try {
    const parsed: unknown = JSON.parse(scope ?? "");
    return Array.isArray(parsed) && parsed[1] === CONNECTIONS_PROFILE_ID;
  } catch {
    return false;
  }
};

/**
 * Set on the session, before any guest attaches, so the header, `navigator.userAgent`, frames
 * and workers agree. Other profiles keep Electron's native User-Agent, which upstream keeps for
 * Cloudflare Turnstile.
 */
const decorate = Layer.effect(
  BrowserSession.BrowserSession,
  Effect.gen(function* () {
    const sessions = yield* BrowserSession.BrowserSession;
    return BrowserSession.BrowserSession.of({
      ...sessions,
      getSession: Effect.fn("ConnectionsUserAgent.getSession")(
        function* (scope, persistent, namespace) {
          const session = yield* sessions.getSession(scope, persistent, namespace);
          if (namespace === "profile" && isConnectionsScope(scope)) {
            const userAgent = withoutElectronToken(session.getUserAgent());
            if (userAgent !== session.getUserAgent()) session.setUserAgent(userAgent);
          }
          return session;
        },
      ),
    });
  }),
);

export const layer = decorate.pipe(Layer.provide(BrowserSession.layer));
