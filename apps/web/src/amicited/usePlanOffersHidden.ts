import { createUpsellGate, subscribePromotions } from "@amicited/cloud-client/upsell";
import { useSyncExternalStore } from "react";

function offersHidden() {
  return createUpsellGate(localStorage, sessionStorage).hidden();
}

export function usePlanOffersHidden() {
  return useSyncExternalStore(subscribePromotions, offersHidden, offersHidden);
}
