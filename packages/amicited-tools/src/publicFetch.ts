// @effect-diagnostics nodeBuiltinImport:off - fetch cannot pin a connection to checked addresses.
import * as NodeHttp from "node:http";
import * as NodeHttps from "node:https";
import type * as NodeNet from "node:net";
import * as NodeStream from "node:stream";
import * as NodeZlib from "node:zlib";

import { publicAddresses } from "./publicAddress.ts";

type Addresses = NonNullable<Awaited<ReturnType<typeof publicAddresses>>>;

export const pinnedLookup =
  (addresses: Addresses): NodeNet.LookupFunction =>
  (_hostname, options, callback) =>
    options.all
      ? callback(null, addresses)
      : callback(null, addresses[0]!.address, addresses[0]!.family);

// The OS resolver cannot be cancelled, so stop waiting for it on abort.
export const checkedAddresses = (host: string, signal?: AbortSignal | null) =>
  new Promise<Addresses>((resolve, reject) => {
    const abort = () => reject(signal?.reason);
    if (signal?.aborted) return abort();
    signal?.addEventListener("abort", abort, { once: true });
    publicAddresses(host.replace(/^\[|\]$/g, ""))
      .then(
        (addresses) =>
          addresses
            ? resolve(addresses)
            : reject(new Error("Only public websites can be checked.")),
        reject,
      )
      .finally(() => signal?.removeEventListener("abort", abort));
  });

const MAX_REDIRECTS = 5;
const DECODERS: Record<string, () => NodeStream.Transform> = {
  gzip: () => NodeZlib.createGunzip(),
  deflate: () => NodeZlib.createInflate(),
  br: () => NodeZlib.createBrotliDecompress(),
};

const open = async (target: URL, init: RequestInit | undefined) => {
  const addresses = await checkedAddresses(target.hostname, init?.signal);
  return new Promise<NodeHttp.IncomingMessage>((resolve, reject) => {
    const request = (target.protocol === "https:" ? NodeHttps : NodeHttp).request(
      target,
      {
        agent: false,
        headers: {
          ...Object.fromEntries(new Headers(init?.headers)),
          "Accept-Encoding": "gzip, deflate, br",
        },
        lookup: pinnedLookup(addresses),
        ...(init?.signal ? { signal: init.signal } : {}),
      },
      resolve,
    );
    request.once("error", reject);
    request.end();
  });
};

/** A GET-only fetch that refuses local and private addresses on every redirect hop. */
export const publicFetch = async (
  input: string | URL | Request,
  init?: RequestInit,
): Promise<Response> => {
  let target = new URL(input instanceof Request ? input.url : input);
  for (let redirects = 0; ; redirects++) {
    if (target.protocol !== "http:" && target.protocol !== "https:")
      throw new Error("Use a website address");
    const response = await open(target, init);
    const status = response.statusCode ?? 0;
    const location = response.headers.location;
    if (status >= 300 && status < 400 && location !== undefined) {
      response.resume();
      if (redirects === MAX_REDIRECTS) throw new Error("Too many redirects");
      target = new URL(location, target);
      continue;
    }
    const decode = DECODERS[response.headers["content-encoding"] ?? ""];
    const body = decode ? NodeStream.pipeline(response, decode(), () => {}) : response;
    return new Response(
      [204, 205, 304].includes(status) ? null : (NodeStream.Readable.toWeb(body) as ReadableStream),
      { status },
    );
  }
};
