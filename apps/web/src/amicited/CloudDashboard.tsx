import { useState, type ReactNode } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { SignalMark } from "@amicited/ui-marketing";
import { Button } from "../components/ui/button";
import { createLocalApi } from "../localApi";

/**
 * Charts and history for cloud data live in AmICited, the one place they are computed; the
 * desktop links there instead of drawing its own. Opens in the user's browser, where they are
 * already signed in to AmICited.
 */
export function CloudDashboard({
  url,
  title,
  description,
  action,
  status,
}: {
  url: string;
  title: ReactNode;
  description: ReactNode;
  action: string;
  /** Optional link to a specific result. */
  status?: ReactNode;
}) {
  return (
    <section
      aria-label="AmICited dashboard"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex min-w-0 flex-1 basis-64 flex-col gap-1">
        <h2 className="flex items-center gap-2 text-sm font-medium">
          <SignalMark size={16} />
          <span>{title}</span>
        </h2>
        <div className="text-sm text-muted-foreground">{description}</div>
        {status && <div className="text-xs text-muted-foreground">{status}</div>}
      </div>
      <DashboardButton url={url} action={action} />
    </section>
  );
}

export function DashboardButton({
  url,
  action,
  prominent = false,
}: {
  url: string;
  action: string;
  prominent?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    setFailed(false);
    createLocalApi()
      .shell.openExternal(url)
      .catch(() => setFailed(true));
  };
  return (
    <div className={prominent ? "flex flex-col gap-1" : "flex flex-col items-start gap-1"}>
      <Button size={prominent ? "xl" : "default"} onClick={open}>
        {action}
        <ArrowUpRightIcon />
      </Button>
      {failed && (
        <span role="alert" className="text-xs text-destructive-foreground">
          Could not open your browser
        </span>
      )}
    </div>
  );
}
