import { PanelsTopLeftIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import { Button } from "~/components/ui/button";
import {
  Dialog,
  DialogHeader,
  DialogPopup,
  DialogTitle,
  DialogTrigger,
} from "~/components/ui/dialog";
import type { WorkersController } from "./workerRpc";

export function WorkerBrowserButton({
  slot,
  assignmentId,
  frame,
}: {
  slot: number;
  assignmentId: string;
  frame: WorkersController["frame"];
}) {
  const [open, setOpen] = useState(false);
  const [image, setImage] = useState<string | null>();
  const capture = useEffectEvent(() => frame(slot, assignmentId));

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Keep the frame capture timer running only while the preview is open.
  useEffect(() => {
    if (!open) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      if (!document.hidden) {
        const next = await capture().catch(() => null);
        if (stopped) return;
        setImage(next);
      }
      timer = setTimeout(() => void refresh(), 1000);
    };
    void refresh();
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [open]);

  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setImage(undefined);
        setOpen(value);
      }}
    >
      <DialogTrigger
        render={<Button size="icon-sm" variant="ghost" className="shrink-0" />}
        aria-label={`View Worker ${slot} browser`}
        title="View worker browser"
      >
        <PanelsTopLeftIcon aria-hidden="true" />
      </DialogTrigger>
      <DialogPopup className="sm:max-w-4xl">
        <DialogHeader>
          <DialogTitle>Worker {slot} · Browser preview</DialogTitle>
        </DialogHeader>
        <div className="grid aspect-[3/2] max-h-[70vh] w-full place-items-center overflow-hidden rounded-lg border bg-muted">
          {image ? (
            <img
              className="max-h-[70vh] w-full object-contain"
              src={image}
              alt={`Worker ${slot} browser`}
            />
          ) : (
            <span role="status" className="text-sm text-muted-foreground">
              {image === undefined ? "Loading preview…" : "Waiting for a browser frame…"}
            </span>
          )}
        </div>
      </DialogPopup>
    </Dialog>
  );
}
