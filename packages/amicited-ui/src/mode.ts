// Not the released "amicited.workspace-mode" key: choices saved by the removed switch must stay inert.
export const MODE_KEY = "amicited.developer-surface";
export function readWorkspaceMode(): "marketer" | "developer" {
  try {
    return localStorage.getItem(MODE_KEY) === "developer" ? "developer" : "marketer";
  } catch {
    return "marketer";
  }
}

export { marketerLabel, marketerMenuItems } from "./menu.js";
