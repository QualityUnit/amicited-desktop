import { EyeOffIcon, MonitorIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";
import type { WorkerActivity } from "@amicited/cloud-client/workers";

import { steps, workerKinds } from "./workerPresentation";
import type { WorkersController } from "./workerRpc";

export function WorkerLive({
  slot,
  worker,
  assignmentId,
  frame,
  online,
}: {
  slot: number;
  worker: WorkerActivity | undefined;
  assignmentId: string | null;
  frame: WorkersController["frame"];
  online: boolean;
}) {
  const active = assignmentId !== null && worker?.assignmentId === assignmentId;
  return (
    <section className="space-y-3" aria-label={`Worker ${slot} live view`}>
      <header className="space-y-1">
        <h3 className="text-sm font-semibold">Worker {slot} · Live view</h3>
        <p role="status" className="text-sm text-muted-foreground">
          {!online
            ? "Worker disconnected"
            : active
              ? steps[worker.step]
              : assignmentId === null
                ? "Waiting for a task"
                : "This task has ended"}
          {online && active && worker.kind ? ` · ${workerKinds[worker.kind]}` : null}
        </p>
      </header>
      {online && active && !worker.viewerAllowed ? (
        <div className="flex items-center gap-3 rounded-lg border p-4 text-sm text-muted-foreground">
          <EyeOffIcon className="size-4 shrink-0" aria-hidden="true" />
          This page is restricted. You can follow the worker’s progress above.
        </div>
      ) : online && active && worker.viewerAllowed ? (
        <WorkerFrame key={assignmentId} slot={slot} assignmentId={assignmentId} frame={frame} />
      ) : null}
    </section>
  );
}

function WorkerFrame({
  slot,
  assignmentId,
  frame,
}: {
  slot: number;
  assignmentId: string;
  frame: WorkersController["frame"];
}) {
  const [image, setImage] = useState<string | null>(null);
  const readFrame = useEffectEvent(frame);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- Poll the active Electron capture only while this assignment's viewer is mounted.
  useEffect(() => {
    let closed = false;
    let timer: ReturnType<typeof setTimeout>;
    async function refresh() {
      const next = await readFrame(slot, assignmentId);
      if (closed) return;
      setImage(next);
      timer = setTimeout(() => void refresh(), 750);
    }
    void refresh();
    return () => {
      closed = true;
      clearTimeout(timer);
    };
  }, [slot, assignmentId]);

  return (
    <figure className="overflow-hidden rounded-lg border bg-muted/40">
      {image ? (
        <img
          src={image}
          alt={`Read-only browser view for worker ${slot}`}
          className="aspect-video w-full object-contain"
          draggable={false}
        />
      ) : (
        <div className="flex aspect-video items-center justify-center gap-2 text-sm text-muted-foreground">
          <MonitorIcon className="size-4" aria-hidden="true" />
          Waiting for the browser page…
        </div>
      )}
      <figcaption className="border-t px-3 py-2 text-xs text-muted-foreground">
        Read-only browser view
      </figcaption>
    </figure>
  );
}
