import "./marketing.css";
export * from "./experience.js";
import { useSyncExternalStore } from "react";

export const PRODUCT_NAME = "AmICited Desktop";
export { readWorkspaceMode } from "./mode.ts";
import { readWorkspaceMode, MODE_KEY } from "./mode.ts";
function subscribe(listener: () => void) {
  window.addEventListener("storage", listener);
  window.addEventListener("amicited-mode", listener);
  return () => {
    window.removeEventListener("storage", listener);
    window.removeEventListener("amicited-mode", listener);
  };
}
export function useWorkspaceMode() {
  return useSyncExternalStore(subscribe, readWorkspaceMode, () => "marketer" as const);
}
export function setWorkspaceMode(mode: "marketer" | "developer") {
  localStorage.setItem(MODE_KEY, mode);
  window.dispatchEvent(new Event("amicited-mode"));
}
export { MarketingShell } from "./shell.js";
export {
  MarketingUiContext,
  MarketingButton,
  MarketingInput,
  MarketingTextarea,
  SectionHead,
  MarketingIcon,
  toolIcon,
} from "./primitives.js";

export {
  marketingSignInError,
  marketingErrorText,
  marketingToolResult,
  marketingOfferResult,
  MarketingCallState,
  CompactMarketingResult,
} from "./chat.js";

export { MarketingHeader } from "./shell.js";

export { cloudRunId, cloudToolResult, CloudToolResultCard } from "./chat.js";

export { marketerLabel, marketerMenuItems } from "./menu.js";
export { MarketingThreadLocation } from "./threadDetails.js";

export { CmsGrid, CmsIcon } from "./CmsGrid.js";
export { IssueIllustration } from "./IssueIllustration.js";
