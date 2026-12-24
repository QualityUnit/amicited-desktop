export const META_PAGE_ID = /^[1-9][0-9]{4,23}$/u;
export const META_ARCHIVE_ID = /^[0-9]{5,24}$/u;
export const MAX_META_EXCLUDED_IDS = 1_000;

export function isMetaDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^[1-9]\d{3}-\d{2}-\d{2}$/u.test(value)) return false;
  const stamp = Date.parse(value);
  return Number.isFinite(stamp) && new Date(stamp).toISOString().slice(0, 10) === value;
}

export function isMetaMonthRange(start: unknown, end: unknown) {
  return (
    isMetaDay(start) && isMetaDay(end) && start <= end && start.slice(0, 7) === end.slice(0, 7)
  );
}

export function isMetaActiveRange(start: unknown, end: unknown) {
  return (
    isMetaDay(start) &&
    isMetaDay(end) &&
    start >= "2000-01-01" &&
    start <= end &&
    end <= new Date().toISOString().slice(0, 10)
  );
}

export function shiftedMetaDay(day: string, by: 1 | -1) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10);
}

export function restoreMetaActiveBounds(observed: URLSearchParams, requested: URLSearchParams) {
  const restore = (name: string, value: string) => {
    if (
      requested.get(name) === value &&
      observed.get(name) === "" &&
      observed.getAll(name).length === 1
    )
      observed.set(name, value);
  };
  restore("start_date[min]", "2000-01-01");
  restore("start_date[max]", shiftedMetaDay(new Date().toISOString().slice(0, 10), 1));
}

export function metaHistoryFilters(
  start?: string,
  end?: string,
  activeRange = false,
): Record<string, string> {
  if (!activeRange && end === undefined && start === undefined) return {};
  if (!start || !end || !(activeRange ? isMetaActiveRange : isMetaMonthRange)(start, end))
    throw new Error("Invalid Meta history date.");
  return {
    active_status: activeRange ? "active" : "all",
    ...(activeRange
      ? {
          is_targeted_country: "false",
          "sort_data[mode]": "relevancy_monthly_grouped",
          "sort_data[direction]": "desc",
        }
      : {}),
    "start_date[min]": start,
    "start_date[max]": shiftedMetaDay(end, 1),
  };
}

export const META_AGES = [
  "unknown",
  "13-17",
  "18-24",
  "25-34",
  "35-44",
  "45-54",
  "55-64",
  "65+",
] as const;

export function metaReachBreakdown(value: unknown) {
  if (typeof value !== "string" || !value || value.length > 512) return null;
  const seen = new Set<string>();
  const ages = [];
  let total = 0;
  for (const row of value.split(";")) {
    const [range, ...counts] = row.split(":");
    const age_range = META_AGES.find((age) => age === range);
    if (
      !age_range ||
      seen.has(age_range) ||
      counts.length !== 3 ||
      !counts.every((value) => /^(?:0|[1-9]\d{0,8}|1000000000)$/u.test(value))
    )
      return null;
    seen.add(age_range);
    const male = Number(counts[0]);
    const female = Number(counts[1]);
    const unknown = Number(counts[2]);
    total += male + female + unknown;
    if (total > 1_000_000_000) return null;
    ages.push({ age_range, male, female, unknown });
  }
  return { total, ages };
}
