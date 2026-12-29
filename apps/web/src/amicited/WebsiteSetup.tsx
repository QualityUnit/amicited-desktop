import type { ReactNode } from "react";
import { setupCountries, setupCountry } from "@amicited/cloud-client/setup";
import { ArrowRight, ChevronDown } from "lucide-react";
import { Button } from "../components/ui/button";
import { SetupAccountSwitch } from "./amicitedAccount";
import { CountryMenu, useWorkspacePlan } from "./amicitedPlan";
import { countryName, useTracking } from "./amicitedTracking";
import { SetupLayout } from "./SetupLayout";
function WebsiteCountry({ workspaceId }: { workspaceId: string | undefined }) {
  const { snapshot, loaded } = useTracking();
  const plan = useWorkspacePlan(workspaceId);
  if (!loaded) return null;
  const { country, usage } = snapshot;
  const name = countryName(country);
  return (
    <div data-am="am-website-country">
      Target country
      <CountryMenu
        country={country}
        name={name}
        plan={plan}
        left={Math.max(0, usage.limit - usage.used)}
        limit={usage.limit}
        trigger={
          <Button
            variant="outline"
            size="xl"
            aria-label={`Target country, ${name} (this computer)`}
          />
        }
      >
        {name} (this computer) <ChevronDown aria-hidden="true" />
      </CountryMenu>
    </div>
  );
}

type Market = { country: string | undefined; setCountry(country: string): void };
function CloudCountry({ country, setCountry }: Market) {
  const options = setupCountries
    .map((code) => ({ code, name: countryName(code) }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  return (
    <label data-am="am-website-country">
      Target country
      <select value={country} onChange={(event) => setCountry(event.target.value)}>
        {options.map(({ code, name }) => (
          <option key={code} value={code}>
            {name}
          </option>
        ))}
      </select>
    </label>
  );
}
export type WebsiteSetupOptions = {
  market?: Market | undefined;
  back(): void;
  backLabel: string;
  extra: ReactNode;
};

export function WebsiteSetup({
  market,
  website,
  workspace,
  workspaceId,
  form,
  paid,
  ready,
  busy,
  back,
  backLabel,
  extra,
}: WebsiteSetupOptions & {
  website: string;
  workspace: ReactNode;
  workspaceId: string | undefined;
  form: ReactNode;
  paid: boolean;
  ready: boolean;
  busy: boolean;
}) {
  return (
    <SetupLayout
      step="website"
      cloud={!!market}
      needsProfile
      title="What’s your website?"
      summary={
        paid ? "Track your brand in AI answers." : "We’ll suggest questions for your first check."
      }
      actions={workspace}
      back={back}
      backLabel={backLabel}
      busy={busy}
    >
      {form}
      {market ? (
        <CloudCountry {...market} country={market.country ?? setupCountry(website)} />
      ) : (
        !paid && <WebsiteCountry workspaceId={workspaceId} />
      )}
      <Button type="submit" form="amicited-onboarding-domain" size="xl" disabled={!ready}>
        Continue <ArrowRight aria-hidden="true" />
      </Button>
      <SetupAccountSwitch disabled={busy} />
      {extra}
    </SetupLayout>
  );
}
