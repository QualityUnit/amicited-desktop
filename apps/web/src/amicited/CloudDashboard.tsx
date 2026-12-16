import { useState, type ReactNode } from "react";
import { ArrowUpRightIcon } from "lucide-react";
import { SignalMark } from "@amicited/ui-marketing";
import { Button } from "../components/ui/button";
import { createLocalApi } from "../localApi";
import { cn } from "../lib/utils";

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
  compact = false,
}: {
  url: string;
  title: ReactNode;
  description: string;
  action: string;
  /** A line under the action, such as when answers last synced. */
  status?: ReactNode;
  compact?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const open = () => {
    setFailed(false);
    createLocalApi()
      .shell.openExternal(url)
      .catch(() => setFailed(true));
  };
  return (
    <section
      aria-label="AmICited dashboard"
      className={cn(
        "group relative grid overflow-hidden rounded-xl border bg-linear-to-br from-primary/10 via-card to-card",
        compact ? "gap-4 p-4 sm:grid-cols-[1fr_auto]" : "gap-6 p-6 md:grid-cols-[1fr_17rem]",
      )}
    >
      <div className="flex min-w-0 flex-col items-start gap-2">
        <span className="flex items-center gap-1.5 text-xs font-medium text-primary">
          <SignalMark size={14} />
          AmICited dashboard
        </span>
        <h2 className={cn("font-semibold text-balance", compact ? "text-sm" : "text-lg")}>
          {title}
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">{description}</p>
        <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button size={compact ? "sm" : "default"} onClick={open}>
            {action}
            <ArrowUpRightIcon />
          </Button>
          {failed ? (
            <span role="alert" className="text-xs text-destructive-foreground">
              Could not open your browser
            </span>
          ) : (
            status && <span className="text-xs text-muted-foreground">{status}</span>
          )}
        </div>
      </div>
      {!compact && <ChartPreview onOpen={open} />}
    </section>
  );
}

/** A drawing of the dashboard's charts, not data: it shows what waits behind the link. */
function ChartPreview({ onOpen }: { onOpen(): void }) {
  return (
    <button
      type="button"
      tabIndex={-1}
      aria-hidden
      onClick={onOpen}
      className="hidden cursor-pointer self-center rounded-lg border bg-background/80 p-3 shadow-sm transition-transform duration-200 group-hover:-translate-y-0.5 md:block"
    >
      <svg viewBox="0 0 240 120" className="w-full text-muted-foreground">
        {[20, 50, 80, 110].map((y) => (
          <line key={y} x1="0" x2="240" y1={y} y2={y} stroke="currentColor" strokeOpacity="0.12" />
        ))}
        <polyline
          points="0,92 30,86 60,88 90,70 120,74 150,56 180,52 210,38 240,30"
          fill="none"
          className="stroke-primary"
          strokeWidth="2.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polyline
          points="0,60 30,64 60,58 90,62 120,66 150,63 180,70 210,68 240,72"
          fill="none"
          className="stroke-success"
          strokeWidth="1.5"
          strokeOpacity="0.8"
          strokeLinecap="round"
        />
        <polyline
          points="0,98 30,100 60,94 90,96 120,90 150,92 180,88 210,90 240,86"
          fill="none"
          className="stroke-warning"
          strokeWidth="1.5"
          strokeOpacity="0.8"
          strokeLinecap="round"
        />
        {[30, 90, 150, 210].map((x, i) => (
          <circle key={x} cx={x} cy={[86, 70, 56, 38][i]} r="3" className="fill-primary" />
        ))}
      </svg>
      <div className="mt-2 flex flex-col gap-1.5">
        {[78, 54, 36].map((width, i) => (
          <span key={width} className="flex items-center gap-2">
            <span
              className={cn("size-1.5 rounded-full", ["bg-primary", "bg-success", "bg-warning"][i])}
            />
            <span className="h-1.5 rounded-full bg-muted" style={{ width: `${width}%` }} />
          </span>
        ))}
      </div>
    </button>
  );
}
