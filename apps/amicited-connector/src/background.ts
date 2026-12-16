// @effect-diagnostics globalTimers:off - The extension runs in the browser, outside any Effect runtime.
import {
  bridgeNonce,
  bridgePath,
  bridgeProof,
  defaultBridgePort,
  isBridgeUrl,
  type BridgeChallenge,
  type BridgeRequest,
  type BridgeWelcome,
  type ConnectorMessage,
} from "@amicited/visibility/bridge";
import { pageScripts } from "@amicited/visibility/scripts";
import { ext, type Tab } from "./extension.ts";

const origin = `http://127.0.0.1:${defaultBridgePort}`;
/** Tabs this extension opened or took over; it never touches the user's other tabs. */
const owned = new Set<number>();
/** Windows left blank after a check, closed unless another check reuses them soon. */
const idle = new Map<number, ReturnType<typeof setTimeout>>();
let socket: WebSocket | null = null;

async function browserInfo() {
  const info = await ext.runtime.getBrowserInfo?.();
  if (info) return { name: info.name, version: info.version };
  const brands =
    (navigator as { userAgentData?: { brands: { brand: string; version: string }[] } })
      .userAgentData?.brands ?? [];
  const brand =
    brands.find((b) => !/not.?a.?brand|chromium/i.test(b.brand)) ??
    brands.find((b) => /chromium/i.test(b.brand));
  return brand ? { name: brand.brand, version: brand.version } : { name: "Chromium", version: "" };
}

/** Codes the app refused, such as one a web page put in a landing URL. */
const rejected = new Set<string>();

function send(ws: WebSocket | null, message: ConnectorMessage) {
  if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(message));
}

/** Firefox match patterns cannot name a port, so filter by origin here. */
async function landingTabs() {
  const tabs = await ext.tabs.query({ url: "http://127.0.0.1/*" });
  return tabs.filter((tab) => tab.url?.startsWith(`${origin}/`));
}

/** A one-time pairing code from a landing tab; any page can open one, so the app must accept it. */
async function pairingCode() {
  for (const tab of await landingTabs()) {
    const code = new URL(tab.url!).hash.slice(1);
    if (/^[0-9a-f]{32}$/.test(code) && !rejected.has(code)) return code;
  }
  return null;
}

/** Once paired, only the stored key: a refusal may come from a fake app, a code from any page. */
async function connectionKey() {
  const { pairing } = await ext.storage.local.get("pairing");
  return typeof pairing === "string" ? pairing : pairingCode();
}

async function connect() {
  if (socket && socket.readyState <= WebSocket.OPEN) return;
  const key = await connectionKey();
  if (!key || (socket && socket.readyState <= WebSocket.OPEN)) return;
  const ws = new WebSocket(`ws://127.0.0.1:${defaultBridgePort}${bridgePath}`);
  socket = ws;
  const nonce = bridgeNonce();
  let appNonce: string | null = null;
  let trusted = false;
  const receive = async (event: MessageEvent) => {
    const message = JSON.parse(String(event.data)) as
      | BridgeChallenge
      | BridgeWelcome
      | BridgeRequest;
    if (message.type === "challenge" && appNonce === null) {
      appNonce = message.nonce;
      send(ws, {
        type: "hello",
        nonce,
        proof: await bridgeProof(key, "connector", appNonce, nonce),
        extensionVersion: ext.runtime.getManifest().version,
        browser: await browserInfo(),
        scripts: [...pageScripts().keys()],
      });
    } else if (message.type === "welcome" && appNonce !== null && !trusted) {
      trusted = message.proof === (await bridgeProof(key, "app", appNonce, nonce));
      if (!trusted) return ws.close();
      if (message.key && /^[0-9a-f]{64}$/.test(message.key))
        await ext.storage.local.set({ pairing: message.key });
    } else if (message.type === "call" && trusted) void handle(ws, message);
    else ws.close();
  };
  // Frames are checked in order, so a call right behind the welcome waits for its proof.
  let received = Promise.resolve();
  ws.onmessage = (event) => {
    received = received.then(() => receive(event)).catch(() => ws.close());
  };
  ws.onclose = (event) => {
    if (event.code === 1008) rejected.add(key);
    if (socket === ws) socket = null;
  };
}

/** Resolves when the tab finishes loading; register before navigating so the event is not missed. */
function loaded(tabId: number, timeoutMs: number, url: string) {
  return new Promise<void>((resolve) => {
    const done = () => {
      clearTimeout(timer);
      ext.tabs.onUpdated.removeListener(listener);
      resolve();
    };
    // A blank tab reports its own load late; that must not end the wait for the next page.
    const listener = (id: number, change: { readonly status?: string }, tab?: Tab) => {
      if (id !== tabId || change.status !== "complete") return;
      if (url === "about:blank" || tab?.url !== "about:blank") done();
    };
    // A page that never reports complete is still usable once parsed; the engine checks the DOM.
    const timer = setTimeout(done, timeoutMs);
    ext.tabs.onUpdated.addListener(listener);
  });
}
async function navigate(tabId: number, url: string, timeoutMs: number, active?: boolean) {
  const ready = loaded(tabId, timeoutMs, url);
  const tab = await ext.tabs.update(tabId, active === undefined ? { url } : { url, active });
  await ready;
  return tab;
}

async function open(url: string, focus: boolean) {
  if (!isBridgeUrl(url)) throw new Error("AmICited only opens the sites it checks.");
  const [landing] = await landingTabs();
  if (landing?.id !== undefined && !owned.has(landing.id)) {
    owned.add(landing.id);
    await navigate(landing.id, url, 30_000, true);
    return { tabId: landing.id };
  }
  const [windowId] = idle.keys();
  if (!focus && windowId !== undefined) {
    clearTimeout(idle.get(windowId));
    idle.delete(windowId);
    const [blank] = await ext.tabs.query({ windowId });
    if (blank?.id !== undefined) {
      owned.add(blank.id);
      if (url !== "about:blank") await navigate(blank.id, url, 30_000);
      return { tabId: blank.id };
    }
  }
  const tab = focus
    ? await ext.tabs.create({ url, active: true })
    : (await ext.windows.create({ url, focused: false })).tabs?.[0];
  if (tab?.id === undefined) throw new Error("Could not open a tab.");
  owned.add(tab.id);
  const ready = loaded(tab.id, 30_000, url);
  if ((await ext.tabs.get(tab.id)).status !== "complete") await ready;
  return { tabId: tab.id };
}

async function close(tabId: number) {
  if (!owned.has(tabId)) return null;
  owned.delete(tabId);
  const tab = await ext.tabs.get(tabId).catch(() => null);
  if (!tab) return null;
  const siblings = await ext.tabs.query({ windowId: tab.windowId });
  if (siblings.length > 1) {
    await ext.tabs.remove(tabId);
    return null;
  }
  // Closing a window's last tab would close the window, and maybe the browser, between checks.
  await ext.tabs.update(tabId, { url: "about:blank" });
  idle.set(
    tab.windowId,
    setTimeout(() => {
      idle.delete(tab.windowId);
      void ext.windows.remove(tab.windowId).catch(() => {});
    }, 60_000),
  );
  return null;
}

async function goto(tabId: number, url: string, timeoutMs: number) {
  if (!owned.has(tabId)) throw new Error("That tab does not belong to AmICited.");
  if (!isBridgeUrl(url)) throw new Error("AmICited only opens the sites it checks.");
  await navigate(tabId, url, timeoutMs);
  return null;
}

async function run(tabId: number, name: string, arg: unknown) {
  if (!owned.has(tabId)) throw new Error("That tab does not belong to AmICited.");
  const script = pageScripts().get(name);
  if (!script) throw new Error(`Unknown page script: ${name}`);
  const [result] = await ext.scripting.executeScript({
    target: { tabId },
    func: script.fn,
    args: [arg],
  });
  if (result?.error) throw new Error(String(result.error));
  return result?.result ?? null;
}

/** Replies only on the socket the call came in on, which proved itself before calling. */
async function handle(ws: WebSocket, request: BridgeRequest) {
  try {
    const value =
      request.method === "open"
        ? await open(request.params.url, request.params.focus)
        : request.method === "goto"
          ? await goto(request.params.tabId, request.params.url, request.params.timeoutMs)
          : request.method === "run"
            ? await run(request.params.tabId, request.params.script, request.params.arg)
            : await close(request.params.tabId);
    send(ws, { type: "result", id: request.id, ok: true, value });
  } catch (error) {
    send(ws, {
      type: "result",
      id: request.id,
      ok: false,
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

// The app may start after the browser; retry quietly. Pings keep a Chromium service worker alive.
ext.alarms.create("connect", { periodInMinutes: 0.5 });
const reconnect = () => void connect();
ext.alarms.onAlarm.addListener(reconnect);
ext.runtime.onStartup.addListener(reconnect);
ext.runtime.onInstalled.addListener(reconnect);
// A landing tab may carry a pairing code; dial at once rather than at the next alarm.
ext.tabs.onUpdated.addListener((_id, change, tab) => {
  if (change.status === "complete" && tab?.url?.startsWith(`${origin}/`)) reconnect();
});
setInterval(() => send(socket, { type: "ping" }), 20_000);
reconnect();
