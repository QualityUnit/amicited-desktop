import { PRODUCT_NAME } from "@amicited/ui-marketing";
import { formatAppDisplayName } from "./branding.logic";
import type { DesktopAppBranding } from "@t3tools/contracts";

function readInjectedDesktopAppBranding(): DesktopAppBranding | null {
  if (typeof window === "undefined") {
    return null;
  }

  return window.desktopBridge?.getAppBranding() ?? null;
}

const injectedDesktopAppBranding = readInjectedDesktopAppBranding();

export const APP_BASE_NAME = PRODUCT_NAME;
export const APP_STAGE_LABEL =
  injectedDesktopAppBranding?.stageLabel ?? (import.meta.env.DEV ? "Dev" : "Beta");
export const APP_DISPLAY_NAME =
  injectedDesktopAppBranding?.displayName ??
  formatAppDisplayName({
    baseName: APP_BASE_NAME,
    stageLabel: APP_STAGE_LABEL,
  });
export const APP_VERSION = import.meta.env.APP_VERSION || "0.0.0";
