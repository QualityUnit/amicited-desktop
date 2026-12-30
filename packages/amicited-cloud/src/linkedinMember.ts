import * as NodeCrypto from "node:crypto";
import * as NodeHttp from "node:http";
import type { SecretStorage } from "./index.ts";
import { LinkedInName } from "./linkedinDirectory.ts";
import { LinkedInFailure, postText, type LinkedInPost } from "./linkedin.ts";
import * as Schema from "effect/Schema";

const Token = Schema.Struct({
  access_token: Schema.String.check(Schema.isNonEmpty()),
  expires_in: Schema.Int.check(Schema.isGreaterThan(0)),
  scope: Schema.optionalKey(Schema.String),
});
const Person = Schema.Struct({
  sub: Schema.String.check(Schema.isPattern(/^[\w.-]{1,255}$/)),
  name: LinkedInName,
  picture: Schema.optionalKey(Schema.Unknown),
});
const Grant = Schema.Struct({
  name: Person.fields.name,
  sub: Person.fields.sub,
  token: Token.fields.access_token,
  expires: Schema.Number,
  identity: Schema.String,
});
const parseToken = Schema.decodeUnknownSync(Token);
const parsePerson = Schema.decodeUnknownSync(Person);
const parseGrant = Schema.decodeSync(Schema.fromJsonString(Grant));
type Grant = typeof Grant.Type;
type Vault = (id: string) => SecretStorage;
type FeedPost = Exclude<LinkedInPost, { kind: "article" }>;
const denied = () => new LinkedInFailure({ message: "CONSENT_REQUIRED" });
const locked = () => new LinkedInFailure({ message: "KEYRING_LOCKED" });
type Connection = {
  profileId: string;
  workspaceId: string;
  identityId: string | undefined;
  otherIdentities: readonly string[];
};

// A workspace-scoped UUIDv8 lets Cloud reject a second slot without receiving the provider subject.
function opaqueIdentity(workspace: string, client: string, subject: string) {
  const bytes = NodeCrypto.createHash("sha256")
    .update(JSON.stringify(["amicited-linkedin-v1", workspace, client, subject]))
    .digest();
  return identityUuid(bytes);
}

// Keep the same local member under cooldown after a new reservation without sending a name or its unsalted hash.
export function assistedIdentity(namespace: string, workspace: string, label: string) {
  const member = label.normalize("NFKC").trim().toLowerCase().replace(/\s+/gu, " ");
  return identityUuid(
    NodeCrypto.createHmac("sha256", namespace)
      .update(JSON.stringify(["amicited-linkedin-assisted-v1", workspace, member]))
      .digest(),
  );
}

function identityUuid(bytes: Buffer) {
  bytes[6] = (bytes[6]! & 15) | 128;
  bytes[8] = (bytes[8]! & 63) | 128;
  const hex = bytes.toString("hex", 0, 16);
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

async function authorize(
  clientId: string,
  open: (url: string) => Promise<void>,
  signal: AbortSignal,
) {
  const verifier = NodeCrypto.randomBytes(48).toString("base64url");
  const state = NodeCrypto.randomBytes(32).toString("base64url");
  const callback = Promise.withResolvers<string>();
  const server = NodeHttp.createServer();
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    if (!address || typeof address === "string") throw denied();
    const redirect = `http://127.0.0.1:${address.port}`;
    server.on("request", (req, res) => {
      const url = URL.parse(req.url ?? "/", redirect);
      if (
        req.method !== "GET" ||
        req.headers.host !== new URL(redirect).host ||
        url?.origin !== redirect ||
        url.pathname !== "/" ||
        url.searchParams.get("state") !== state
      ) {
        res.writeHead(400).end();
        return;
      }
      const code = url.searchParams.get("code");
      res.writeHead(200, {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy": "default-src 'none'",
      });
      res.end("Return to AmICited Desktop to finish connecting your LinkedIn account.");
      callback.resolve(code ?? "");
    });
    const url = new URL("https://www.linkedin.com/oauth/native-pkce/authorization");
    url.search = new URLSearchParams({
      response_type: "code",
      client_id: clientId,
      redirect_uri: redirect,
      state,
      scope: "openid profile w_member_social",
      code_challenge_method: "S256",
      code_challenge: NodeCrypto.createHash("sha256").update(verifier).digest("base64url"),
    }).toString();
    const stop = () => callback.resolve("");
    signal.addEventListener("abort", stop, { once: true });
    try {
      signal.throwIfAborted();
      await open(url.href);
      const code = await callback.promise;
      if (!code) throw denied();
      return new URLSearchParams({
        grant_type: "authorization_code",
        code,
        client_id: clientId,
        redirect_uri: redirect,
        code_verifier: verifier,
      });
    } finally {
      signal.removeEventListener("abort", stop);
    }
  } finally {
    server.close();
    server.closeAllConnections();
  }
}

function providerRefusal(response: Response, now: number) {
  if (response.status === 401) return new LinkedInFailure({ message: "SESSION_EXPIRED" });
  if (response.status === 429) {
    const header = response.headers.get("Retry-After") ?? "";
    const delay = /^\d+$/.test(header)
      ? Number(header)
      : Math.ceil((Date.parse(header) - now) / 1000);
    return new LinkedInFailure({
      message: "RATE_LIMITED",
      retryAfter: Number.isSafeInteger(delay) && delay > 0 ? Math.max(3600, delay) : 86400,
    });
  }
  return new LinkedInFailure({ message: "PROVIDER_REFUSED" });
}

export class LinkedInMemberApi {
  private readonly clientId: string;
  private readonly vault: Vault | undefined;
  private readonly open: (url: string) => Promise<void>;
  private readonly send: typeof fetch;
  constructor(
    clientId: string,
    vault: Vault | undefined,
    open: (url: string) => Promise<void>,
    send: typeof fetch = fetch,
  ) {
    this.clientId = clientId;
    this.vault = vault;
    this.open = open;
    this.send = send;
  }
  get available() {
    return Boolean(this.clientId && this.vault);
  }

  private async person(token: string, now: number, signal: AbortSignal) {
    const response = await this.send("https://api.linkedin.com/v2/userinfo", {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) throw providerRefusal(response, now);
    return parsePerson(await response.json());
  }

  private async photo(picture: unknown, signal: AbortSignal) {
    if (typeof picture !== "string" || picture.length > 4096) return;
    const url = URL.parse(picture);
    if (
      !url ||
      url.origin !== "https://media.licdn.com" ||
      url.username ||
      url.password ||
      !url.pathname.startsWith("/dms/")
    )
      return;
    const res = await this.send(url.href, {
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.any([signal, AbortSignal.timeout(5000)]),
    });
    const reader = res.body?.getReader();
    if (!reader) return;
    try {
      const mime = res.headers.get("content-type")?.split(";")[0]?.trim();
      if (!res.ok || (mime !== "image/jpeg" && mime !== "image/png")) return;
      let size = 0;
      const parts: Uint8Array[] = [];
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 524288) return;
        parts.push(value);
      }
      if (!size) return;
      return `data:${mime};base64,${Buffer.concat(parts).toString("base64")}`;
    } finally {
      await reader.cancel();
    }
  }

  async connect(target: Connection, now: number, signal: AbortSignal) {
    if (!this.vault || !this.clientId) throw denied();
    const auth = await authorize(
      this.clientId,
      this.open,
      AbortSignal.any([signal, AbortSignal.timeout(120000)]),
    );
    const response = await this.send("https://www.linkedin.com/oauth/v2/accessToken", {
      method: "POST",
      body: auth,
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]),
    });
    if (!response.ok) throw providerRefusal(response, now);
    const token = parseToken(await response.json());
    if (token.scope && !token.scope.split(/[,\s]+/).includes("w_member_social")) throw denied();
    const person = await this.person(token.access_token, now, signal);
    const identity = opaqueIdentity(target.workspaceId, this.clientId, person.sub);
    if (target.identityId && target.identityId !== identity)
      throw new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
    if (target.otherIdentities.includes(identity))
      throw new LinkedInFailure({ message: "DUPLICATE_IDENTITY" });
    const grant: Grant = {
      name: person.name,
      sub: person.sub,
      token: token.access_token,
      identity,
      expires: now + token.expires_in * 1000,
    };
    const vault = this.vault(target.profileId);
    const photo = await this.photo(person.picture, signal).catch(() => undefined);
    return {
      ...(photo ? { photo } : {}),
      label: person.name,
      identityId: identity,
      commit: () =>
        vault.write(JSON.stringify(grant)).catch(() => {
          throw locked();
        }),
    };
  }

  private async read(id: string) {
    if (!this.vault) throw locked();
    const value = await this.vault(id)
      .read()
      .catch(() => {
        throw locked();
      });
    return value ? parseGrant(value) : undefined;
  }

  async forget(id: string) {
    if (!this.vault) throw locked();
    await this.vault(id)
      .clear()
      .catch(() => {
        throw locked();
      });
  }

  async prepare(id: string, identity: string, post: FeedPost, now: number, signal: AbortSignal) {
    if (!this.available) throw new LinkedInFailure({ message: "DELIVERY_UNAVAILABLE" });
    const grant = await this.read(id);
    if (!grant || grant.expires < now + 60000)
      throw new LinkedInFailure({ message: "SESSION_EXPIRED" });
    if (grant.identity !== identity) throw new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
    const person = await this.person(grant.token, now, signal);
    if (person.sub !== grant.sub || person.name !== grant.name)
      throw new LinkedInFailure({ message: "IDENTITY_MISMATCH" });
    return async (submitSignal: AbortSignal) => {
      const response = await this.send("https://api.linkedin.com/rest/posts", {
        method: "POST",
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.any([submitSignal, AbortSignal.timeout(20000)]),
        headers: {
          Authorization: `Bearer ${grant.token}`,
          "Content-Type": "application/json",
          "LinkedIn-Version": "202611",
          "X-Restli-Protocol-Version": "2.0.0",
        },
        body: JSON.stringify({
          author: `urn:li:person:${person.sub}`,
          commentary: postText(post).replace(/[|{}@[\]()<>#\\*_~]/g, "\\$&"),
          visibility: "PUBLIC",
          distribution: {
            feedDistribution: "MAIN_FEED",
            targetEntities: [],
            thirdPartyDistributionChannels: [],
          },
          lifecycleState: "PUBLISHED",
          isReshareDisabledByAuthor: false,
        }),
      });
      const receipt = response.headers.get("x-restli-id");
      await response.body?.cancel();
      if (response.status === 201 && receipt && /^urn:li:(?:share|ugcPost):\d+$/.test(receipt))
        return receipt;
      if (response.status >= 400 && response.status < 500 && response.status !== 408)
        throw providerRefusal(response, now);
      throw new LinkedInFailure({ message: "OUTCOME_UNKNOWN" });
    };
  }
}
