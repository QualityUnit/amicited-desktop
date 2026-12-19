import { WorkerUsageTimeline } from "~/components/usage/WorkerUsageTimeline";
import { useNowMinute } from "~/hooks/useNowMinute";
import { isElectron } from "~/env";

import { displayEarnings, formatCredits, workerSlots } from "./workerPresentation";
import { useWorkers, type WorkersController } from "./workerRpc";

export function WorkerEarningsSection() {
  return isElectron ? <WorkerEarningsConnection /> : null;
}

function WorkerEarningsConnection() {
  return <WorkerEarningsPanel controller={useWorkers()} />;
}

export function WorkerEarningsPanel({ controller }: { controller: WorkersController }) {
  const now = useNowMinute();
  const { snapshot, offline } = controller;
  if (!snapshot || !snapshot.supported) {
    return (
      <section aria-label="Worker usage" className="space-y-2 rounded-xl border p-4 sm:p-5">
        <h2 className="font-semibold">Worker usage</h2>
        <p role="status" className="text-sm text-muted-foreground">
          {snapshot?.supported === false
            ? "Background workers are unavailable in this environment."
            : offline
              ? "Worker usage is unavailable while this device is disconnected."
              : "Loading worker usage…"}
        </p>
      </section>
    );
  }
  const earnings = snapshot.earnings;
  const { hasToday, notice } = displayEarnings(snapshot, offline, now);
  const slots = workerSlots(snapshot);
  const totals = [
    ["Earned today", hasToday ? earnings?.earnedToday : undefined],
    ["Earned all time", earnings?.earnedAllTime],
    ["Available", earnings?.available],
    ["Pending", earnings?.pending],
    ["Under review", earnings?.held],
  ] as const;

  return (
    <section aria-label="Worker usage" className="space-y-5">
      <div className="space-y-4 rounded-xl border p-4 sm:p-5">
        <header className="space-y-1">
          <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
            <h2 className="font-semibold">Worker earnings</h2>
            <p className="text-xs text-muted-foreground">
              {notice ?? "Today follows your local time zone."}
            </p>
          </div>
          <p className="text-sm text-muted-foreground">
            Only eligible community tasks earn credits. Personal tasks, including your own Ad
            Library searches, count toward activity.
          </p>
        </header>
        <dl className="grid grid-cols-2 gap-2 sm:grid-cols-5 sm:gap-3">
          {totals.map(([label, total], index) => (
            <div key={label} className="min-w-0 rounded-lg bg-muted/50 px-3 py-2.5">
              <dt className="text-xs text-muted-foreground">{label}</dt>
              <dd className="mt-1 break-words text-base font-semibold tabular-nums">
                <span>{total === undefined ? "–" : `${formatCredits(total)} credits`}</span>
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                  {index < 2 ? "This device" : "Account balance"}
                </span>
              </dd>
            </div>
          ))}
        </dl>
      </div>
      <WorkerUsageTimeline
        communityEnabled={snapshot.settings.community}
        hourly={snapshot.hourly ?? []}
        daily={snapshot.daily ?? []}
        now={now}
        offline={offline}
      />
      <WorkerCreditTotals slots={slots} hasToday={hasToday} hasEarnings={earnings !== null} />
    </section>
  );
}

function WorkerCreditTotals({
  slots,
  hasToday,
  hasEarnings,
}: {
  slots: ReturnType<typeof workerSlots>;
  hasToday: boolean;
  hasEarnings: boolean;
}) {
  return (
    <section
      aria-label="Credits by worker"
      className="min-w-0 space-y-3 rounded-xl border p-4 sm:p-5"
    >
      <header className="space-y-1">
        <h3 className="text-sm font-semibold">Credits by worker</h3>
      </header>
      {slots.length ? (
        <div className="max-h-80 overflow-auto">
          <table className="w-full table-fixed text-start text-sm">
            <thead className="sticky top-0 bg-background text-xs text-muted-foreground">
              <tr className="border-b">
                <th scope="col" className="py-2 pe-2 text-start font-medium">
                  Worker
                </th>
                <th scope="col" className="px-2 py-2 text-end font-medium">
                  Earned today
                </th>
                <th scope="col" className="ps-2 py-2 text-end font-medium">
                  Earned all time
                </th>
              </tr>
            </thead>
            <tbody>
              {slots.map(({ slot, earnedToday, earnedAllTime }) => (
                <tr key={slot} className="border-b last:border-b-0">
                  <th scope="row" className="py-2 pe-2 text-start font-medium">
                    Worker {slot}
                  </th>
                  <td className="px-2 py-2 text-end tabular-nums">
                    {hasToday ? formatCredits(earnedToday) : "–"}
                  </td>
                  <td className="ps-2 py-2 text-end tabular-nums">
                    {hasEarnings ? formatCredits(earnedAllTime) : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-sm text-muted-foreground">No workers configured on this connection.</p>
      )}
    </section>
  );
}
