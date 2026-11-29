import type { AgentRun } from "@t3tools/contracts";
import { ScheduledTaskId, ThreadId } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import {
  agentDayStrip,
  agentScheduleFromDraft,
  previewAgentRuns,
  scheduleDraft,
  scheduleSummary,
} from "./agentSchedule";

describe("agent schedule", () => {
  it.each([
    [{ type: "interval", everyMs: 21_600_000 }, "Every 6 hours"],
    [{ type: "interval", everyMs: 60_000 }, "Every 1 minute"],
    [
      { type: "fixed_time", timeOfDay: "07:00", weekdays: [5, 1, 2, 3, 4] },
      "Every weekday at 7:00",
    ],
    [{ type: "fixed_time", timeOfDay: "17:30" }, "Every day at 17:30"],
  ] as const)("summarizes %o", (schedule, text) => {
    expect(scheduleSummary(schedule)).toBe(text);
  });

  it("previews three weekday runs after the weekend and a single one-time run", () => {
    const now = new Date(2026, 10, 27, 10);
    expect(
      previewAgentRuns({ type: "fixed_time", timeOfDay: "07:00", weekdays: [1, 2, 3, 4, 5] }, now),
    ).toEqual(
      [new Date(2026, 10, 30, 7), new Date(2026, 11, 1, 7), new Date(2026, 11, 2, 7)].map((day) =>
        day.toISOString(),
      ),
    );
    expect(
      previewAgentRuns(
        { type: "fixed_time", timeOfDay: "07:00" },
        new Date("2026-11-29T11:00:00Z"),
        undefined,
        "America/New_York",
      )[0],
    ).toBe("2026-11-29T12:00:00.000Z");
    const once = { type: "once", runAt: new Date(2026, 11, 3, 9).toISOString() } as const;
    expect(previewAgentRuns(once, now)).toEqual([once.runAt]);
    expect(agentScheduleFromDraft(scheduleDraft(once))).toEqual(once);
  });

  it("rejects fractional and sub-minute intervals", () => {
    const draft = scheduleDraft({ type: "interval", everyMs: 60_000 });
    expect(agentScheduleFromDraft({ ...draft, amount: "0" })).toBeNull();
    expect(agentScheduleFromDraft({ ...draft, amount: "1.5" })).toBeNull();
  });

  it("picks the latest attempt per day, including a missed time with no chat", () => {
    const now = new Date(2026, 10, 30, 11);
    const run = (id: string, status: AgentRun["status"], day: number, hour: number): AgentRun => ({
      id,
      taskId: ScheduledTaskId.make("agent-1"),
      status,
      scheduledAt: new Date(2026, 10, day, hour).toISOString(),
      startedAt: null,
      finishedAt: null,
      trigger: "scheduled",
      error: null,
      threadId: status === "missed" ? null : ThreadId.make(id),
      chatTitle: null,
    });
    const newest = run("b", "failed", 30, 10);
    const missed = run("c", "missed", 29, 9);
    const days = agentDayStrip(
      [newest, run("a", "done", 30, 7), missed, run("old", "done", 16, 7)],
      now,
    );
    expect(days).toHaveLength(14);
    expect(days[0]?.date.getDate()).toBe(17);
    expect(days.flatMap((day) => (day.run ? [day.run] : []))).toEqual([missed, newest]);
  });
});
