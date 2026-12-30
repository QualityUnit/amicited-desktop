import type { ReactNode } from "react";
import { setupCountries, setupCountry } from "@amicited/cloud-client/setup";
import { ArrowRight, Check, ChevronDown } from "lucide-react";
import { Button } from "../components/ui/button";
import {
  Combobox,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxPopup,
  ComboboxSearchInput,
  ComboboxTrigger,
} from "../components/ui/combobox";
import { SetupAccountSwitch } from "./amicitedAccount";
import { CountryMenu, useWorkspacePlan } from "./amicitedPlan";
import { countryName, useTracking } from "./amicitedTracking";
import { SetupLayout } from "./SetupLayout";

function WebsiteCountry({ workspaceId }: { workspaceId: string | undefined }) {
  const { snapshot, loaded } = useTracking();
  const plan = useWorkspacePlan({ workspaceId });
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
function CountryLabel({ code, name }: { code: string; name: string }) {
  // ISO country codes map to pairs of Unicode regional indicators starting at U+1F1E6.
  const flag = String.fromCodePoint(
    ...Array.from(code, (letter) => 0x1f1e6 + letter.charCodeAt(0) - 65),
  );
  return (
    <>
      <span aria-hidden="true" className="text-base">
        {flag}
      </span>
      <span className="truncate">{name}</span>
    </>
  );
}

function CloudCountry({ country, setCountry, busy }: Market & { busy: boolean }) {
  const options = setupCountries
    .map((code) => ({ code, name: countryName(code) }))
    .toSorted((a, b) => a.name.localeCompare(b.name));
  const selected = options.find((option) => option.code === country) ?? null;
  return (
    <div data-am="am-website-country">
      Target country
      <Combobox
        items={options}
        value={selected}
        disabled={busy}
        autoHighlight
        itemToStringLabel={(item) => item.name}
        itemToStringValue={(item) => item.code}
        onValueChange={(item) => {
          if (item) setCountry(item.code);
        }}
      >
        <ComboboxTrigger
          aria-label="Target country"
          render={<Button type="button" variant="outline" size="xl" />}
        >
          {selected && <CountryLabel {...selected} />}
          <ChevronDown aria-hidden="true" />
        </ComboboxTrigger>
        <ComboboxPopup data-am="am-country-options" className="w-(--anchor-width)">
          <ComboboxSearchInput aria-label="Search countries" placeholder="Search countries" />
          <ComboboxEmpty>No matching countries.</ComboboxEmpty>
          <ComboboxList>
            {(item: (typeof options)[number]) => (
              <ComboboxItem key={item.code} value={item}>
                <CountryLabel {...item} />
                {item.code === country && <Check aria-hidden="true" className="ml-auto" />}
              </ComboboxItem>
            )}
          </ComboboxList>
        </ComboboxPopup>
      </Combobox>
    </div>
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
        <CloudCountry {...market} busy={busy} country={market.country ?? setupCountry(website)} />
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
