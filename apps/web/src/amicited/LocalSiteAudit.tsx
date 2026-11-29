import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { auditFindings, type LocalAudit } from "@amicited/cloud-client/issues";
import type { EnvironmentId } from "@t3tools/contracts";
import { MarketingResult, marketingToolResult } from "@amicited/ui-marketing";
import { Collapsible, CollapsiblePanel, CollapsibleTrigger } from "../components/ui/collapsible";
import { Button } from "../components/ui/button";
import { useAtomCommand } from "../state/use-atom-command";
import { addFindingCommand, localAuditCommand, useIssues } from "./siteAuditState";

export function LocalSiteAudit({
  environmentId,
  projectId,
  hostname,
  expandedInitially = false,
}: {
  environmentId: EnvironmentId;
  projectId: string;
  hostname: string;
  expandedInitially?: boolean;
}) {
  const canRun = useAtomValue(localAuditCommand.permissionAtom(environmentId));
  const canAdd = useAtomValue(addFindingCommand.permissionAtom(environmentId));
  const run = useAtomCommand(localAuditCommand);
  const add = useAtomCommand(addFindingCommand);
  const snapshot = useIssues(environmentId);
  const saved = snapshot.localAudits?.find(
    (row) => row.projectId === projectId && row.hostname === hostname,
  );
  const [completed, setCompleted] = useState<LocalAudit>();
  const [expanded, setExpanded] = useState(expandedInitially);
  const [running, setRunning] = useState(false);
  const [adding, setAdding] = useState<string>();
  const [added, setAdded] = useState<string[]>([]);
  const [error, setError] = useState("");
  const audit = saved && (!completed || saved.checkedAt >= completed.checkedAt) ? saved : completed;
  const result = marketingToolResult(audit?.result);
  const actionable = new Map(
    auditFindings(result?.output)
      ?.filter((finding) => finding.status === "warn" || finding.status === "fail")
      .map((finding) => [JSON.stringify([finding.group, finding.title]), finding.fingerprint]),
  );

  async function check() {
    setRunning(true);
    setError("");
    const response = await run({ environmentId, input: { projectId } });
    if (response._tag === "Success") {
      setCompleted(response.value.audit);
      setExpanded(true);
    } else setError("Could not check the website. Make sure it’s reachable and try again.");
    setRunning(false);
  }

  async function saveFinding(fingerprint: string, auditId: string) {
    setAdding(fingerprint);
    setError("");
    const response = await add({ environmentId, input: { projectId, fingerprint, auditId } });
    if (response._tag === "Success") setAdded((rows) => [...rows, fingerprint]);
    else setError("Could not add this finding. Open the latest audit and try again.");
    setAdding(undefined);
  }

  return (
    <section data-spotlight="local-audit" className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Website audit for {hostname}</h2>
          <p className="text-sm text-muted-foreground">
            Check crawler access, sitemap, metadata, structured data and HTTPS for free from this
            computer.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!canRun || running}
          onClick={() => void check()}
        >
          {running ? "Auditing…" : audit ? "Run again" : error ? "Retry audit" : "Run local audit"}
        </Button>
      </div>
      {running && (
        <p role="status" className="text-sm text-muted-foreground">
          Checking the public website…
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
          {audit && " Showing the last saved result."}
        </p>
      )}
      {result && audit && (
        <Collapsible open={expanded} onOpenChange={setExpanded}>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <CollapsibleTrigger render={<Button size="sm" variant="ghost" />}>
              {expanded ? "Hide audit result" : "View saved audit"}
            </CollapsibleTrigger>
            <span className="text-xs text-muted-foreground">
              Checked {new Date(audit.checkedAt).toLocaleString()}
            </span>
          </div>
          <CollapsiblePanel>
            <MarketingResult
              result={result}
              renderFindingAction={(finding) => {
                if (finding.status !== "fail" && finding.status !== "warn") return null;
                const fingerprint = actionable.get(JSON.stringify([finding.group, finding.title]));
                if (!fingerprint) return null;
                const tracked =
                  added.includes(fingerprint) ||
                  snapshot.issues.some(
                    (issue) => issue.projectId === projectId && issue.fingerprint === fingerprint,
                  );
                return tracked ? (
                  <span className="text-xs text-muted-foreground">In Issues</span>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Add issue for ${finding.title}`}
                    disabled={!canAdd || adding !== undefined || running}
                    onClick={() => void saveFinding(fingerprint, result.id)}
                  >
                    {adding === fingerprint ? "Adding…" : "Add issue"}
                  </Button>
                );
              }}
            />
          </CollapsiblePanel>
        </Collapsible>
      )}
    </section>
  );
}
