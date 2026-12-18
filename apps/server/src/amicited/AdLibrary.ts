import { isAdCountry, supportsAdCountry } from "@amicited/cloud-client/adCountry";
import {
  AdLibraryResponse,
  type AdLibraryPoll,
  type AdLibrarySearch,
} from "@amicited/cloud-client/adLibrary";
import * as Schema from "effect/Schema";

const decode = Schema.decodeUnknownSync(AdLibraryResponse);
const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 15_000;

class AdLibraryRequestError extends Schema.TaggedError<AdLibraryRequestError>()(
  "AdLibraryRequestError",
  { message: Schema.String },
) {}

interface Account {
  workerWorkspace(): Promise<{ id: string; email: string } | undefined>;
  client(workspaceId: string): { accountAccessToken(): Promise<string> };
}

export class AdLibraryClient {
  private readonly origin: string;
  private readonly account: Account | undefined;
  private readonly fetchCloud: typeof fetch;

  constructor(origin: string, account: Account | undefined, fetchCloud: typeof fetch = fetch) {
    this.origin = origin;
    this.account = account;
    this.fetchCloud = fetchCloud;
  }

  async start(input: AdLibrarySearch, signal: AbortSignal) {
    const { workspaceId, query, platform, country, requestId } = input;
    if (
      country !== undefined &&
      (!isAdCountry(country) || (platform && !supportsAdCountry(platform, country)))
    ) {
      throw new AdLibraryRequestError({
        message: "Select a country supported by the ad library platform.",
      });
    }
    const result = await this.request(workspaceId, input.domainId, "/search", signal, {
      query,
      platform,
      ...(country ? { country } : {}),
      request_id: requestId,
    });
    if ((result.country ?? undefined) !== country) throw new Error("Unexpected Ad Library market.");
    return result;
  }

  async poll(input: AdLibraryPoll, signal: AbortSignal) {
    const result = await this.request(
      input.workspaceId,
      input.domainId,
      `/search/${encodeURIComponent(input.searchId)}`,
      signal,
    );
    if (result.search_id !== input.searchId) throw new Error("Unexpected Ad Library search.");
    return result;
  }

  private async request(
    workspaceId: string,
    domainId: string,
    path: string,
    signal: AbortSignal,
    body?: { query: string; platform: string | undefined; country?: string; request_id: string },
  ) {
    const account = this.account;
    const workspace = await account?.workerWorkspace();
    if (!account || workspace?.id !== workspaceId) {
      throw new AdLibraryRequestError({
        message: "Select your signed-in AmICited workspace to search ads.",
      });
    }
    const requireWorkspace = async () => {
      const current = await account.workerWorkspace();
      if (current?.id !== workspaceId || current.email !== workspace.email) {
        throw new AdLibraryRequestError({
          message: "Your AmICited account or workspace changed. Start a new search.",
        });
      }
    };
    signal.throwIfAborted();
    const bearer = await account.client(workspaceId).accountAccessToken();
    await requireWorkspace();
    const url = new URL(`/v2/amicited/desktop-workers/ad-library${path}`, this.origin);
    url.searchParams.set("workspace_id", workspaceId);
    url.searchParams.set("domain_id", domainId);
    const response = await this.fetchCloud(url, {
      method: body ? "POST" : "GET",
      headers: {
        Authorization: `Bearer ${bearer}`,
        ...(body ? { "Content-Type": "application/json" } : {}),
      },
      ...(body ? { body: JSON.stringify(body) } : {}),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
    });
    if (!response.ok) {
      await response.body?.cancel();
      if (response.status === 401 || response.status === 403) {
        throw new AdLibraryRequestError({
          message: "Your AmICited account cannot search ads in this workspace.",
        });
      }
      if (response.status === 429) {
        throw new AdLibraryRequestError({ message: "The Ad Library is busy. Try again shortly." });
      }
      if (response.status === 404 && !body) {
        throw new AdLibraryRequestError({
          message: "This search is unavailable. Start a new search.",
        });
      }
      if (response.status === 400 || response.status === 422) {
        throw new AdLibraryRequestError({ message: "Enter a valid advertiser name or website." });
      }
      throw new AdLibraryRequestError({ message: "Could not reach the Ad Library. Try again." });
    }
    const chunks: string[] = [];
    const reader = response.body?.getReader();
    if (!reader) throw new Error("Missing Ad Library response.");
    const decoder = new TextDecoder();
    let bytes = 0;
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > MAX_RESPONSE_BYTES) throw new Error("Response is too large.");
        chunks.push(decoder.decode(value, { stream: true }));
      }
    } finally {
      await reader.cancel();
    }
    await requireWorkspace();
    return decode(JSON.parse(chunks.join("") + decoder.decode()));
  }
}

const isAdLibraryRequestError = Schema.is(AdLibraryRequestError);

export const adLibraryErrorMessage = (cause: unknown) =>
  isAdLibraryRequestError(cause) ? cause.message : "Could not load Ad Library results. Try again.";
