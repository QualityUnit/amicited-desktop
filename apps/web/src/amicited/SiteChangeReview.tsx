import { DomainName } from "~/amicited/DomainLogo";
import { useState } from "react";
import type { RunId, ScopedThreadRef } from "@t3tools/contracts";
import { cmsLabel } from "@amicited/cloud-client/domainModel";
import type { Domain } from "@amicited/cloud-client/domains";
import ChatMarkdown from "../components/ChatMarkdown";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPanel,
  DialogPopup,
  DialogTitle,
} from "../components/ui/dialog";
import { toastManager } from "../components/ui/toast";
import { useThreadPreviewState } from "../previewStateStore";
import { useRightPanelStore } from "../rightPanelStore";
import { useIssues } from "./siteAuditState";

function summarySection(reply: string, title: string) {
  const lines = reply.split("\n");
  const index = lines.findIndex(
    (line) =>
      line
        .replace(/^#+\s+/, "")
        .trim()
        .toLowerCase() === title,
  );
  if (index === -1) return "";
  const end = lines.findIndex((line, i) => i > index && /^#{1,6}\s/.test(line));
  return lines
    .slice(index + 1, end === -1 ? undefined : end)
    .join("\n")
    .trim();
}

export function SiteChangeReview({
  threadRef,
  domain,
  reply,
  changedRun,
  canOpenPreview,
}: {
  threadRef: ScopedThreadRef;
  domain: Domain | undefined;
  reply: string | undefined;
  changedRun: RunId | undefined;
  canOpenPreview: boolean;
}) {
  const snapshot = useIssues(threadRef.environmentId);
  const issue = snapshot.issues.find(
    (row) => row.projectId === domain?.projectId && row.threadId === threadRef.threadId,
  );
  const previews = useThreadPreviewState(threadRef);
  const preview = canOpenPreview
    ? Object.values(previews.sessions).find(
        (tab) =>
          tab.navStatus._tag === "Success" &&
          /^https?:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?=[:/]|$)/i.test(tab.navStatus.url),
      )
    : undefined;
  const [open, setOpen] = useState(false);
  if (!domain || (!changedRun && (!reply || (domain.siteFiles && !issue)))) return null;
  const content = reply ?? "";
  const page =
    summarySection(content, "affected page") ||
    /^Page: (https?:\/\/[^\s]+)\n/.exec(issue?.body ?? "")?.[1];
  const summary = summarySection(content, "visitor-facing change");
  const copy = summarySection(content, "copy-ready content");
  const steps = summarySection(content, "cms steps");
  if (!issue && !changedRun && (!page || !summary || (!copy && !steps))) return null;
  const copyOnly = !changedRun && !domain.siteFiles && Boolean(copy);
  const title = copyOnly
    ? "Copy ready to paste"
    : changedRun
      ? "Review website changes"
      : "Assistant’s proposal";
  const diff = () => useRightPanelStore.getState().open(threadRef, "diff");
  const openPreview = () => {
    if (preview) useRightPanelStore.getState().openBrowser(threadRef, preview.tabId);
  };
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-2xl border bg-card px-4 py-3 text-sm shadow-sm [--control-radius:9999px]">
      <div className="min-w-0 flex-1">
        <p className="truncate font-medium">{page || issue?.title || "Website changes"}</p>
        <p className="line-clamp-2 text-muted-foreground">
          {copyOnly
            ? "Copy ready to paste · no local files changed"
            : summary ||
              (changedRun
                ? "Local file changes are ready to review."
                : "Review the assistant’s proposal.")}
        </p>
      </div>
      <Button size="sm" onClick={() => setOpen(true)}>
        {copyOnly ? "Open copy" : changedRun ? "Review changes" : "View proposal"}
      </Button>
      {preview && (
        <Button size="xs" variant="ghost" onClick={openPreview}>
          Open local preview
        </Button>
      )}
      {changedRun && (
        <Button size="xs" variant="outline" onClick={diff}>
          Changed files
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogPopup className="sm:row-span-full sm:row-start-1 sm:h-full sm:max-w-md sm:justify-self-end">
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <p className="text-sm font-medium">
              {page || issue?.title || <DomainName hostname={domain.hostname} />}
            </p>
            {summary && <p className="my-2 text-sm">{summary}</p>}
            <p className="my-2 text-sm text-muted-foreground">
              {copyOnly
                ? "No local files changed. Paste the content into your CMS."
                : changedRun
                  ? "Local edits · live status unverified"
                  : "Proposed changes · live status unverified"}
            </p>
            {!domain.siteFiles && (copy || steps) ? (
              <>
                {copy && (
                  <section className="my-3">
                    <h3 className="mb-2 text-sm font-medium">Copy-ready content</h3>
                    <ChatMarkdown text={copy} cwd={undefined} />
                    <Button
                      size="xs"
                      variant="outline"
                      onClick={() => {
                        void navigator.clipboard.writeText(copy).then(
                          () => toastManager.add({ type: "success", title: "Copied content" }),
                          () =>
                            toastManager.add({
                              type: "error",
                              title: "Could not copy. Select the content to copy it.",
                            }),
                        );
                      }}
                    >
                      Copy content
                    </Button>
                  </section>
                )}
                {steps && (
                  <section className="my-3">
                    <h3 className="mb-2 text-sm font-medium">
                      {domain.cms && domain.cms !== "unknown" ? cmsLabel(domain.cms) : "CMS"} steps
                    </h3>
                    <ChatMarkdown text={steps} cwd={undefined} />
                  </section>
                )}
              </>
            ) : content ? (
              <details className="my-3 text-sm">
                <summary>Assistant’s reply</summary>
                <ChatMarkdown text={content} cwd={undefined} />
              </details>
            ) : null}
            <div className="flex flex-wrap gap-2 [--control-radius:9999px]">
              {preview && (
                <Button
                  size="sm"
                  onClick={() => {
                    setOpen(false);
                    openPreview();
                  }}
                >
                  Open local preview
                </Button>
              )}
              {changedRun && (
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setOpen(false);
                    diff();
                  }}
                >
                  View file diff
                </Button>
              )}
            </div>
          </DialogPanel>
        </DialogPopup>
      </Dialog>
    </div>
  );
}
