import type {
  WorkerActivity,
  WorkerAdPlatform,
  WorkerHistory,
  WorkerKind,
  WorkerScanHistory,
  WorkerSnapshot,
} from "@amicited/cloud-client/workers";
import { makeWindow } from "@t3tools/shared/usageFormat";

export const workerKinds = {
  "ads.discover": "Public ad discovery",
  "website.extract_content": "Website content",
  "website.extract_links": "Website links",
  "website.discover_external_links": "Partner link scans",
  "website.extract_metadata": "Page metadata",
  "website.extract_sitemap": "Website sitemap",
  "website.extract_structured_data": "Structured data",
  "website.check_broken_links": "Broken links",
} satisfies Record<WorkerKind, string>;

export const workerAdPlatforms = {
  apple: "Apple",
  booking: "Booking.com",
  google: "Google",
  linkedin: "LinkedIn",
  meta: "Meta",
  microsoft: "Microsoft",
  pinterest: "Pinterest",
  snapchat: "Snapchat",
  x: "X",
} satisfies Record<WorkerAdPlatform, string>;

export function adSearchOutcome(ad: NonNullable<WorkerHistory["adDiscovery"]>) {
  const platform = workerAdPlatforms[ad.platform];
  switch (ad.outcome) {
    case "completed":
      return `${platform} · ${ad.matchCount === 0 ? "No matches" : ad.matchCount === 1 ? "1 ad found" : `${ad.matchCount} ads found`}`;
    case "access_denied":
      return `${platform} · Access denied`;
    case "unavailable":
      return `${platform} · Source unavailable`;
    case "failed":
      return `${platform} · Search failed`;
  }
}

const AD_SEARCH_INDICATOR_WINDOW = 30 * 60_000;

export function latestAdSearch(history: readonly WorkerHistory[], now: string) {
  const cutoff = Date.parse(now) - AD_SEARCH_INDICATOR_WINDOW;
  const recent = history.filter((item) => Date.parse(item.finishedAt) >= cutoff);
  const latest = recent.find((item) => item.adDiscovery)?.adDiscovery;
  if (
    !latest ||
    latest.outcome === "failed" ||
    !latest.searchId ||
    (latest.outcome === "completed" && latest.matchCount > 0)
  )
    return latest;
  const withMatches = recent.find(
    ({ adDiscovery }) =>
      adDiscovery?.outcome === "completed" &&
      adDiscovery.searchId === latest.searchId &&
      adDiscovery.matchCount > 0,
  )?.adDiscovery;
  return withMatches ?? latest;
}

export const profileNames = {
  mobile: "Mobile data",
  wifi: "Wi-Fi & Ethernet",
  unknown: "Unknown connection",
} satisfies Record<WorkerSnapshot["profile"], string>;

export const outcomes = {
  complete: "Scan completed",
  unchanged: "Page unchanged",
  incomplete: "Scan incomplete",
  denied: "Access denied",
  failed: "Scan failed",
  submission_failed: "Scan submission failed",
  cancelled: "Scan cancelled",
} satisfies Record<WorkerScanHistory["outcome"], string>;

export function formatScanBytes(value: number) {
  if (value < 1024) return `${value} B`;
  if (value < 1024 ** 2) return `${Math.round(value / 1024)} KB`;
  return `${(value / 1024 ** 2).toFixed(1)} MB`;
}

export const isExecuting = (worker: WorkerActivity) =>
  worker.assignmentId !== null &&
  worker.step !== "waiting" &&
  worker.step !== "finished" &&
  worker.step !== "failed";

export function workerSlots(snapshot: WorkerSnapshot) {
  const earnings = snapshot.earnings?.slots ?? [];
  const slots = new Set([
    ...Array.from({ length: snapshot.maxWorkers }, (_, index) => index + 1),
    ...snapshot.workers.map(({ slot }) => slot),
    ...earnings.map(({ slot }) => slot),
    ...snapshot.history.map(({ slot }) => slot),
  ]);
  return [...slots]
    .sort((a, b) => a - b)
    .map((slot) => ({
      slot,
      activity: snapshot.workers.find((worker) => worker.slot === slot),
      earnedToday: earnings.find((worker) => worker.slot === slot)?.earnedToday ?? 0,
      earnedAllTime: earnings.find((worker) => worker.slot === slot)?.earnedAllTime ?? 0,
    }));
}

const credits = new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 2,
  maximumFractionDigits: 6,
});
export const formatCredits = (amount: number) => credits.format(amount);

const amount = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
export const formatMbps = (mbps: number) => `${amount.format(mbps)} Mbps`;
export const formatVolume = (bytes: number) =>
  bytes >= 1_000_000_000
    ? `${amount.format(bytes / 1_000_000_000)} GB`
    : `${amount.format(bytes / 1_000_000)} MB`;

export function displayEarnings(snapshot: WorkerSnapshot | null, offline: boolean, now: string) {
  const earnings = snapshot?.earnings ?? null;
  const today = makeWindow(1, new Date(now)).untilDay;
  const hasToday = earnings?.day === today;
  if (earnings && (offline || snapshot?.earningsStatus === "stale"))
    return { hasToday, notice: "Last synced earnings" };
  if (earnings && snapshot?.earningsStatus === "fresh" && hasToday)
    return { hasToday, notice: null };
  return {
    hasToday: false,
    notice:
      offline || snapshot?.earningsStatus === "unavailable"
        ? "Earnings unavailable"
        : "Loading earnings…",
  };
}

export const communityTerms =
  "Independent checks of public links are unpaid. Each eligible partner page scanned for another workspace earns 0.001 credits. Other eligible community tasks earn 50% of the credits charged. Rewards are verified, may be held for review, and become available after a variable hold. Earned credits can only be used for AmICited services.";
