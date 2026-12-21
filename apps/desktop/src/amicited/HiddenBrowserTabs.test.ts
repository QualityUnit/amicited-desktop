// @effect-diagnostics nodeBuiltinImport:off - Stands in for Electron's windows and debugger.
import { expect, it } from "@effect/vitest";
import { DesktopBrowserEvent, INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import { session } from "electron";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as NodeEvents from "node:events";
import { vi } from "vite-plus/test";

vi.mock("electron", () => ({ session: { fromPartition: vi.fn() } }));

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import * as BrowserSession from "../preview/BrowserSession.ts";
import * as DesktopBrowserHost from "../preview/DesktopBrowserHost.ts";
import * as HiddenBrowserTabs from "./HiddenBrowserTabs.ts";

const decodeEvent = Schema.decodeUnknownSync(Schema.fromJsonString(DesktopBrowserEvent));
const key = { threadId: "amicited-checks", tabId: "check-1" };

const firstDigest = "ab".repeat(32);
const otherDigest = "cd".repeat(32);

const metaUrl =
  "https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&search_type=keyword_unordered&media_type=all&q=Airbnb";

it.effect.each([
  {
    name: "profile",
    key,
    environmentId: "env-1",
    profileId: "connections",
    isMeta: false,
    country: "US",
    pageId: undefined,
    history: false,
    activeRange: false,
    continuations: [],
    workerScope: undefined,
  },
  ...[
    { name: "Meta worker after two same-page navigations", continuations: [403, 200] },
    { name: "Meta worker after three denials", continuations: [403, 403] },
    { name: "Meta worker for an explicit French market", continuations: [403, 200], country: "FR" },
    {
      name: "Meta worker pinned to a French Page",
      continuations: [500],
      country: "FR",
      pageId: "20531316728",
    },

    {
      name: "historical Meta Page lease",
      country: "FR",
      pageId: "20531316728",
      history: true,
      continuations: [500],
    },
    {
      name: "active Meta Page partition",
      country: "FR",
      pageId: "20531316728",
      activeRange: true,
      continuations: [500],
    },
    { name: "Meta worker after another HTTP error", continuations: [500] },
    {
      name: "persistent hidden Meta worker",
      continuations: [500],
      workerScope: { show: false, otherDigest, otherSlot: 1 },
    },
    {
      name: "persistent read-only Meta worker",
      continuations: [500],
      workerScope: { show: true, otherDigest: firstDigest, otherSlot: 2 },
    },
  ].map((scenario) => ({
    ...scenario,
    key: { threadId: "amicited-meta-workers", tabId: "worker-1" },
    environmentId:
      (scenario.workerScope
        ? `env-1:amicited-meta:1:${firstDigest}:${scenario.workerScope.show ? "show" : "hide"}`
        : "env-1:amicited-meta:1") +
      (scenario.country ? `:market:${scenario.country}` : "") +
      (scenario.pageId ? `:page:${scenario.pageId}` : "") +
      (scenario.history
        ? ":history:2026-11-01:2026-11-30"
        : scenario.activeRange
          ? ":active:2024-01-01:2024-02-29"
          : ""),
    country: scenario.country ?? "US",
    profileId: INCOGNITO_BROWSER_PROFILE_ID,
    isMeta: true,
  })),
])(
  "opens and cleans up a $name hidden page",
  ({
    key,
    environmentId,
    profileId,
    isMeta,
    country,
    pageId,
    history,
    activeRange,
    continuations,
    workerScope,
  }) => {
    const marketUrl = metaUrl.replace("country=US", `country=${country}`);
    const currentUrl = pageId
      ? marketUrl
          .replace("search_type=keyword_unordered", "search_type=page")
          .replace("q=Airbnb", `view_all_page_id=${pageId}`)
      : marketUrl;
    const requestUrl = history
      ? currentUrl.replace("active_status=active", "active_status=all") +
        "&start_date%5Bmin%5D=2026-11-01&start_date%5Bmax%5D=2026-12-01"
      : activeRange
        ? currentUrl +
          "&is_targeted_country=false&sort_data%5Bmode%5D=relevancy_monthly_grouped&sort_data%5Bdirection%5D=desc&start_date%5Bmin%5D=2024-01-01&start_date%5Bmax%5D=2024-03-01"
        : currentUrl;
    type RequestListener = (
      request: Partial<Pick<Electron.OnBeforeRequestListenerDetails, "uploadData">> &
        Pick<
          Electron.OnBeforeRequestListenerDetails,
          "id" | "webContentsId" | "resourceType" | "method" | "url" | "initiatorOrigin" | "frame"
        >,
      respond: (response: Electron.CallbackResponse) => void,
    ) => void;
    type ResponseListener = (
      request: Pick<
        Electron.OnHeadersReceivedListenerDetails,
        "id" | "url" | "webContentsId" | "statusCode" | "responseHeaders"
      >,
      respond: (response: Electron.HeadersReceivedResponse) => void,
    ) => void;
    const finalCleanup = Promise.withResolvers<void>();
    let authClears = 0;
    const makeSession = () =>
      Object.assign(new NodeEvents.EventEmitter(), {
        clearStorageData: vi.fn(async () => {}),
        clearCache: vi.fn(async () => {}),
        clearAuthCache: vi.fn(async () => {
          if (++authClears === 4) finalCleanup.resolve();
        }),
        webRequest: {
          onBeforeRequest: vi.fn<(listen: RequestListener) => void>(),
          onHeadersReceived: vi.fn<(listen: ResponseListener) => void>(),
        },
        setPermissionCheckHandler: vi.fn(),
        setPermissionRequestHandler: vi.fn(),
      });
    const nativeSession = makeSession();
    const separateSession = makeSession();
    const nativePartition = workerScope
      ? `persist:amicited-meta-worker:${firstDigest}:1`
      : "amicited-meta-worker:1";
    const separatePartition = workerScope
      ? `persist:amicited-meta-worker:${workerScope.otherDigest}:${workerScope.otherSlot}`
      : undefined;
    vi.mocked(session.fromPartition).mockReset();
    if (isMeta)
      vi.mocked(session.fromPartition).mockImplementation(
        (partition) =>
          (partition === separatePartition
            ? separateSession
            : nativeSession) as unknown as Electron.Session,
      );
    const windows: Array<{
      readonly options: Electron.BrowserWindowConstructorOptions;
      readonly contents: NodeEvents.EventEmitter & { readonly mainFrame: object };
      readonly windowEvents: NodeEvents.EventEmitter;
      readonly showInactive: ReturnType<typeof vi.fn>;
      readonly hide: ReturnType<typeof vi.fn>;
      destroyed: boolean;
    }> = [];
    const create = (options: Electron.BrowserWindowConstructorOptions) => {
      if (isMeta)
        expect(nativeSession.clearStorageData).toHaveBeenCalledTimes(
          workerScope ? 0 : 2 * windows.length + 1,
        );
      const contents = Object.assign(new NodeEvents.EventEmitter(), {
        id: 42 + windows.length,
        mainFrame: {},
        getURL: () => requestUrl,
        setAudioMuted: () => {},
        setWindowOpenHandler: (handler: () => Electron.WindowOpenHandlerResponse) =>
          expect(handler()).toEqual({ action: "deny" }),
        loadURL: async (url: string) => expect(url).toBe("about:blank"),
        debugger: Object.assign(new NodeEvents.EventEmitter(), { attach: () => {} }),
      });
      const windowEvents = new NodeEvents.EventEmitter();
      const record = {
        options,
        contents,
        windowEvents,
        showInactive: vi.fn(),
        hide: vi.fn(),
        destroyed: false,
      };
      windows.push(record);
      return Object.assign(windowEvents, {
        webContents: contents,
        showInactive: record.showInactive,
        hide: record.hide,
        isDestroyed: () => record.destroyed,
        destroy: () => {
          record.destroyed = true;
          contents.emit("destroyed");
        },
      }) as unknown as Electron.BrowserWindow;
    };
    return Effect.gen(function* () {
      const host = yield* DesktopBrowserHost.DesktopBrowserHost;
      const reusedKey = { ...key, tabId: "worker-2" };
      const separateKey = { ...key, tabId: "worker-separate" };
      const checkMetaNetworkGate = (
        webContentsId: number,
        contents?: (typeof windows)[number]["contents"],
      ) => {
        const listener = nativeSession.webRequest.onBeforeRequest.mock.calls[0]?.[0];
        expect(listener).toBeDefined();
        const headers = nativeSession.webRequest.onHeadersReceived.mock.calls[0]?.[0];
        expect(headers).toBeDefined();
        const respond = vi.fn();
        const url = requestUrl;
        const request = {
          id: 1,
          webContentsId,
          resourceType: "mainFrame" as const,
          method: "GET",
          url,
        };
        const checkImage = {
          ...request,
          id: 3,
          url: "https://scontent.xx.fbcdn.net/hads-ak-prn2/1487645_6012475414660_1439393861_n.png",
          initiatorOrigin: "https://www.facebook.com",
          resourceType: "image" as const,
        };
        const staticScript = {
          ...request,
          id: 2,
          url: "https://static.xx.fbcdn.net/rsrc.php/v4/yK/r/public-script.js",
          initiatorOrigin: "https://www.facebook.com",
          resourceType: "script" as const,
        };
        const post = {
          ...request,
          id: 8,
          url: "https://www.facebook.com/public-loading",
          method: "POST",
          initiatorOrigin: "https://www.facebook.com",
          resourceType: "xhr" as const,
          frame: contents?.mainFrame as Electron.WebFrameMain,
        };
        for (const blocked of [
          { ...request, url: `${url}&q=Another` },
          ...(activeRange
            ? [
                { ...request, url: currentUrl },
                { ...request, url: url.replace("active_status=active", "active_status=all") },
                { ...request, url: url.replace("2024-03-01", "2024-02-28") },
              ]
            : []),
          ...(history
            ? [
                { ...request, url: currentUrl },
                { ...request, url: url.replace("2026-11-01", "2026-11-02") },
                { ...request, url: url.replace("2026-12-01", "2026-11-30") },
              ]
            : []),
          ...(pageId
            ? [
                { ...request, url: url.replace(pageId, "20531316729") },
                { ...request, url: marketUrl },
              ]
            : [{ ...request, url: url.replace("Airbnb", "www.evil.example%2Fetc") }]),
          { ...request, url: url.replace("facebook.com", "facebook.com.example") },
          { ...request, url: url.replace(`country=${country}`, "country=DE") },
          { ...request, method: "POST" },
          { ...request, resourceType: "subFrame" as const },
          { ...request, resourceType: "script" as const },
          { ...request, webContentsId: -1 },
          staticScript,
          checkImage,
          post,
        ]) {
          listener?.(blocked, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
        }
        listener?.(request, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: false });
        listener?.(request, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: true });

        const statusCode = webContentsId === 42 ? 200 : 403;
        headers?.(
          {
            id: 1,
            url,
            webContentsId,
            statusCode,
            responseHeaders: {
              "Content-Type": ["text/html; charset=utf-8"],
              "Content-Security-Policy": ["provider-policy"],
            },
          },
          respond,
        );
        expect(respond).toHaveBeenLastCalledWith({
          responseHeaders: {
            "Content-Type": ["text/html; charset=utf-8"],
            "Content-Security-Policy": [
              "provider-policy",
              statusCode === 200
                ? expect.stringContaining("worker-src 'none'")
                : expect.stringContaining("default-src 'none'; script-src 'unsafe-inline'"),
            ],
            "x-dns-prefetch-control": ["off"],
          },
        });
        const policy =
          respond.mock.lastCall?.[0]?.responseHeaders?.["Content-Security-Policy"]?.[1];
        expect(policy).not.toContain("unsafe-eval");
        if (statusCode === 200) {
          expect(policy).toContain(`img-src data: ${checkImage.url}`);
          expect(policy).toContain(
            "script-src 'unsafe-inline' data: https://static.xx.fbcdn.net/rsrc.php/",
          );
          expect(policy).toContain(
            "style-src 'unsafe-inline' data: https://static.xx.fbcdn.net/rsrc.php/",
          );
          expect(policy).toContain("connect-src 'self'");
        } else {
          expect(policy).toContain("connect-src 'self'");
          expect(policy).not.toContain("data:");
        }
        for (const rejected of [
          { ...post, method: "GET" },
          { ...post, resourceType: "ping" as const },
          { ...post, initiatorOrigin: "https://other.example" },
          { ...post, webContentsId: webContentsId + 1 },
          { ...post, frame: {} as Electron.WebFrameMain },
          { ...post, frame: null },
          { ...post, url: "https://www.facebook.com.example/public-loading" },
          { ...post, url: "https://www.facebook.com:444/public-loading" },
          { ...post, url: "https://identity@www.facebook.com/public-loading" },
          { ...post, url: `${post.url}#fragment` },
          { ...post, uploadData: [{ bytes: Buffer.alloc(1) }] },
          { ...post, uploadData: [{ bytes: Buffer.alloc(8), file: "fixture.txt" }] },
          { ...post, uploadData: [{ bytes: Buffer.alloc(8), blobUUID: "fixture" }] },
        ]) {
          listener?.(rejected, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
        }
        if (!workerScope?.show) {
          listener?.(post, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: statusCode === 200 });
          listener?.({ ...post, id: 9 }, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
          for (const redirectStatus of statusCode === 200 ? [] : [302, 304, 307]) {
            headers?.(
              { id: post.id, url: post.url, webContentsId, statusCode: redirectStatus },
              respond,
            );
            expect(respond).toHaveBeenLastCalledWith({ cancel: true });
          }
        }
        listener?.(checkImage, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: statusCode !== 200 });
        listener?.(staticScript, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: statusCode !== 200 });
        listener?.({ ...staticScript, resourceType: "stylesheet" }, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: statusCode !== 200 });
        for (const blocked of [
          { ...checkImage, url: checkImage.url + "?other=1" },
          { ...checkImage, url: checkImage.url.replace(".png", "2.png") },
          { ...checkImage, initiatorOrigin: "https://example.com" },
          { ...checkImage, resourceType: "xhr" as const },
          { ...staticScript, url: staticScript.url.replace("fbcdn.net", "fbcdn.net.example") },
          { ...staticScript, url: staticScript.url.replace("/rsrc.php/", "/other/") },
          { ...staticScript, method: "POST" },
          { ...staticScript, initiatorOrigin: "https://example.com" },
          { ...staticScript, resourceType: "subFrame" as const },
          { ...staticScript, resourceType: "other" as const },
          { ...staticScript, resourceType: "xhr" as const },
        ]) {
          listener?.(blocked, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
        }
        headers?.({ id: 2, url: staticScript.url, webContentsId, statusCode: 302 }, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: true });
        if (statusCode === 200) {
          if (pageId && contents) {
            contents.emit("did-navigate", {}, requestUrl, 200);
            for (let index = 0; index <= 32; index++) {
              listener?.(
                { ...post, id: 100 + index, uploadData: [{ bytes: Buffer.alloc(1) }] },
                respond,
              );
              expect(respond).toHaveBeenLastCalledWith({ cancel: index === 32 });
            }
          }
          headers?.({ id: 2, url: staticScript.url, webContentsId, statusCode: 304 }, respond);
          expect(respond).toHaveBeenLastCalledWith({});
          return;
        }
        if (!contents) return;
        const continuation = { ...request, id: 3, initiatorOrigin: "https://www.facebook.com" };
        listener?.(continuation, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: true });

        const preventDefault = vi.fn();
        const navigate = {
          url,
          initiator: contents.mainFrame,
          isMainFrame: true,
          preventDefault,
        };
        contents.emit("will-frame-navigate", { ...navigate, isMainFrame: false });
        contents.emit("will-frame-navigate", { ...navigate, url: `${url}&unexpected=1` });
        contents.emit("will-frame-navigate", { ...navigate, initiator: {} });
        expect(preventDefault).toHaveBeenCalledTimes(3);
        for (const [index, responseStatus] of continuations.entries()) {
          const id = 3 + index;
          contents.emit("will-frame-navigate", navigate);
          expect(preventDefault).toHaveBeenCalledTimes(3);

          listener?.({ ...request, id }, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
          listener?.(staticScript, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
          listener?.({ ...continuation, id }, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: false });
          headers?.(
            {
              id,
              url,
              webContentsId,
              statusCode: responseStatus,
              responseHeaders: { "Content-Type": ["text/html"] },
            },
            respond,
          );
          const responsePolicy =
            responseStatus === 200
              ? expect.stringContaining("worker-src 'none'")
              : responseStatus === 403 && index === 0
                ? expect.stringContaining("default-src 'none'; script-src 'unsafe-inline'")
                : "default-src 'none'; sandbox";
          expect(respond).toHaveBeenLastCalledWith({
            responseHeaders: {
              "Content-Type": ["text/html"],
              "content-security-policy": [responsePolicy],
              "x-dns-prefetch-control": ["off"],
            },
          });
          listener?.(staticScript, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: responseStatus !== 200 });
          listener?.({ ...post, id: 9 }, respond);
          expect(respond).toHaveBeenLastCalledWith({ cancel: true });
        }

        contents.emit("will-frame-navigate", navigate);
        expect(preventDefault).toHaveBeenCalledTimes(4);
        listener?.({ ...continuation, id: 5 }, respond);
        expect(respond).toHaveBeenLastCalledWith({ cancel: true });
      };
      const events = yield* host.events.pipe(
        Stream.map((line) => decodeEvent(new TextDecoder().decode(line))),
        Stream.tap((event) =>
          Effect.sync(() => {
            if (!isMeta || event.type !== "attached" || event.tabId === separateKey.tabId) return;
            const reused = event.tabId === reusedKey.tabId;
            const window = windows[reused ? 1 : 0]!;
            window.contents.emit("did-finish-load");
            expect(window.showInactive).not.toHaveBeenCalled();
            checkMetaNetworkGate(reused ? 43 : 42, window.contents);
            window.contents.emit("dom-ready");
            if (workerScope?.show && !reused) {
              expect(window.showInactive).not.toHaveBeenCalled();
              window.contents.emit("did-navigate", {}, requestUrl, 403);
              window.contents.emit("did-finish-load");
              expect(window.showInactive).not.toHaveBeenCalled();
              window.contents.emit("did-navigate", {}, requestUrl, 200);
              window.contents.emit("dom-ready");
              const attempt = vi.fn();
              const request = nativeSession.webRequest.onBeforeRequest.mock.calls[0]?.[0];
              const headers = nativeSession.webRequest.onHeadersReceived.mock.calls[0]?.[0];
              const post = {
                id: 88,
                webContentsId: 42,
                method: "POST",
                resourceType: "xhr" as const,
                url: "https://www.facebook.com/public-loading",
                initiatorOrigin: "https://www.facebook.com",
                frame: window.contents.mainFrame as Electron.WebFrameMain,
              };
              for (const uploadData of [
                [],
                [{ bytes: Buffer.alloc(16_385) }],
                [{ bytes: Buffer.alloc(1) }, { bytes: Buffer.alloc(1) }],
                [{ bytes: Buffer.alloc(1), file: "fixture.txt" }],
                [{ bytes: Buffer.alloc(1), blobUUID: "fixture" }],
              ]) {
                request?.({ ...post, uploadData }, attempt);
                expect(attempt).toHaveBeenLastCalledWith({ cancel: true });
              }
              for (let id = 88; id < 95; id++) {
                const pagination = { ...post, id, uploadData: [{ bytes: Buffer.alloc(16_384) }] };
                request?.(pagination, attempt);
                expect(attempt).toHaveBeenLastCalledWith({ cancel: false });
                request?.(pagination, attempt);
                expect(attempt).toHaveBeenLastCalledWith({ cancel: true });
                headers?.({ id, url: post.url, webContentsId: 42, statusCode: 307 }, attempt);
                expect(attempt).toHaveBeenLastCalledWith({ cancel: true });
              }
              request?.({ ...post, id: 95, uploadData: [{ bytes: Buffer.alloc(1) }] }, attempt);
              expect(attempt).toHaveBeenLastCalledWith({ cancel: true });
              window.contents.emit("did-finish-load");
              expect(window.showInactive).toHaveBeenCalledOnce();
              const preventDefault = vi.fn();
              for (const input of [
                "before-input-event",
                "before-mouse-event",
                "context-menu",
                "will-redirect",
              ]) {
                window.contents.emit(input, { preventDefault });
              }
              window.windowEvents.emit("page-title-updated", { preventDefault });
              const auth = vi.fn();
              window.contents.emit("login", { preventDefault }, {}, {}, auth);
              expect(auth).toHaveBeenCalledWith();
              expect(preventDefault).toHaveBeenCalledTimes(6);
              window.contents.emit(
                "did-navigate-in-page",
                {},
                requestUrl.replace("Airbnb", "Other"),
                true,
              );
              expect(window.hide).toHaveBeenCalledOnce();
            } else {
              expect(window.showInactive).not.toHaveBeenCalled();
            }
            if (reused) window.contents.emit("render-process-gone");
          }),
        ),
        Stream.take(workerScope ? 6 : isMeta ? 4 : 2),
        Stream.runCollect,
        Effect.forkScoped,
      );
      yield* Effect.yieldNow;
      yield* host.handleCommandLine(
        JSON.stringify({
          type: "openHidden",
          ...key,
          environmentId,
          profileId,
        }),
      );
      if (isMeta) {
        for (const other of [
          { environmentId: environmentId.replace("env-1", "other-env"), profileId },
          { environmentId: `env-1:amicited-meta:1:${firstDigest.toUpperCase()}:hide`, profileId },
          { environmentId: `env-1:amicited-meta:1:${firstDigest.slice(1)}:hide`, profileId },
          { environmentId: `env-1:amicited-meta:1:${firstDigest}:open`, profileId },
          { environmentId: `env-1:amicited-meta:1:${firstDigest}:hi\nde`, profileId },
          { environmentId: "env-1:amicited-meta:65", profileId },
          { environmentId, profileId: "connections" },
        ]) {
          yield* host.handleCommandLine(
            JSON.stringify({ type: "openHidden", ...key, tabId: "blocked", ...other }),
          );
        }
      }
      yield* host.handleCommandLine(JSON.stringify({ type: "closeHidden", ...key }));
      if (isMeta)
        yield* host.handleCommandLine(
          JSON.stringify({ type: "openHidden", ...reusedKey, environmentId, profileId }),
        );

      if (workerScope) {
        yield* host.handleCommandLine(
          JSON.stringify({
            type: "openHidden",
            ...separateKey,
            environmentId: `env-1:amicited-meta:${workerScope.otherSlot}:${workerScope.otherDigest}:hide`,
            profileId,
          }),
        );
        yield* host.handleCommandLine(JSON.stringify({ type: "closeHidden", ...separateKey }));
      }

      expect(yield* Fiber.join(events)).toEqual([
        { type: "attached", ...key },
        { type: "detached", ...key },
        ...(isMeta
          ? [
              { type: "attached", ...reusedKey },
              { type: "detached", ...reusedKey },
            ]
          : []),
        ...(workerScope
          ? [
              { type: "attached", ...separateKey },
              { type: "detached", ...separateKey },
            ]
          : []),
      ]);
      expect(windows).toHaveLength(workerScope ? 3 : isMeta ? 2 : 1);
      for (const window of windows) {
        expect(window).toMatchObject({
          options: {
            show: false,
            webPreferences: isMeta
              ? {
                  javascript: true,
                  sandbox: true,
                  contextIsolation: true,
                  nodeIntegration: false,
                  nodeIntegrationInWorker: false,
                  nodeIntegrationInSubFrames: false,
                  webviewTag: false,
                }
              : { partition: `profile:${JSON.stringify(["env-1", "connections"])}` },
          },
          destroyed: true,
        });
        if (isMeta)
          expect(window.options.webPreferences?.session).toBe(
            window === windows[2] ? separateSession : nativeSession,
          );
      }
      if (workerScope?.show) {
        expect(windows[0]?.options).toMatchObject({
          title: "Worker Browser · Slot 1",
          focusable: false,
          fullscreenable: false,
        });
      }
      if (isMeta) {
        if (!workerScope) yield* Effect.promise(() => finalCleanup.promise);
        expect(
          new Set(vi.mocked(session.fromPartition).mock.calls.map(([partition]) => partition)),
        ).toEqual(new Set(workerScope ? [nativePartition, separatePartition] : [nativePartition]));
        expect(nativeSession.webRequest.onBeforeRequest).toHaveBeenCalledOnce();
        expect(nativeSession.webRequest.onHeadersReceived).toHaveBeenCalledOnce();
        expect(nativeSession.clearStorageData).toHaveBeenCalledTimes(workerScope ? 0 : 4);
        expect(nativeSession.clearCache).toHaveBeenCalledTimes(workerScope ? 0 : 4);
        expect(nativeSession.clearAuthCache).toHaveBeenCalledTimes(workerScope ? 0 : 4);
        expect(separateSession.clearStorageData).not.toHaveBeenCalled();
        expect(separateSession.clearCache).not.toHaveBeenCalled();
        expect(separateSession.clearAuthCache).not.toHaveBeenCalled();
      }
    }).pipe(
      Effect.provide(
        HiddenBrowserTabs.layer.pipe(
          Layer.provideMerge(DesktopBrowserHost.layer),
          Layer.provide(
            Layer.mock(BrowserSession.BrowserSession)({
              confirmDownload: (_requester, _name, callback) => callback(false),
              isPartition: () => true,
              getSession: () => Effect.succeed({} as Electron.Session),
              getPartition: (scope, _persistent, namespace) =>
                Effect.succeed(`${namespace}:${scope}`),
            }),
          ),
          Layer.provide(
            Layer.mock(ElectronWindow.ElectronWindow)({
              create: (options) => Effect.sync(() => create(options)),
            }),
          ),
        ),
      ),
    );
  },
);
