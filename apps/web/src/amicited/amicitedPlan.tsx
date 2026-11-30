import type { ReactNode } from "react";
import type { EnvironmentId } from "@t3tools/contracts";
import { Button } from "../components/ui/button";
import { useAmicitedAccount } from "./amicitedAccount";

export const amicitedAppUrl = "https://app.flowhunt.io/amicited";
export const trialUrl = "https://app.flowhunt.io/amicited/subscription";

/** The workspace when its plan is paid; without an id, the current workspace. */
export function usePaidWorkspace(workspaceId?: string, environmentId?: EnvironmentId | null) {
  const { account, current } = useAmicitedAccount(environmentId);
  if (account?.state === "signed_out") return undefined;
  const workspace =
    workspaceId === undefined ? current : account?.workspaces.find((w) => w.id === workspaceId);
  return workspace?.access === "full" ? workspace : undefined;
}

/** A paid plan already includes the cloud, so it opens AmICited instead of offering a trial. */
export function AmicitedPlanLink({
  paid,
  trialLabel = "Start 7-day trial",
  asButton = false,
  className,
}: {
  paid: boolean;
  trialLabel?: ReactNode;
  asButton?: boolean;
  className?: string;
}) {
  const props = { href: paid ? amicitedAppUrl : trialUrl, target: "_blank", rel: "noreferrer" };
  const label = paid ? "Open AmICited" : trialLabel;
  return asButton ? (
    <Button variant="outline" size="sm" render={<a {...props} />}>
      {label}
    </Button>
  ) : (
    <a {...props} className={className}>
      {label}
    </a>
  );
}
