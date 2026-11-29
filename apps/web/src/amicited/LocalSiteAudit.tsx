import { useState } from "react";
import { useAtomValue } from "@effect/atom-react";
import { createEnvironmentRpcCommand } from "@t3tools/client-runtime/state/runtime";
import type { EnvironmentId } from "@t3tools/contracts";
import { MarketingResult, marketingToolResult } from "@amicited/ui-marketing";
import { Button } from "../components/ui/button";
import { connectionAtomRuntime } from "../connection/runtime";
import { useAtomCommand } from "../state/use-atom-command";

const runTool = createEnvironmentRpcCommand(connectionAtomRuntime, {
  tag: "amicited.tools.run",
  label: "website-audit:run",
});

export function LocalSiteAudit({
  environmentId,
  hostname,
}: {
  environmentId: EnvironmentId;
  hostname: string;
}) {
  const canRun = useAtomValue(runTool.permissionAtom(environmentId));
  const run = useAtomCommand(runTool);
  const [running, setRunning] = useState(false);
  const [result, setResult] = useState<ReturnType<typeof marketingToolResult>>(null);
  const [failed, setFailed] = useState(false);

  async function audit() {
    setRunning(true);
    setFailed(false);
    const response = await run({
      environmentId,
      input: { name: "seo.site.audit", input: { url: `https://${hostname}` } },
    });
    const next = response._tag === "Success" ? marketingToolResult(response.value) : null;
    setResult(next);
    setFailed(next === null);
    setRunning(false);
  }

  return (
    <section className="rounded-lg border bg-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold">Website audit for {hostname}</h2>
          <p className="text-sm text-muted-foreground">
            Check crawler access, sitemap, metadata, structured data and HTTPS for free.
          </p>
        </div>
        <Button
          variant="outline"
          size="sm"
          disabled={!canRun || running}
          onClick={() => void audit()}
        >
          {running ? "Auditing…" : "Run local audit"}
        </Button>
      </div>
      {failed && <p role="alert">Could not run the website audit. Try again.</p>}
      {result && <MarketingResult result={result} />}
    </section>
  );
}
