import { usePlanOffersHidden } from "~/amicited/usePlanOffersHidden";
import type { ReactElement, ReactNode } from "react";
import { CheckIcon, LockIcon } from "lucide-react";
import type { EnvironmentId } from "@t3tools/contracts";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { Button } from "../components/ui/button";
import {
  Menu,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuPopup,
  MenuSeparator,
  MenuTrigger,
} from "../components/ui/menu";
import { useAmicitedAccount } from "./amicitedAccount";

export type WorkspacePlan = {
  /** paid includes the cloud; Starter and a cancelled plan upgrade; everyone else can start a trial. */
  offersHidden: boolean;
  tier: "paid" | "upgrade" | "trial";
  name: string | undefined;
  subscriptionUrl: string;
  /** The website's cloud Prompts page, where countries and larger prompt sets are tracked. */
  promptsUrl: string;
};

/** The plan of a website's workspace; without a workspace, of the current one. */
export function useWorkspacePlan(
  website: { workspaceId?: string | undefined; domainId?: string | undefined } = {},
  environmentId?: EnvironmentId | null,
): WorkspacePlan {
  const { workspaceId, domainId } = website;
  const { account, current } = useAmicitedAccount(environmentId);
  const workspace =
    account?.state === "signed_out"
      ? undefined
      : workspaceId === undefined
        ? current
        : account?.workspaces.find((w) => w.id === workspaceId);
  const tier =
    workspace?.access === "full"
      ? "paid"
      : workspace?.plan === "Starter" || workspace?.plan === "Cancelled"
        ? "upgrade"
        : "trial";
  return {
    offersHidden: usePlanOffersHidden(),
    tier,
    name: workspace?.plan,
    subscriptionUrl: cloudPageUrl("subscription", { workspaceId: workspace?.id ?? workspaceId }),
    promptsUrl: cloudPageUrl("prompts", {
      workspaceId: workspace?.id ?? workspaceId,
      domainId: workspaceId && domainId,
    }),
  };
}

const planHref = (plan: WorkspacePlan) =>
  plan.tier === "paid" ? plan.promptsUrl : plan.subscriptionUrl;

/** A paid plan already includes the cloud, so it opens AmICited instead of selling a plan. */
export function AmicitedPlanLink({
  plan,
  trialLabel = "Start 7-day trial",
  asButton = false,
  className,
}: {
  plan: WorkspacePlan;
  trialLabel?: ReactNode;
  asButton?: boolean;
  className?: string;
}) {
  if (plan.offersHidden && plan.tier !== "paid") return null;
  const props = { href: planHref(plan), target: "_blank", rel: "noreferrer" };
  const label =
    plan.tier === "paid" ? "Open AmICited" : plan.tier === "upgrade" ? "Upgrade plan" : trialLabel;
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

const offer = (plan: WorkspacePlan) =>
  plan.tier === "paid"
    ? `In your ${plan.name} plan · Open AmICited`
    : plan.tier === "upgrade"
      ? plan.name === "Starter"
        ? "Upgrade from Starter"
        : "Upgrade plan"
      : "Start 7-day trial";

function OfferItem({
  plan,
  label,
  href = planHref(plan),
  note = offer(plan),
}: {
  plan: WorkspacePlan;
  label: string;
  href?: string;
  note?: string;
}) {
  return (
    <MenuItem onClick={() => window.open(href, "_blank", "noopener,noreferrer")}>
      {plan.tier === "paid" ? <span aria-hidden className="size-4" /> : <LockIcon aria-hidden />}
      <span className="flex flex-col">
        <span>{label}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </span>
    </MenuItem>
  );
}

/** Served by flagcdn.com so the app bundles no flag images; offline, the flag is left out. */
function CountryFlag({ country }: { country: string }) {
  if (!/^[A-Z]{2}$/.test(country) || country === "ZZ") return null;
  const code = country.toLowerCase();
  return (
    <img
      src={`https://flagcdn.com/16x12/${code}.png`}
      srcSet={`https://flagcdn.com/32x24/${code}.png 2x, https://flagcdn.com/48x36/${code}.png 3x`}
      width={16}
      height={12}
      alt=""
      className="shrink-0 rounded-xs"
      onError={(event) => {
        event.currentTarget.hidden = true;
      }}
    />
  );
}

/**
 * This computer's country is free; other countries, and more than 20 prompts a day, run in the
 * cloud. `left` is today's free prompts, when the menu sits where prompts are added.
 */
export function CountryMenu({
  country,
  name,
  plan,
  left,
  limit = 20,
  trigger,
  children,
}: {
  country: string;
  name: string;
  plan: WorkspacePlan;
  left?: number;
  limit?: number;
  trigger: ReactElement;
  children: ReactNode;
}) {
  const showCloud = plan.tier === "paid" || !plan.offersHidden;
  return (
    <Menu>
      <MenuTrigger render={trigger}>
        <CountryFlag country={country} />
        {children}
      </MenuTrigger>
      <MenuPopup align="start">
        <MenuGroup>
          <MenuGroupLabel>Asked from</MenuGroupLabel>
          <MenuItem>
            <CheckIcon aria-hidden />
            <span className="flex flex-col">
              <span className="flex items-center gap-1.5">
                <CountryFlag country={country} />
                {name} (this computer)
              </span>
              <span className="text-xs text-muted-foreground">
                {left === undefined
                  ? `Free · ${limit} prompts a day`
                  : left > 0
                    ? `Free · ${left} of ${limit} left today`
                    : "No free prompts left today"}
              </span>
            </span>
          </MenuItem>
          {showCloud && left === 0 && (
            <OfferItem plan={plan} label={`More than ${limit} prompts a day`} />
          )}
        </MenuGroup>
        {showCloud && (
          <>
            <MenuSeparator />
            {/* Not the subscription page: FlowHunt sends members who don't own the workspace from it to AI Studio. */}
            <OfferItem
              plan={plan}
              label="Other countries"
              href={plan.promptsUrl}
              {...(plan.tier === "paid" ? {} : { note: "On paid plans · Open AmICited" })}
            />
          </>
        )}
      </MenuPopup>
    </Menu>
  );
}
