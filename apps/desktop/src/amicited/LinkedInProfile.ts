import { LinkedInProfileCommand } from "@amicited/cloud-client/linkedin";
import { BrowserWindow, nativeImage, session } from "electron";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { LINKEDIN_PROFILE_CHANNEL } from "../ipc/channels.ts";
import { makeIpcMethod } from "../ipc/DesktopIpc.ts";

const windows = new Map<string, BrowserWindow>();
const protectedSessions = new WeakSet<Electron.Session>();
const clearing = new Set<string>();

function isMemberSite(url: string) {
  const page = URL.parse(url);
  return (
    page?.protocol === "https:" &&
    !page.username &&
    !page.password &&
    !page.port &&
    (page.hostname === "linkedin.com" || page.hostname.endsWith(".linkedin.com"))
  );
}

async function memberWindow(command: LinkedInProfileCommand) {
  if (command.action === "close") {
    if (command.profileId) windows.get(command.profileId)?.destroy();
    else for (const window of windows.values()) window.destroy();
    return true;
  }
  const id = command.profileId;
  if (clearing.has(id)) return false;
  const previous = windows.get(id);
  const local = session.fromPartition(`persist:amicited-linkedin-${id}`);
  if (command.action === "forget") {
    clearing.add(id);
    try {
      previous?.destroy();
      await local.closeAllConnections();
      await local.clearData();
      await local.clearCache();
      await local.clearAuthCache();
      return true;
    } finally {
      clearing.delete(id);
    }
  }
  const title = `LinkedIn · ${command.label}`;
  const icon = command.avatar_base64
    ? nativeImage.createFromBuffer(Buffer.from(command.avatar_base64, "base64"))
    : undefined;
  if (previous && !previous.isDestroyed()) {
    previous.setTitle(title);
    if (icon && !icon.isEmpty()) previous.setIcon(icon);
    previous.show();
    previous.focus();
    return true;
  }
  if (!protectedSessions.has(local)) {
    local.setPermissionCheckHandler(() => false);
    local.setPermissionRequestHandler((_contents, _permission, done) => done(false));
    local.on("will-download", (event) => event.preventDefault());
    protectedSessions.add(local);
  }
  // This window has no app bridge, preview tab, or debugging connection.
  const window = new BrowserWindow({
    title,
    ...(icon && !icon.isEmpty() ? { icon } : {}),
    width: 1120,
    height: 840,
    autoHideMenuBar: true,
    webPreferences: {
      session: local,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: true,
      devTools: false,
      webviewTag: false,
      allowRunningInsecureContent: false,
    },
  });
  windows.set(id, window);
  window.once("closed", () => windows.delete(id));
  window.on("page-title-updated", (event) => event.preventDefault());
  window.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  window.webContents.on("will-navigate", (event, url) => {
    if (!isMemberSite(url)) event.preventDefault();
  });
  window.webContents.on("will-redirect", (event, url, _inPlace, main) => {
    if (main && !isMemberSite(url)) event.preventDefault();
  });
  try {
    await window.loadURL("https://www.linkedin.com/feed/");
    return !window.isDestroyed();
  } catch {
    if (!window.isDestroyed()) window.destroy();
    return false;
  }
}

export const linkedInProfile = makeIpcMethod({
  channel: LINKEDIN_PROFILE_CHANNEL,
  payload: LinkedInProfileCommand,
  result: Schema.Boolean,
  handler: Effect.fn("desktop.ipc.linkedInProfile")((command) =>
    Effect.promise(() => memberWindow(command).catch(() => false)),
  ),
});
