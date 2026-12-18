import { publicAdCreativeImage, type AdLibraryCreative } from "@amicited/cloud-client/adLibrary";
import * as DateTime from "effect/DateTime";
import * as Option from "effect/Option";

import { Button } from "~/components/ui/button";
import { Input } from "~/components/ui/input";
import {
  Select,
  SelectItem,
  SelectPopup,
  SelectTrigger,
  SelectValue,
} from "~/components/ui/select";

export const emptyAdFilters = {
  advertiser: "",
  format: "",
  country: "",
  image: "",
  from: "",
  through: "",
};

export type AdFilters = typeof emptyAdFilters;

const facets = [
  { key: "advertiser", label: "Advertiser", all: "All advertisers" },
  { key: "format", label: "Format", all: "All formats" },
  { key: "country", label: "Country", all: "All countries" },
] as const;
const imageOptions = [
  { value: "", label: "Any preview" },
  { value: "yes", label: "With image" },
  { value: "no", label: "Without image" },
];
const dateFields = [
  { key: "from", label: "First seen from" },
  { key: "through", label: "First seen through" },
] as const;

function facetValue(ad: AdLibraryCreative, key: (typeof facets)[number]["key"]) {
  const name = ad[key]?.trim();
  return name && name.toLowerCase() !== "unknown" ? name : "";
}

export function invalidAdDates({ from, through }: AdFilters) {
  return Boolean(from && through && from > through);
}

function matchesDate(value: string | null, { from, through }: AdFilters) {
  if (!from && !through) return true;
  if (!value || !/^\d{4}-\d{2}-\d{2}$/u.test(value)) return false;
  const day = DateTime.make(value);
  return (
    Option.isSome(day) &&
    DateTime.formatIsoDateUtc(day.value) === value &&
    (!from || value >= from) &&
    (!through || value <= through)
  );
}

export function filterAds(ads: readonly AdLibraryCreative[], filters: AdFilters) {
  if (invalidAdDates(filters)) return [];
  return ads.filter(
    (ad) =>
      facets.every(({ key }) => !filters[key] || facetValue(ad, key) === filters[key]) &&
      (!filters.image ||
        Boolean(publicAdCreativeImage(ad.platform, ad.image_url)) === (filters.image === "yes")) &&
      matchesDate(ad.first_seen, filters),
  );
}

function FilterSelect({
  label,
  value,
  items,
  onChange,
}: {
  label: string;
  value: string;
  items: { value: string; label: string }[];
  onChange: (value: string) => void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <span className="text-xs font-medium">{label}</span>
      <Select items={items} value={value} onValueChange={(next) => onChange(next ?? "")}>
        <SelectTrigger aria-label={label} className="w-full min-w-0">
          <SelectValue />
        </SelectTrigger>
        <SelectPopup>
          {items.map((item) => (
            <SelectItem key={item.value} value={item.value}>
              {item.label}
            </SelectItem>
          ))}
        </SelectPopup>
      </Select>
    </div>
  );
}

export function AdLibraryFilters({
  ads,
  filters,
  onChange,
}: {
  ads: readonly AdLibraryCreative[];
  filters: AdFilters;
  onChange: (filters: AdFilters) => void;
}) {
  const active = Object.values(filters).some(Boolean);
  const invalid = invalidAdDates(filters);
  const update = (key: keyof AdFilters, value: string) => onChange({ ...filters, [key]: value });
  return (
    <fieldset className="min-w-0 space-y-3 rounded-lg border px-3 pb-3">
      <legend className="px-1 text-sm font-medium">Filter results</legend>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        {facets.map(({ key, label, all }) => {
          const values = [...new Set(ads.map((ad) => facetValue(ad, key)).filter(Boolean))].sort(
            (left, right) => left.localeCompare(right),
          );
          if (filters[key] && !values.includes(filters[key])) values.unshift(filters[key]);
          return (
            <FilterSelect
              key={key}
              label={label}
              value={filters[key]}
              items={[
                { value: "", label: all },
                ...values.map((value) => ({ value, label: value })),
              ]}
              onChange={(value) => update(key, value)}
            />
          );
        })}
        <FilterSelect
          label="Image preview"
          value={filters.image}
          items={imageOptions}
          onChange={(value) => update("image", value)}
        />
        {dateFields.map(({ key, label }) => (
          <label key={key} className="flex min-w-0 flex-col gap-1 text-xs font-medium">
            {label}
            <Input
              nativeInput
              type="date"
              value={filters[key]}
              aria-invalid={invalid || undefined}
              onChange={(event) => update(key, event.target.value)}
            />
          </label>
        ))}
      </div>
      {(active || invalid) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {invalid ? (
            <p role="alert" className="text-xs text-destructive">
              The first seen start date must be on or before the end date.
            </p>
          ) : filters.from || filters.through ? (
            <p className="text-xs text-muted-foreground">
              Ads without a first seen date are excluded.
            </p>
          ) : null}
          <Button
            size="compact"
            type="button"
            variant="ghost"
            className="ms-auto"
            onClick={() => onChange(emptyAdFilters)}
          >
            Clear filters
          </Button>
        </div>
      )}
    </fieldset>
  );
}
