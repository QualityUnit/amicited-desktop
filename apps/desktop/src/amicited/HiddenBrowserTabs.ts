import { META_PAGE_DOM_READ_TIMEOUT_MS } from "@amicited/cloud-client/adLimits";
import {
  META_PAGE_ID,
  isMetaActiveRange,
  isMetaMonthRange,
} from "@amicited/cloud-client/adMetaPage";
import { isAdCountry } from "@amicited/cloud-client/adCountry";
/** Pages the server drives with no window showing them, such as AmICited's tracking checks. */
import { INCOGNITO_BROWSER_PROFILE_ID } from "@t3tools/contracts";
import { session } from "electron";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import * as ElectronWindow from "../electron/ElectronWindow.ts";
import { resolvePartitionScope } from "../ipc/methods/preview.ts";
import * as BrowserSession from "../preview/BrowserSession.ts";
import * as DesktopBrowserHost from "../preview/DesktopBrowserHost.ts";
import { matchesMetaSearch, metaSearchQuery } from "./WorkerMetaAds.ts";

/** A backend that dies mid-check never closes its page; no check runs this long. */
const MAX_LIFETIME = "15 minutes";

const META_THREAD_ID = "amicited-meta-workers";
const MAX_META_SLOTS = 64;
const MAX_META_DOCUMENTS = 3;
const META_NAVIGATION_POST_WINDOW_MS = 3_000;
const META_PUBLIC_POST_WINDOW_MS = 10_000;
const MAX_META_PUBLIC_POSTS = 7;
const MAX_META_PAGE_POSTS = 32;
const MAX_META_PUBLIC_UPLOAD_BYTES = 16_384;
const META_ORIGIN = "https://www.facebook.com";
const META_STATIC_ORIGIN = "https://static.xx.fbcdn.net";
const META_LIBRARY_CHECK_IMAGE =
  "https://scontent.xx.fbcdn.net/hads-ak-prn2/1487645_6012475414660_1439393861_n.png";
const META_CSP = [
  "default-src 'none'",
  "connect-src 'self'",
  `script-src 'unsafe-inline' data: ${META_STATIC_ORIGIN}/rsrc.php/`,
  `style-src 'unsafe-inline' data: ${META_STATIC_ORIGIN}/rsrc.php/`,
  `img-src data: ${META_LIBRARY_CHECK_IMAGE}`,
  "worker-src 'none'",
  "child-src 'none'",
  "frame-src 'none'",
  "object-src 'none'",
  "form-action 'none'",
  "base-uri 'none'",
].join("; ");

const META_CONTINUATION_CSP =
  "default-src 'none'; script-src 'unsafe-inline'; connect-src 'self'; frame-src 'none'; worker-src 'none'; form-action 'none'; base-uri 'none'";

const isMetaStaticAsset = (rawUrl: string) => {
  if (
    rawUrl.length > 4096 ||
    !rawUrl.startsWith(`${META_STATIC_ORIGIN}/rsrc.php/`) ||
    !URL.canParse(rawUrl)
  ) {
    return false;
  }
  const url = new URL(rawUrl);
  return url.href === rawUrl && url.pathname.startsWith("/rsrc.php/") && !url.hash;
};

const isMetaOriginUrl = (rawUrl: string) => {
  const url = rawUrl.length <= 4096 ? URL.parse(rawUrl) : null;
  return (
    url !== null &&
    url.href === rawUrl &&
    url.origin === META_ORIGIN &&
    !url.username &&
    !url.password &&
    !url.hash
  );
};

interface MetaLease {
  readonly country: string;
  readonly pageId: string | null;
  readonly activeRange: boolean;
  readonly startDate: string | undefined;
  readonly endDate: string | undefined;
  contentsId?: number;
  mainFrame?: () => Electron.WebFrameMain;
  documentPending: boolean;
  documentAttempts: number;
  documentId?: number;
  documentUrl?: string;
  readableResponseUrl?: string;
  navigationPostUntil?: number;
  navigationPostId?: number;
  publicPostUntil?: number;
  readonly publicPostIds: Set<number>;
  admittedUrl?: string;
  continuation: "closed" | "eligible" | "ready";
}

interface MetaSlot {
  readonly session: Electron.Session;
  readonly persistent: boolean;
  lease?: MetaLease;
  cleanup: Promise<boolean>;
}

const metaPartition = (environmentId: string) => {
  const match =
    /^.+:amicited-meta:([1-9]\d?)(?::([a-f0-9]{64}):(show|hide))?(?::market:([A-Z]{2})(?::page:([1-9]\d{4,23})(?::(history|active):(\d{4}-\d{2}-\d{2}):(\d{4}-\d{2}-\d{2}))?)?)?$/.exec(
      environmentId,
    );
  if (!match || match[0] !== environmentId) return null;
  const slot = Number(match[1]);
  const country = match[4] ?? "US";
  const pageId = match[5] ?? null;
  if (slot > MAX_META_SLOTS || !isAdCountry(country) || (pageId && !META_PAGE_ID.test(pageId)))
    return null;
  const activeRange = match[6] === "active";
  if (match[6] && !(activeRange ? isMetaActiveRange : isMetaMonthRange)(match[7], match[8]))
    return null;
  const digest = match[2];
  return {
    slot,
    country,
    pageId,
    activeRange,
    startDate: match[7],
    endDate: match[8],
    partition: digest
      ? `persist:amicited-meta-worker:${digest}:${slot}`
      : `amicited-meta-worker:${slot}`,
    persistent: digest !== undefined,
    show: match[3] === "show",
  };
};

const clearMetaSession = async (browserSession: Electron.Session) => {
  const results = await Promise.allSettled([
    Promise.resolve().then(() => browserSession.clearStorageData()),
    Promise.resolve().then(() => browserSession.clearCache()),
    Promise.resolve().then(() => browserSession.clearAuthCache()),
  ]);
  return results.every((result) => result.status === "fulfilled");
};

const createMetaSlot = (
  browserSession: Electron.Session,
  persistent: boolean,
  clock: Clock.Clock,
): MetaSlot => {
  const slot: MetaSlot = { session: browserSession, persistent, cleanup: Promise.resolve(true) };
  browserSession.webRequest.onBeforeRequest((request, respond) => {
    const lease = slot.lease;
    if (!lease || request.webContentsId !== lease.contentsId) {
      respond({ cancel: true });
      return;
    }
    if (request.method === "POST") {
      const sameFrame =
        request.resourceType === "xhr" &&
        request.initiatorOrigin === META_ORIGIN &&
        request.frame != null &&
        request.frame === lease.mainFrame?.() &&
        isMetaOriginUrl(request.url);
      const now = clock.currentTimeMillisUnsafe();
      const upload = request.uploadData;
      const entry = upload?.[0];
      const navigation =
        sameFrame &&
        lease.navigationPostId === undefined &&
        lease.admittedUrl === undefined &&
        lease.navigationPostUntil !== undefined &&
        now <= lease.navigationPostUntil &&
        !upload?.length;
      const publicLoad =
        sameFrame &&
        lease.admittedUrl !== undefined &&
        lease.publicPostIds.size < (lease.pageId ? MAX_META_PAGE_POSTS : MAX_META_PUBLIC_POSTS) &&
        !lease.publicPostIds.has(request.id) &&
        lease.publicPostUntil !== undefined &&
        now <= lease.publicPostUntil &&
        upload?.length === 1 &&
        entry?.bytes !== undefined &&
        entry.bytes.length > 0 &&
        entry.bytes.length <= MAX_META_PUBLIC_UPLOAD_BYTES &&
        entry.file === undefined &&
        entry.blobUUID === undefined;
      if (navigation) lease.navigationPostId = request.id;
      if (publicLoad) lease.publicPostIds.add(request.id);

      respond({ cancel: !(navigation || publicLoad) });
      return;
    }
    if (request.method !== "GET") {
      respond({ cancel: true });
      return;
    }
    const search = request.resourceType === "mainFrame" ? metaSearchQuery(request.url) : null;
    const document =
      lease.documentPending &&
      request.resourceType === "mainFrame" &&
      search?.country === lease.country &&
      search.pageId === lease.pageId &&
      search.activeRange === lease.activeRange &&
      search.startDate === lease.startDate &&
      search.endDate === lease.endDate;
    const continuation =
      lease.continuation === "ready" &&
      lease.documentAttempts < MAX_META_DOCUMENTS &&
      request.resourceType === "mainFrame" &&
      request.initiatorOrigin === META_ORIGIN &&
      request.url === lease.documentUrl &&
      request.id !== lease.documentId;
    if (document || continuation) {
      lease.documentPending = false;
      lease.documentAttempts += 1;
      lease.documentId = request.id;
      lease.documentUrl = request.url;
      lease.continuation = "closed";
      delete lease.readableResponseUrl;
      delete lease.navigationPostUntil;
      delete lease.publicPostUntil;
      delete lease.admittedUrl;
    }
    const staticAsset =
      lease.readableResponseUrl !== undefined &&
      request.initiatorOrigin === META_ORIGIN &&
      ((request.resourceType === "image" && request.url === META_LIBRARY_CHECK_IMAGE) ||
        ((request.resourceType === "script" || request.resourceType === "stylesheet") &&
          isMetaStaticAsset(request.url)));
    respond({ cancel: !(document || continuation || staticAsset) });
  });
  browserSession.webRequest.onHeadersReceived((request, respond) => {
    const lease = slot.lease;
    if (!lease || request.webContentsId !== lease.contentsId) {
      respond({ cancel: true });
      return;
    }
    if (
      request.statusCode >= 300 &&
      request.statusCode < 400 &&
      (request.statusCode !== 304 ||
        request.id === lease.documentId ||
        request.id === lease.navigationPostId ||
        lease.publicPostIds.has(request.id))
    ) {
      respond({ cancel: true });
      return;
    }
    if (request.id !== lease.documentId) {
      respond({});
      return;
    }
    const headers = { ...request.responseHeaders };
    const getHeader = (name: string) =>
      Object.keys(headers).find((key) => key.toLowerCase() === name) ?? name;
    const cspHeader = getHeader("content-security-policy");
    const isHtml = headers[getHeader("content-type")]?.some((value) =>
      /^text\/html(?:$|\s*;)/i.test(value.trim()),
    );
    const documentUrl = lease.documentUrl;
    const sameHtml = documentUrl !== undefined && request.url === documentUrl && isHtml;
    const readable = sameHtml && request.statusCode === 200;

    const canContinue =
      sameHtml && request.statusCode === 403 && lease.documentAttempts < MAX_META_DOCUMENTS;
    if (readable) lease.readableResponseUrl = documentUrl;
    if (canContinue) lease.continuation = "eligible";
    if (canContinue && lease.navigationPostId === undefined) {
      lease.navigationPostUntil = clock.currentTimeMillisUnsafe() + META_NAVIGATION_POST_WINDOW_MS;
    }
    const policy = readable
      ? META_CSP
      : canContinue
        ? META_CONTINUATION_CSP
        : "default-src 'none'; sandbox";
    headers[cspHeader] = [...(headers[cspHeader] ?? []), policy];
    headers[getHeader("x-dns-prefetch-control")] = ["off"];
    respond({ responseHeaders: headers });
  });
  browserSession.setPermissionCheckHandler(() => false);
  browserSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false));
  browserSession.on("will-download", (event) => event.preventDefault());
  return slot;
};

const keyOf = ({ threadId, tabId }: DesktopBrowserHost.DesktopBrowserTabKey) =>
  `${threadId}\u0000${tabId}`;

export const layer = Layer.effectDiscard(
  Effect.gen(function* () {
    const host = yield* DesktopBrowserHost.DesktopBrowserHost;
    const clock = yield* Clock.Clock;
    const sessions = yield* BrowserSession.BrowserSession;
    const electronWindow = yield* ElectronWindow.ElectronWindow;
    const scope = yield* Effect.scope;
    const windows = new Map<string, Electron.BrowserWindow>();
    const metaSlots = new WeakMap<Electron.Session, MetaSlot>();
    const activeMetaSlots = new Set<MetaSlot>();
    const ephemeralMetaSlots = new Set<MetaSlot>();

    const releaseMetaLease = (slot: MetaSlot, lease: MetaLease) => {
      if (slot.lease !== lease) return;
      delete slot.lease;
      activeMetaSlots.delete(slot);
      if (!slot.persistent) slot.cleanup = slot.cleanup.then(() => clearMetaSession(slot.session));
    };

    const close = (id: string) => {
      const window = windows.get(id);
      windows.delete(id);
      if (window && !window.isDestroyed()) window.destroy();
    };

    const open = Effect.fn("HiddenBrowserTabs.open")(function* (
      command: Extract<DesktopBrowserHost.DesktopHiddenTabCommand, { type: "openHidden" }>,
    ) {
      const key = { threadId: command.threadId, tabId: command.tabId };
      const id = keyOf(key);
      if (windows.has(id)) return;
      let meta: { slot: MetaSlot; lease: MetaLease; slotNumber: number; show: boolean } | undefined;
      if (command.threadId === META_THREAD_ID) {
        const scope = metaPartition(command.environmentId);
        if (command.profileId !== INCOGNITO_BROWSER_PROFILE_ID || !scope) {
          return yield* Effect.logWarning("invalid Meta worker browser slot");
        }
        if (activeMetaSlots.size >= MAX_META_SLOTS) return;
        const browserSession = session.fromPartition(scope.partition);
        let slot = metaSlots.get(browserSession);
        if (!slot) {
          slot = createMetaSlot(browserSession, scope.persistent, clock);
          metaSlots.set(browserSession, slot);
          if (!scope.persistent) ephemeralMetaSlots.add(slot);
        }
        if (slot.lease) return;
        const lease: MetaLease = {
          country: scope.country,
          pageId: scope.pageId,
          activeRange: scope.activeRange,
          startDate: scope.startDate,
          endDate: scope.endDate,
          documentPending: false,
          documentAttempts: 0,
          publicPostIds: new Set(),
          continuation: "closed",
        };
        slot.lease = lease;
        activeMetaSlots.add(slot);
        meta = { slot, lease, slotNumber: scope.slot, show: scope.show };
      }

      let opened = false;
      yield* Effect.gen(function* () {
        let partitionPreferences: Electron.WebPreferences;
        if (meta) {
          const { slot } = meta;
          if (!slot.persistent) {
            slot.cleanup = slot.cleanup.then(() => clearMetaSession(slot.session));
            const cleared = yield* Effect.promise(() => slot.cleanup);
            if (!cleared)
              return yield* Effect.logWarning("could not clear the Meta worker session");
          }
          partitionPreferences = {
            session: slot.session,
            javascript: true,
            nodeIntegrationInSubFrames: false,
            nodeIntegrationInWorker: false,
            webviewTag: false,
          };
        } else {
          const {
            scope: partitionScope,
            persistent,
            namespace,
          } = resolvePartitionScope(command.environmentId, command.profileId);
          yield* sessions.getSession(partitionScope, persistent, namespace);
          const partition = yield* sessions.getPartition(partitionScope, persistent, namespace);
          partitionPreferences = { partition };
        }
        const window = yield* electronWindow.create(
          {
            show: false,
            skipTaskbar: true,
            ...(meta?.show
              ? {
                  title: `Worker Browser · Slot ${meta.slotNumber}`,
                  focusable: false,
                  fullscreenable: false,
                }
              : {}),
            width: 1280,
            height: 900,
            webPreferences: {
              ...partitionPreferences,
              sandbox: true,
              contextIsolation: true,
              nodeIntegration: false,
              backgroundThrottling: false,
            },
          },
          { auxiliary: true },
        );
        windows.set(id, window);
        const contents = window.webContents;
        const closeCurrent = () => {
          if (windows.get(id) === window) close(id);
        };
        contents.once("destroyed", () => {
          if (windows.get(id) === window) windows.delete(id);
          if (meta && meta.slot.lease !== meta.lease) return;
          if (meta) releaseMetaLease(meta.slot, meta.lease);
          host.detach(key);
        });
        contents.setAudioMuted(true);
        contents.setWindowOpenHandler(() => ({ action: "deny" }));
        if (meta) {
          const { lease } = meta;
          contents.on("will-frame-navigate", (event) => {
            if (
              lease.continuation === "eligible" &&
              event.isMainFrame &&
              event.initiator === contents.mainFrame &&
              event.url === lease.documentUrl &&
              contents.getURL() === lease.documentUrl
            ) {
              lease.continuation = "ready";
            } else {
              event.preventDefault();
            }
          });
          contents.on("did-navigate", (_event, url, status) => {
            if (status === 200 && url === lease.readableResponseUrl) {
              lease.admittedUrl = url;
              lease.publicPostUntil =
                clock.currentTimeMillisUnsafe() +
                (lease.pageId ? META_PAGE_DOM_READ_TIMEOUT_MS + 3_000 : META_PUBLIC_POST_WINDOW_MS);
            }
          });
          contents.on("dom-ready", () => {
            delete lease.navigationPostUntil;
          });
          contents.on("will-redirect", (event) => event.preventDefault());
          contents.on("will-attach-webview", (event) => event.preventDefault());
          contents.on("login", (event, _details, _authInfo, respond) => {
            event.preventDefault();
            respond();
          });
          contents.once("render-process-gone", closeCurrent);
          if (meta.show) {
            const matchesPublicDocument = (url: string) =>
              matchesMetaSearch(url, lease.admittedUrl);
            let shown = false;
            window.on("page-title-updated", (event) => event.preventDefault());
            contents.on("before-input-event", (event) => event.preventDefault());
            contents.on("before-mouse-event", (event) => event.preventDefault());
            contents.on("context-menu", (event) => event.preventDefault());
            const showPublicDocument = () => {
              if (!shown && !window.isDestroyed() && matchesPublicDocument(contents.getURL())) {
                shown = true;
                window.showInactive();
              }
            };
            contents.on("dom-ready", showPublicDocument);
            contents.on("did-finish-load", showPublicDocument);
            contents.on("did-start-navigation", (event) => {
              if (shown && event.isMainFrame && !event.isSameDocument) window.hide();
            });
            contents.on("did-navigate-in-page", (_event, url, isMainFrame) => {
              if (shown && isMainFrame && !matchesPublicDocument(url)) window.hide();
            });
          }
        }
        const blankLoaded = yield* Effect.promise(() =>
          contents.loadURL("about:blank").then(
            () => true,
            () => false,
          ),
        );
        if (meta && !blankLoaded)
          return yield* Effect.logWarning("could not initialize Meta worker page");
        const attached = yield* Effect.sync(() => {
          try {
            contents.debugger.attach("1.3");
            return true;
          } catch {
            return false;
          }
        });
        if (!attached || windows.get(id) !== window) {
          return yield* Effect.logWarning("could not attach to a hidden page");
        }
        if (meta) {
          contents.debugger.once("detach", closeCurrent);
          meta.lease.contentsId = contents.id;
          meta.lease.mainFrame = () => contents.mainFrame;
          meta.lease.documentPending = true;
        }
        host.attach(key, {
          webContents: contents,
          debugger: contents.debugger,
          ...(meta ? { admittedMetaUrl: () => meta?.lease.admittedUrl } : {}),
        });
        opened = true;
        yield* Effect.sleep(MAX_LIFETIME).pipe(
          Effect.andThen(Effect.sync(closeCurrent)),
          Effect.forkIn(scope),
        );
      }).pipe(
        Effect.ensuring(
          Effect.sync(() => {
            if (opened) return;
            close(id);
            if (meta) releaseMetaLease(meta.slot, meta.lease);
          }),
        ),
      );
    });

    yield* Effect.addFinalizer(() =>
      Effect.promise(async () => {
        for (const window of windows.values()) if (!window.isDestroyed()) window.destroy();
        windows.clear();
        await Promise.all([...ephemeralMetaSlots].map((slot) => slot.cleanup));
      }),
    );
    yield* host.hiddenTabs.pipe(
      Stream.runForEach((command) =>
        command.type === "openHidden"
          ? open(command).pipe(
              Effect.catchCause((cause) =>
                Effect.logWarning("could not open a hidden page", cause),
              ),
            )
          : Effect.sync(() => close(keyOf(command))),
      ),
      Effect.forkScoped,
    );
  }),
);
