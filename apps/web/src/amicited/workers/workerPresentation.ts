import type { WorkerActivity, WorkerKind, WorkerSnapshot } from "@amicited/cloud-client/workers";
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

export const profileNames = {
  mobile: "Mobile data",
  wifi: "Wi-Fi & Ethernet",
  unknown: "Unknown connection",
} satisfies Record<WorkerSnapshot["profile"], string>;

export const steps = {
  waiting: "Waiting for a task",
  loading: "Loading page",
  rendering: "Rendering page",
  extracting: "Extracting results",
  submitting: "Submitting results",
  finished: "Finished",
  failed: "Failed",
} satisfies Record<WorkerActivity["step"], string>;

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
  "Earn 50% of the credits charged for eligible tasks from other workspaces. Rewards are verified, may be held for review, and become available after a variable hold. Earned credits can only be used for AmICited services.";
