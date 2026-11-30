import type { TrackingRun } from "@amicited/cloud-client/tracking";
import { engineLabel } from "./trackingPresentation";

const newIssueUrl = "https://github.com/QualityUnit/amicited-desktop/issues/new";
const maxUrlLength = 6000;

/** A finished ask did not answer, or the run itself ended badly. */
export function runHasError(run: TrackingRun) {
  return (
    run.status === "interrupted" ||
    run.outcome === "failed" ||
    run.answers.some((a) => a.status !== "answered")
  );
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * A prefilled GitHub issue for a failing check. The tracker is public, so it names AI apps,
 * steps, statuses and reasons only; `redact` scrubs the website and prompts from reasons.
 */
export function githubIssueUrl(
  run: TrackingRun,
  app: { version: string; surface: string; platform: string },
  redact: readonly string[] = [],
) {
  const terms = redact.map((t) => t.trim()).filter((t) => t.length > 2);
  const scrub = (text: string) =>
    terms
      .reduce(
        (out, term) => out.replace(new RegExp(escapeRegExp(term), "gi"), "[redacted]"),
        text.replace(/\s+/g, " ").trim(),
      )
      .slice(0, 300);
  const failed = run.answers.filter((a) => a.status !== "answered");
  const apps = [...new Set(failed.map((a) => engineLabel(a.engine)))];
  const title = apps.length
    ? `AI visibility check failed: ${apps.join(", ")}`
    : `AI visibility check ${run.status}`;
  const answered = run.answers.length - failed.length;
  const head = [
    `- App: ${app.version} (${app.surface}, ${app.platform})`,
    `- Day: ${run.day}`,
    `- Run: ${run.status}${run.outcome ? ` (${run.outcome})` : ""}, ${answered} of ${run.total} answered`,
    ...(run.status === "running" && run.current
      ? [`- Asking now: ${engineLabel(run.current.engine)}, step ${run.current.step}`]
      : []),
  ];
  const line = (a: TrackingRun["answers"][number]) =>
    `- ${engineLabel(a.engine)}: ${a.status}${a.reason ? ` · ${scrub(a.reason)}` : ""}`;
  const url = (lines: string[]) =>
    `${newIssueUrl}?${new URLSearchParams({ title, body: lines.join("\n") })}`;
  const lines = [...head, ...(failed.length ? ["", "Failed asks:"] : [])];
  for (const [index, answer] of failed.entries()) {
    const rest = failed.length - index - 1;
    const next = [...lines, line(answer)];
    const more = rest ? [...next, `- and ${rest} more`] : next;
    if (url(more).length > maxUrlLength) {
      lines.push(`- and ${failed.length - index} more`);
      break;
    }
    lines.push(line(answer));
  }
  return url(lines);
}
