import { sites } from "./sites.ts";

/** Loopback port the AmICited Connector extension dials. */
export const defaultBridgePort = 47615;
export const bridgePath = "/connector";

/**
 * App to extension, the first frame on every socket. Each side proves it knows the pairing
 * secret before the other trusts it. An unpaired extension proves a one-time code from the
 * landing tab's URL fragment instead, and the welcome hands it the secret.
 */
export interface BridgeChallenge {
  readonly type: "challenge";
  readonly nonce: string;
}
/** App to extension, once the extension's hello proved the secret or a pairing code. */
export interface BridgeWelcome {
  readonly type: "welcome";
  readonly proof: string;
  readonly key?: string;
}

/** Extension to app. */
export type ConnectorMessage =
  | {
      readonly type: "hello";
      readonly nonce: string;
      readonly proof: string;
      readonly extensionVersion: string;
      readonly browser: { readonly name: string; readonly version: string };
      readonly scripts: readonly string[];
    }
  | {
      readonly type: "result";
      readonly id: number;
      readonly ok: boolean;
      readonly value?: unknown;
      readonly error?: string;
    }
  | { readonly type: "ping" };

/** App to extension. The extension runs only the page scripts it bundles, by name. */
export type BridgeCall =
  | { readonly method: "open"; readonly params: { readonly url: string; readonly focus: boolean } }
  | {
      readonly method: "goto";
      readonly params: { readonly tabId: number; readonly url: string; readonly timeoutMs: number };
    }
  | {
      readonly method: "run";
      readonly params: { readonly tabId: number; readonly script: string; readonly arg: unknown };
    }
  | { readonly method: "close"; readonly params: { readonly tabId: number } };
export type BridgeRequest = BridgeCall & { readonly type: "call"; readonly id: number };

/** Extension origins the bridge accepts; web pages cannot forge these. */
export function isExtensionOrigin(origin: string | undefined) {
  return /^(chrome-extension|moz-extension|safari-web-extension):\/\/[\w-]+$/.test(origin ?? "");
}

export function bridgeNonce() {
  return toHex(crypto.getRandomValues(new Uint8Array(16)));
}

/** HMAC-SHA-256 over both nonces; the role keeps one side's proof from being replayed as the other's. */
export async function bridgeProof(
  secret: string,
  role: "app" | "connector",
  appNonce: string,
  connectorNonce: string,
) {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const mac = await crypto.subtle.sign(
    "HMAC",
    key,
    encoder.encode(`${role}:${appNonce}:${connectorNonce}`),
  );
  return toHex(new Uint8Array(mac));
}

function toHex(bytes: Uint8Array) {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

const siteHosts: ReadonlySet<string> = new Set(Object.values(sites).flatMap((site) => site.hosts));
/** Pages the app may open or navigate to through the extension: blank, or a site an engine checks. */
export function isBridgeUrl(url: string) {
  if (url === "about:blank") return true;
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" && parsed.port === "" && siteHosts.has(parsed.hostname);
  } catch {
    return false;
  }
}
