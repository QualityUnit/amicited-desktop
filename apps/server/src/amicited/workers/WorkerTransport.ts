import * as Schema from "effect/Schema";
import * as Effect from "effect/Effect";

const CHUNK_BYTES = 16_384;
export const MAX_WORKER_EXCHANGE_BYTES = 8 * 1024 * 1024;
const MAX_RESPONSE_BYTES = 20 * 1024 * 1024;

export type Direction = "upload" | "download";
export interface TransferBudget {
  readonly charge: (bytes: number, direction: Direction) => Promise<void>;
  readonly speed: (direction: Direction) => number | null;
}

export async function paceWorkerTransfer(
  bytes: number,
  direction: Direction,
  budget: TransferBudget,
  signal: AbortSignal,
) {
  const mbps = budget.speed(direction);
  if (mbps !== null) await Effect.runPromise(Effect.sleep((bytes * 8) / (mbps * 1000)), { signal });
  signal.throwIfAborted();
}

export class WorkerNetworkError extends Schema.TaggedError<
  WorkerNetworkError,
  { readonly brand: unique symbol }
>()("WorkerNetworkError", { status: Schema.Number, retryAfterSeconds: Schema.Number }) {}

export function workerTransport(endpoint: string, fetcher: typeof fetch = fetch) {
  return async (
    path: string,
    params: Record<string, string>,
    token: string,
    signal: AbortSignal,
    budget: TransferBudget,
    data?: unknown,
  ): Promise<unknown> => {
    const url = new URL(`${endpoint}/${path}`);
    url.search = new URLSearchParams(params).toString();
    const headers = {
      authorization: `Bearer ${token}`,
      "accept-encoding": "identity",
      ...(data === undefined ? {} : { "content-type": "application/json" }),
    };
    const options: RequestInit & { duplex?: "half" } = {
      headers,
      signal,
      redirect: "error",
      cache: "no-store",
    };
    if (data !== undefined) {
      const body = new TextEncoder().encode(JSON.stringify(data));
      if (body.byteLength > MAX_WORKER_EXCHANGE_BYTES)
        throw new WorkerNetworkError({ status: 413, retryAfterSeconds: 0 });
      let offset = 0;
      options.method = "POST";
      options.duplex = "half";
      options.body = new ReadableStream<Uint8Array>({
        async pull(controller) {
          if (offset >= body.length) {
            controller.close();
            return;
          }
          const chunk = body.subarray(offset, offset + CHUNK_BYTES);
          await paceWorkerTransfer(chunk.length, "upload", budget, signal);
          await budget.charge(chunk.length, "upload");
          signal.throwIfAborted();
          controller.enqueue(chunk);
          offset += chunk.length;
        },
      });
    }
    const response = await fetcher(url, options);
    if (!response.ok) {
      void response.body?.cancel().catch(() => undefined);
      const retryAfter = Number(response.headers.get("retry-after"));
      throw new WorkerNetworkError({
        status: response.status,
        retryAfterSeconds: Number.isSafeInteger(retryAfter) && retryAfter >= 0 ? retryAfter : 0,
      });
    }
    const reader = response.body?.getReader();
    const decoder = new TextDecoder("utf-8", { fatal: true });
    const output: string[] = [];
    let total = 0;
    try {
      if (reader) {
        while (true) {
          const chunk = await reader.read();
          if (chunk.done) break;
          total += chunk.value.length;
          await budget.charge(chunk.value.length, "download");
          if (total > MAX_RESPONSE_BYTES)
            throw new Error("Worker response exceeded the size limit.");
          await paceWorkerTransfer(chunk.value.length, "download", budget, signal);
          output.push(decoder.decode(chunk.value, { stream: true }));
        }
      }
      if (response.status === 204) return null;
      output.push(decoder.decode());
      return JSON.parse(output.join(""));
    } finally {
      await reader?.cancel().catch(() => undefined);
    }
  };
}
