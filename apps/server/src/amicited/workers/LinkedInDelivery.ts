import { dateField, day } from "./AdProviderData.ts";
import { AD_COUNTRY_CODES } from "@amicited/cloud-client/adCountry";
import type { DefaultTreeAdapterTypes as Html } from "parse5";
import type { AdRecord } from "./WorkerProtocol.ts";

const display = new Intl.DisplayNames("en", { type: "region" });
const codes = new Map(AD_COUNTRY_CODES.map((code) => [display.of(code), code]));
const months = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function dateValue(value: string) {
  const match = /^([A-Z][a-z]{2}) (\d{1,2}), (20\d{2})$/.exec(value);
  if (!match) return null;
  const month = months.indexOf(match[1]!);
  if (month < 0) return null;
  const date = dateField(
    `${match[3]}-${String(month + 1).padStart(2, "0")}-${match[2]!.padStart(2, "0")}`,
  );
  return date && date <= day() ? date : null;
}

function dates(value: string) {
  const match = /^Ran from (.+?) to (.+)$/.exec(value);
  if (!match) return {};
  const first_seen = dateValue(match[1]!);
  const last_seen = dateValue(match[2]!);
  if (!first_seen || (last_seen && last_seen < first_seen)) return {};
  return last_seen || /^(present|today|now)$/i.test(match[2]!) ? { first_seen, last_seen } : {};
}

function magnitude(value: string) {
  const match = /^(\d{1,12}(?:\.\d{1,3})?)([kmb]?)$/.exec(value);
  if (!match) return null;
  const n = Number(match[1]) * 1000 ** ["", "k", "m", "b"].indexOf(match[2]!);
  return Number.isSafeInteger(n) && n <= 1e12 ? n : null;
}

function estimates(value: string) {
  const compact = value
    .toLowerCase()
    .replace(/\s/g, "")
    .replace(/(?<=\d),(?=\d{3}\b)/g, "");
  if (compact.startsWith("<")) {
    const ceiling = magnitude(compact.slice(1));
    return ceiling ? ([0, ceiling - 1] as const) : null;
  }
  if (compact.endsWith("+")) {
    const min = magnitude(compact.slice(0, -1));
    return min === null ? null : ([min, null] as const);
  }
  const parts = compact.split(/[-–—]/);
  if (parts.length > 2) return null;
  const min = magnitude(parts[0]!);
  const max = magnitude(parts.at(-1)!);
  return min !== null && max !== null && min <= max ? ([min, max] as const) : null;
}

type Evidence = NonNullable<AdRecord["linkedin_delivery"]>;
export function linkedinDelivery(
  nodes: Html.Element[],
  text: (node: Html.Node, limit: number) => string,
) {
  const countries = new Map<string, Evidence["countries"][number]>();
  const targeting: Evidence["targeting"][number][] = [];
  let period: ReturnType<typeof dates> = {};
  let range: ReturnType<typeof estimates> = null;
  for (const node of nodes) {
    const attr = (name: string) => node.attrs.find((a) => a.name === name)?.value ?? "";
    const classes = attr("class").split(/\s+/);
    if (classes.includes("about-ad__availability-duration")) period = dates(text(node, 100));
    if (node.tagName === "p" && text(node, 40) === "Total Impressions") {
      const siblings = node.parentNode?.childNodes.filter(
        (child): child is Html.Element => "tagName" in child && child.tagName === "p",
      );
      if (siblings?.length === 2 && siblings[0] === node) range = estimates(text(siblings[1]!, 64));
    }
    if (classes.includes("ad-analytics__country-impressions")) {
      const match = /^(.+), impressions (less than )?(\d{1,3})%$/.exec(attr("aria-label"));
      const country = codes.get(match?.[1]);
      if (match && country && Number(match[3]) <= 100 && (!match[2] || match[3] === "1"))
        countries.set(country, {
          country,
          percent: Number(match[3]),
          less_than: Boolean(match[2]),
        });
    }
    if (classes.includes("ad-targeting__segments") && targeting.length < 12) {
      if (!node.parentNode || !("parentNode" in node.parentNode)) continue;
      const heading = node.parentNode.parentNode?.childNodes.find(
        (child) => "tagName" in child && child.tagName === "h3",
      );
      const category = heading && text(heading, 64);
      const raw = node.childNodes
        .filter((child) => !("tagName" in child) || child.tagName !== "button")
        .map((child) => text(child, 1200))
        .join(" ");
      const match = /^Targeting (includes|excludes) (.+)$/i.exec(raw.trim());
      if (!category || !match || !/^[a-zA-Z &-]+$/.test(category)) continue;
      const values = match[2]!
        .split(/,\s+|\s+and\s+/)
        .map((v) => v.trim())
        .filter((v) => v.length > 0 && v.length <= 100 && !/[<>]/.test(v))
        .slice(0, 12);
      if (values.length)
        targeting.push({ category: category.slice(0, 51) + " · " + match[1], values });
    }
    if (node.tagName === "tr" && targeting.length < 12) {
      const cells = node.childNodes.filter(
        (child): child is Html.Element => "tagName" in child && child.tagName === "td",
      );
      if (cells.length !== 3) continue;
      const category = text(cells[0]!, 64);
      const values = ["Targeted", "Excluded"].filter((_, index) =>
        cells[index + 1]!.childNodes.some(
          (c) =>
            "tagName" in c &&
            c.tagName === "li-icon" &&
            c.attrs.some((a) => a.name === "type" && a.value === "check"),
        ),
      );
      if (values.length && /^[a-zA-Z &-]+$/.test(category)) targeting.push({ category, values });
    }
  }
  if (!range && !countries.size && !targeting.length) return period;
  return {
    ...period,
    linkedin_delivery: {
      impressions_min: range?.[0] ?? null,
      impressions_max: range?.[1] ?? null,
      countries: [...countries.values()],
      targeting,
    },
  };
}
