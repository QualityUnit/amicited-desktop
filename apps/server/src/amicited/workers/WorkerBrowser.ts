import * as Effect from "effect/Effect";
import type { WorkerActivity } from "@amicited/cloud-client/workers";
import type { BrowserContext, Page } from "playwright-core";

import { WORKER_INPUT_LIMIT, type WorkerAssignment, type WorkerResult } from "./WorkerProtocol.ts";

const head =
  /^<!doctype html><html><head><title>[^<]*<\/title><meta name="description" content="[^"<]*"><link rel="canonical" href="[^"<]*"><\/head><body>/;
const item = /(?:<p>[^<]*<\/p>|<a href="[^"<]*">[^<]*<\/a>)/y;
const tail = "</body></html>";
const origin = "https://worker-snapshot.invalid/";
const csp =
  "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; sandbox";

const orderedLinks = `(() => {
  const links = [...new Set([...document.querySelectorAll("a[href]")]
    .map((anchor) => anchor.getAttribute("href") ?? ""))].slice(0, 64);
  return { links };
})()`;
const extraction = {
  "website.extract_content": `(() => {
    const content = [...document.querySelectorAll("p")]
      .map((paragraph) => paragraph.textContent ?? "").join(" ");
    return { content: Array.from(content).slice(0, 16384).join("") };
  })()`,
  "website.extract_links": orderedLinks,
  "website.extract_sitemap": orderedLinks,
  "website.check_broken_links": `(() => {
    const links = [...new Set([...document.querySelectorAll("a[href]")]
      .filter((anchor) => ["404", "410"].includes(anchor.textContent?.trim()))
      .map((anchor) => anchor.getAttribute("href") ?? ""))].slice(0, 64);
    return { links };
  })()`,
  "website.extract_structured_data": `({
    structured_data: document.querySelector("p")?.textContent ?? "[]"
  })`,

  "website.extract_metadata": `({
    title: document.querySelector("title")?.textContent ?? "",
    description: document.querySelector('meta[name="description"]')?.getAttribute("content") ?? "",
    canonical: document.querySelector('link[rel="canonical"]')?.getAttribute("href") ?? ""
  })`,
} as const;

export function validateWorkerHtml(html: string): void {
  if (new TextEncoder().encode(html).length > WORKER_INPUT_LIMIT)
    throw new Error("Snapshot is too large.");
  const match = head.exec(html);
  if (!match || !html.endsWith(tail)) throw new Error("Snapshot has an unsupported structure.");
  let offset = match[0].length;
  const end = html.length - tail.length;
  while (offset < end) {
    item.lastIndex = offset;
    if (!item.test(html)) throw new Error("Snapshot contains unsupported content.");
    offset = item.lastIndex;
  }
  if (offset !== end) throw new Error("Snapshot contains unsupported content.");
}

export interface WorkerView {
  readonly capture: () => Promise<string | null>;
}

export interface WorkerBrowser {
  readonly execute: (
    assignment: WorkerAssignment,
    signal: AbortSignal,
    report: (step: WorkerActivity["step"], view?: WorkerView) => void,
  ) => Promise<WorkerResult>;
}

export const workerBrowser = (openContext: () => Promise<BrowserContext>): WorkerBrowser => ({
  async execute(assignment, signal, report) {
    const { html, viewer_allowed: viewerAllowed } = assignment.input;
    validateWorkerHtml(html);
    signal.throwIfAborted();
    report("loading");
    const context = await openContext();
    const close = () => context.close().catch(() => undefined);
    const cancel = () => void close();
    signal.addEventListener("abort", cancel, { once: true });
    try {
      signal.throwIfAborted();
      await context.route("**/*", (route) =>
        route.request().isNavigationRequest() && route.request().url() === origin
          ? route.fulfill({
              contentType: "text/html; charset=utf-8",
              headers: { "content-security-policy": csp },
              body: html,
            })
          : route.abort("blockedbyclient"),
      );
      const page = await context.newPage();
      let capture: Promise<string | null> | undefined;
      const view: WorkerView = {
        capture: () => {
          capture ??= screen(page, signal).finally(() => {
            capture = undefined;
          });
          return capture;
        },
      };
      report("rendering", viewerAllowed ? view : undefined);
      await page.goto(origin, { waitUntil: "load", timeout: 15_000 });
      signal.throwIfAborted();
      report("extracting", viewerAllowed ? view : undefined);
      const result = await page.evaluate<WorkerResult>(extraction[assignment.kind]);
      if (viewerAllowed) {
        await Effect.runPromise(Effect.sleep("1250 millis"), { signal });
        await capture;
      }
      return result;
    } finally {
      signal.removeEventListener("abort", cancel);
      await close();
    }
  },
});

async function screen(page: Page, signal: AbortSignal): Promise<string | null> {
  if (signal.aborted || page.isClosed() || page.url() !== origin) return null;
  try {
    const image = await page.screenshot({ type: "jpeg", quality: 68, timeout: 800, scale: "css" });
    return signal.aborted ? null : `data:image/jpeg;base64,${image.toString("base64")}`;
  } catch {
    return null;
  }
}
