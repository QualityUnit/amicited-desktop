import type {
  AmicitedConfirmationFamily,
  AmicitedConfirmationMode,
  McpServerApprovalMode,
  ServerSettingsPatch,
} from "@t3tools/contracts";

export type ToolApprovalTarget =
  | { kind: "mcp"; key: string }
  | { kind: "amicited"; key: AmicitedConfirmationFamily };

export function approvalSettingLock(
  locked: readonly string[] | undefined,
  target: ToolApprovalTarget,
) {
  const root = target.kind === "mcp" ? "mcpServerApprovals" : "amicitedConfirmations";
  return locked?.includes(root) === true || locked?.includes(`${root}.${target.key}`) === true;
}

type WriteApprovalPreference = (patch: ServerSettingsPatch) => Promise<void>;

export async function allowApprovalFamily<Id>({
  target,
  previous,
  write,
  current,
  pending,
  accept,
}: {
  target: ToolApprovalTarget;
  previous: AmicitedConfirmationMode | McpServerApprovalMode | null;
  write: WriteApprovalPreference;
  current: Id;
  pending: readonly { id: Id; key: string }[];
  accept: (id: Id, primary: boolean) => Promise<void>;
}) {
  const undo = () =>
    write(
      target.kind === "mcp"
        ? { mcpServerApprovals: { [target.key]: previous } }
        : { amicitedConfirmations: { [target.key]: previous === "inherit" ? null : previous } },
    );
  await write(
    target.kind === "mcp"
      ? { mcpServerApprovals: { [target.key]: "allow" } }
      : { amicitedConfirmations: { [target.key]: "allow" } },
  );
  try {
    await accept(current, true);
  } catch (error) {
    await undo();
    throw error;
  }
  await Promise.allSettled(
    pending
      .filter(({ id, key }) => id !== current && key === target.key)
      .map(({ id }) => accept(id, false)),
  );
  return undo;
}
