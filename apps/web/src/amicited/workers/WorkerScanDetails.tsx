import type { WorkerScanHistory, WorkerScanProgress } from "@amicited/cloud-client/workers";
import { formatDateTimeShort } from "@t3tools/shared/usageFormat";

const outcomes = {
  complete: "Scan completed",
  unchanged: "Page unchanged",
  incomplete: "Scan incomplete",
  denied: "Access denied",
  failed: "Scan failed",
  submission_failed: "Scan submission failed",
  cancelled: "Scan cancelled",
} satisfies Record<WorkerScanHistory["outcome"], string>;

export function WorkerScanDetails({
  scan,
  finishedAt,
}: {
  scan: WorkerScanProgress | WorkerScanHistory;
  finishedAt?: string;
}) {
  const values = [
    scan.downloadedBytes === undefined
      ? null
      : `${scan.downloadedBytes.toLocaleString()} bytes downloaded`,
    scan.linkCount === undefined ? null : `${scan.linkCount.toLocaleString()} external links`,
    scan.targetDomainCount === undefined
      ? null
      : `${scan.targetDomainCount.toLocaleString()} distinct target domains`,
  ].filter(Boolean);
  return (
    <div className="space-y-0.5 text-xs text-muted-foreground">
      {"outcome" in scan ? <p>{outcomes[scan.outcome]}</p> : null}
      {scan.target ? (
        <p className="break-all">
          {scan.target.domain}
          {scan.target.path}
        </p>
      ) : null}
      {values.length ? <p>{values.join(" · ")}</p> : null}
      {scan.startedAt ? (
        <p>
          Started <time dateTime={scan.startedAt}>{formatDateTimeShort(scan.startedAt)}</time>
        </p>
      ) : null}
      {finishedAt ? (
        <p>
          Finished <time dateTime={finishedAt}>{formatDateTimeShort(finishedAt)}</time>
        </p>
      ) : null}
    </div>
  );
}
