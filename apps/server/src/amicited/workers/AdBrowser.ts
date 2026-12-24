import type { RetryAfter } from "./AdSearchPacing.ts";
import * as NodeBuffer from "node:buffer";
import * as Schema from "effect/Schema";
import type { Page } from "playwright-core";

import type { TransferBudget } from "./WorkerTransport.ts";

const MAX_RESPONSE_BYTES = 1_500_000;
const MAX_REQUESTS = 5;
const MAX_POST_BYTES = 24_000;
const READ_SIZE = 65_536;
const CSP = "default-src 'none'; base-uri 'none'; form-action 'none'; sandbox";
const CONTENT_TYPE = /^(text\/(?:html|plain)|application\/(?:json|[\w.+-]+\+json))(?:\s*;|$)/i;
const byteLength = (text: string) => NodeBuffer.Buffer.byteLength(text, "utf8");

interface RequestPaused {
  requestId: string;
  request: { url: string; method: string; headers: Record<string, string | number> };
  resourceType: string;
  frameId: string;
  redirectedRequestId?: string;
  responseStatusCode?: number;
  responseErrorReason?: string;
  responseHeaders?: { name: string; value: string }[];
}

export class AdAccessDeniedError extends Schema.TaggedError<AdAccessDeniedError>()(
  "AdAccessDeniedError",
  {},
) {}

export const isAdAccessDenied = Schema.is(AdAccessDeniedError);

export type AdRequest = (url: string, body?: object, signal?: AbortSignal) => Promise<string>;

interface Navigation {
  url: string;
  signal: AbortSignal;
  body?: string;
  requestId?: string;
  result?: string;
  error?: unknown;
}

export const escapeAdPreview = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");

function preview(origin: string, body: string) {
  let readable = body;
  try {
    readable = JSON.stringify(JSON.parse(body), null, 2);
  } catch {
    readable = body;
  }
  return NodeBuffer.Buffer.from(
    `<!doctype html><meta charset="utf-8"><title>Public ad library</title><h1>${escapeAdPreview(origin)}</h1><pre>${escapeAdPreview(readable.slice(0, 3_500))}</pre>`,
  ).toString("base64");
}

export async function adBrowserRequest(
  page: Page,
  signal: AbortSignal,
  budget: TransferBudget,
  allowed: (url: string, body?: object) => boolean,
  accept = "application/json",
  retry?: RetryAfter,
  limits = { requests: MAX_REQUESTS, bytes: MAX_RESPONSE_BYTES },
): Promise<AdRequest> {
  const session = await page.context().newCDPSession(page);
  const cdpOptions = { signal, timeout: 12_000 };
  const send = session.send.bind(session);
  const {
    frameTree: { frame },
  } = await send("Page.getFrameTree", undefined, cdpOptions);
  let current: Navigation | undefined;
  let requests = 0;
  let total = 0;

  const fail = (requestId: string) =>
    send("Fetch.failRequest", { requestId, errorReason: "BlockedByClient" }, cdpOptions);
  const readResponse = async (event: RequestPaused, nav: Navigation) => {
    const options = { ...cdpOptions, signal: nav.signal };
    const headers = event.responseHeaders ?? [];
    const header = (name: string) =>
      headers.find((entry) => entry.name.toLowerCase() === name)?.value;
    const { requestId, responseStatusCode: status } = event;
    if (status === 429) retry?.(header("retry-after"));
    await budget.charge(
      headers.reduce((size, { name, value }) => size + byteLength(name) + byteLength(value) + 4, 4),
      "download",
    );
    if (status === 403) throw new AdAccessDeniedError();
    if (
      status !== 200 ||
      event.responseErrorReason ||
      header("content-disposition") ||
      !CONTENT_TYPE.test(header("content-type") ?? "")
    ) {
      throw new Error("The ad library response is unavailable.");
    }
    const length = Number(header("content-length"));
    if (Number.isFinite(length) && length > Math.min(MAX_RESPONSE_BYTES, limits.bytes - total))
      throw new Error("The ad library response exceeds the download limit.");
    const { stream } = await send("Fetch.takeResponseBodyAsStream", { requestId }, options);
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const output: string[] = [];
    let received = 0;
    try {
      while (true) {
        const { data, base64Encoded, eof } = await send(
          "IO.read",
          {
            handle: stream,
            size: READ_SIZE,
          },
          options,
        );
        const chunk = NodeBuffer.Buffer.from(data, base64Encoded ? "base64" : "utf8");
        if (chunk.length > 0) {
          received += chunk.length;
          total += chunk.length;
          await budget.charge(chunk.length, "download");
          if (received > MAX_RESPONSE_BYTES || total > limits.bytes)
            throw new Error("The ad library response exceeds the download limit.");
          output.push(decoder.decode(chunk, { stream: true }));
        }
        if (eof) return output.join("") + decoder.decode();
      }
    } finally {
      await send("IO.close", { handle: stream }, cdpOptions).catch(() => undefined);
    }
  };

  const handle = async (event: RequestPaused) => {
    const nav = current;
    const { requestId, request } = event;
    if (
      !nav ||
      event.resourceType !== "Document" ||
      event.frameId !== frame.id ||
      event.redirectedRequestId ||
      request.url !== nav.url
    ) {
      await fail(requestId);
      return;
    }
    try {
      nav.signal.throwIfAborted();
      if (event.responseStatusCode !== undefined || event.responseErrorReason !== undefined) {
        if (nav.requestId !== requestId) throw new Error("Unexpected ad library response.");
        const body = await readResponse(event, nav);
        await send(
          "Fetch.fulfillRequest",
          {
            requestId,
            responseCode: 200,
            responseHeaders: [
              { name: "content-type", value: "text/html; charset=utf-8" },
              { name: "content-security-policy", value: CSP },
              { name: "referrer-policy", value: "no-referrer" },
              { name: "cache-control", value: "no-store" },
            ],
            body: preview(new URL(nav.url).hostname, body),
          },
          cdpOptions,
        );
        nav.result = body;
        return;
      }
      if (nav.requestId || request.method !== "GET")
        throw new Error("Unexpected ad library navigation.");
      nav.requestId = requestId;
      const headers = [
        { name: "accept", value: accept },
        { name: "accept-language", value: "en-US,en;q=0.9" },
        { name: "accept-encoding", value: "identity" },
        { name: "cache-control", value: "no-store" },
        ...(nav.body === undefined ? [] : [{ name: "content-type", value: "application/json" }]),
      ];
      await budget.charge(
        byteLength(nav.url) +
          byteLength(nav.body ?? "") +
          headers.reduce(
            (size, { name, value }) => size + byteLength(name) + byteLength(value) + 4,
            0,
          ),
        "upload",
      );
      nav.signal.throwIfAborted();
      if (current !== nav) throw new Error("The ad library navigation has expired.");
      await send(
        "Fetch.continueRequest",
        {
          requestId,
          headers,
          ...(nav.body === undefined
            ? {}
            : {
                method: "POST",
                postData: NodeBuffer.Buffer.from(nav.body).toString("base64"),
              }),
          interceptResponse: true,
        },
        cdpOptions,
      );
    } catch (error) {
      nav.error = error;
      await fail(requestId);
    }
  };

  session.on("Fetch.requestPaused", (event) => {
    void handle(event).catch(() => undefined);
  });
  session.on("Fetch.authRequired", ({ requestId }) => {
    void send(
      "Fetch.continueWithAuth",
      {
        requestId,
        authChallengeResponse: { response: "CancelAuth" },
      },
      cdpOptions,
    ).catch(() => undefined);
  });
  await send("Network.setCacheDisabled", { cacheDisabled: true }, cdpOptions);
  const download = budget.speed("download");
  const upload = budget.speed("upload");
  if (download !== null || upload !== null) {
    await send(
      "Network.emulateNetworkConditions",
      {
        offline: false,
        latency: 0,
        downloadThroughput: download === null ? -1 : (download * 1_000_000) / 8,
        uploadThroughput: upload === null ? -1 : (upload * 1_000_000) / 8,
      },
      cdpOptions,
    );
  }
  await send(
    "Fetch.enable",
    {
      patterns: [{ urlPattern: "*", requestStage: "Request" }],
      handleAuthRequests: true,
    },
    cdpOptions,
  );

  return async (url, body, requestSignal = signal) => {
    requestSignal.throwIfAborted();
    if (current || requests >= limits.requests || url.length > 4096 || !allowed(url, body))
      throw new Error("The ad library request is outside the permitted limits.");
    const data = body === undefined ? undefined : JSON.stringify(body);
    if (data !== undefined && byteLength(data) > MAX_POST_BYTES)
      throw new Error("The ad library request exceeds the upload limit.");
    const nav: Navigation = {
      url: new URL(url).href,
      signal: requestSignal,
      ...(data === undefined ? {} : { body: data }),
    };
    current = nav;
    requests += 1;
    try {
      await page.context().clearCookies();
      await page.goto(nav.url, {
        waitUntil: "domcontentloaded",
        timeout: 12_000,
        signal: requestSignal,
      });
      if (nav.result === undefined) throw new Error("The ad library response is unavailable.");
      return nav.result;
    } catch (error) {
      throw nav.error ?? error;
    } finally {
      current = undefined;
    }
  };
}
