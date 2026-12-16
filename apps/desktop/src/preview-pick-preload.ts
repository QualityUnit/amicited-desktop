import { contextBridge, ipcRenderer } from "electron";

import {
  PASSKEY_BRIDGE_ARGUMENT,
  PASSKEY_CREATE_CHANNEL,
  PASSKEY_GET_CHANNEL,
} from "./preview/GuestProtocol.ts";
import { installPasskeyBridge } from "./preview/PasskeyBridge.ts";
import "./preview/PickPreload.ts";

// Electron hands webPreferences.additionalArguments to sandboxed preloads in process.argv.
if (process.argv.includes(PASSKEY_BRIDGE_ARGUMENT)) {
  contextBridge.exposeInMainWorld("amicitedPasskeys", {
    create: (publicKey: unknown) => ipcRenderer.invoke(PASSKEY_CREATE_CHANNEL, publicKey),
    get: (publicKey: unknown) => ipcRenderer.invoke(PASSKEY_GET_CHANNEL, publicKey),
  });
  contextBridge.executeInMainWorld({ func: installPasskeyBridge, args: [] });
}
