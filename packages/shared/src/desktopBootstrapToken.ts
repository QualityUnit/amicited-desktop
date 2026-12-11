import * as Mac from "effect/crypto/Mac";
import * as Effect from "effect/Effect";
import * as Hex from "effect/encoding/Hex";

/** Accept previous/current windows for token lifetime and the next window for WSL clock lag. */
export const DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS = 12 * 60 * 60 * 1000;

const utf8 = (value: string) => new TextEncoder().encode(value);

function windowIndex(nowMs: number): number {
  return Math.floor(nowMs / DESKTOP_BOOTSTRAP_TOKEN_WINDOW_MS);
}

/** Readiness route where a desktop backend proves it holds the bootstrap secret. */
export const DESKTOP_BACKEND_IDENTITY_PATH = "/.well-known/t3/desktop-identity";

// Untraced: an inner step of the named callers below, run up to three times per check.
const sign = Effect.fnUntraced(function* (secret: string, message: string) {
  const mac = yield* Mac.Mac;
  const key = yield* Mac.key(Mac.hmacSha256, utf8(secret));
  return Hex.encode(yield* mac.sign(key, utf8(message)));
}, Effect.orDie);

const deriveToken = (secret: string, window: number) =>
  sign(secret, `t3-desktop-bootstrap:${window}`);

/** Bound to the port so a sibling backend sharing the secret cannot answer for another port. */
export const desktopBackendIdentityProof = Effect.fn("desktopBootstrapToken.identityProof")(
  (secret: string, port: number, nonce: string) =>
    sign(secret, `t3-desktop-backend-identity:${port}:${nonce}`),
);

export const currentDesktopBootstrapToken = Effect.fn("desktopBootstrapToken.current")(
  (secret: string, nowMs: number) => deriveToken(secret, windowIndex(nowMs)),
);

export const isValidDesktopBootstrapToken = Effect.fn("desktopBootstrapToken.isValid")(function* (
  secret: string,
  token: string,
  nowMs: number,
) {
  const presented = utf8(token);
  const current = windowIndex(nowMs);
  for (const window of [current - 1, current, current + 1]) {
    if (Mac.timingSafeEqual(utf8(yield* deriveToken(secret, window)), presented)) return true;
  }
  return false;
});
