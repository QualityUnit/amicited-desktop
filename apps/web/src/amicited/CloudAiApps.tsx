import { cloudApps } from "@amicited/cloud-client/connections";
import { cloudPageUrl } from "@amicited/cloud-client/model";
import { Cloud } from "lucide-react";
import { Button } from "../components/ui/button";
import { AmicitedPlanLink, type WorkspacePlan } from "./amicitedPlan";

const names = new Intl.ListFormat("en").format(cloudApps.map((app) => app.label));

export function CloudAiApps({
  plan,
  workspaceId,
  domainId,
}: {
  plan: WorkspacePlan;
  workspaceId?: string | undefined;
  domainId?: string | undefined;
}) {
  if (plan.offersHidden && plan.tier !== "paid") return null;
  return (
    <section className="flex flex-wrap items-center justify-between gap-4 rounded-xl border bg-card p-5">
      <div className="flex min-w-0 grow basis-64 flex-col gap-1">
        <h2 className="flex items-center gap-2 text-base font-semibold">
          <Cloud className="size-4" />
          Cloud only
        </h2>
        <p className="text-sm text-muted-foreground">
          AmICited checks {names} in the cloud. These checks can run when this computer is off.
        </p>
      </div>
      {plan.tier === "paid" ? (
        <Button
          variant="outline"
          size="sm"
          render={
            <a
              href={cloudPageUrl("prompts", { workspaceId, domainId })}
              target="_blank"
              rel="noreferrer"
            />
          }
        >
          Open prompts in AmICited
        </Button>
      ) : (
        <AmicitedPlanLink plan={plan} asButton />
      )}
    </section>
  );
}
