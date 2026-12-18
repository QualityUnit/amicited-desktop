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

export function shiftedMetaDay(day: string, by: 1 | -1) {
  return new Date(Date.parse(day) + by * 86400000).toISOString().slice(0, 10);
}
export function metaHistoryFilters(start?: string, end?: string): Record<string, string> {
  if (end === undefined && start === undefined) return {};
  if (!start || !end || !isMetaMonthRange(start, end))
    throw new Error("Invalid Meta history date.");
  return {
    active_status: "all",
    "start_date[min]": start,
    "start_date[max]": shiftedMetaDay(end, 1),
  };
}
