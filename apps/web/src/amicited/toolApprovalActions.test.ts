import { expect, it } from "vite-plus/test";
import { allowApprovalFamily } from "./toolApprovalActions";

it.each([null, "ask"] as const)(
  "persists the family, accepts matching pending requests, and restores %s",
  async (previous) => {
    const steps: unknown[] = [];
    const undo = await allowApprovalFamily({
      target: { kind: "mcp", key: "linear" },
      previous,
      write: async (patch) => {
        steps.push(patch);
      },
      current: "first",
      pending: [
        { id: "first", key: "linear" },
        { id: "second", key: "linear" },
        { id: "other", key: "github" },
      ],
      accept: async (id) => {
        steps.push(id);
      },
    });
    await undo();
    expect(steps).toEqual([
      { mcpServerApprovals: { linear: "allow" } },
      "first",
      "second",
      { mcpServerApprovals: { linear: previous } },
    ]);
  },
);

it("restores the previous preference if the current request expires", async () => {
  const steps: unknown[] = [];
  await expect(
    allowApprovalFamily({
      target: { kind: "amicited", key: "changes" },
      previous: null,
      write: async (patch) => {
        steps.push(patch);
      },
      current: "first",
      pending: [],
      accept: async () => {
        throw new Error("Expired");
      },
    }),
  ).rejects.toThrow("Expired");
  expect(steps).toEqual([
    { amicitedConfirmations: { changes: "allow" } },
    { amicitedConfirmations: { changes: null } },
  ]);
});
