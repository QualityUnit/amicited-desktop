import type { PendingCloudApproval } from "@amicited/cloud-client/rpc";
import { page } from "vite-plus/test/browser";
import { expect, it, vi } from "vite-plus/test";
import { render, act } from "../test/render";
import { EnvironmentId, ThreadId, type ServerSettingsPatch } from "@t3tools/contracts";
const state = vi.hoisted(() => ({
  approvals: [] as PendingCloudApproval[],
  listeners: new Set<() => void>(),
  settingsPatches: [] as ServerSettingsPatch[],
}));
vi.mock("@effect/atom-react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@effect/atom-react")>();
  const { useSyncExternalStore } = await import("react");
  const { AsyncResult, Atom } = await import("effect/reactivity");
  const dummy = Atom.make(null);
  return {
    ...actual,
    useAtomValue: (
      atom: Parameters<typeof actual.useAtomValue>[0] & { stream?: boolean; testValue?: unknown },
    ) => {
      const snapshot = useSyncExternalStore(
        (listener) => {
          state.listeners.add(listener);
          return () => {
            state.listeners.delete(listener);
          };
        },
        () => (atom.stream ? state.approvals : true),
      );
      const value = actual.useAtomValue(atom.stream || atom.testValue !== undefined ? dummy : atom);
      return atom.stream
        ? AsyncResult.success(snapshot)
        : atom.testValue !== undefined
          ? atom.testValue
          : value;
    },
  };
});
vi.mock("@t3tools/client-runtime/state/runtime", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@t3tools/client-runtime/state/runtime")>()),
  createEnvironmentRpcCommand: () => ({ permissionAtom: () => ({ testValue: true }) }),
  createEnvironmentRpcSubscriptionAtomFamily: () => () => ({ stream: true }),
}));
vi.mock("./state/use-atom-command", () => ({
  useAtomCommand:
    (command: { settings?: boolean }) =>
    async (request: { input: { patch: ServerSettingsPatch } }) => {
      if (command.settings) {
        state.settingsPatches.push(request.input.patch);
      } else {
        state.approvals = [];
        state.listeners.forEach((listener) => listener());
      }
      return { _tag: "Success", value: {} };
    },
}));
vi.mock("./state/server", async () => {
  const { Atom } = await import("effect/reactivity");
  const config = Atom.make(null);
  return {
    serverEnvironment: {
      configValueAtom: () => config,
      updateSettings: { settings: true, permissionAtom: () => ({ testValue: true }) },
    },
  };
});
vi.mock("./connection/runtime", () => ({ connectionAtomRuntime: {} }));
vi.mock("./localApi", async (importOriginal) => ({
  ...(await importOriginal<typeof import("./localApi")>()),
  createLocalApi: () => ({ shell: { openExternal: async () => {} } }),
}));
vi.mock(import("@amicited/ui-marketing"), async (original) => ({
  ...(await original()),
  useWorkspaceMode: () => "marketer" as const,
}));
vi.mock("./state/entities", () => ({
  useThreadVisibleTurnItems: () => [
    {
      item: {
        id: "site-health",
        type: "dynamic_tool",
        status: "running",
        toolName: "amicited_cloud_call",
        input: {
          tool: "free_site_health_start",
          arguments: { request: { target: "example.com", depth: 1 } },
        },
      },
    },
  ],
}));
const threadRef = { environmentId: EnvironmentId.make("local"), threadId: ThreadId.make("chat") };
it("matches streamed approvals independent of key order and replaces the waiting work row", async () => {
  state.approvals = [];
  const { CloudPendingApprovals, CloudApprovalHistory } = await import("./rpc/amicitedApprovals");
  await using screen = await render(
    <>
      <CloudPendingApprovals threadRef={threadRef} />
      <CloudApprovalHistory
        threadRef={threadRef}
        anchor="site-health"
        active
        tool="free_site_health_start"
        arguments={{ request: { target: "example.com", depth: 1 } }}
        fallback={<p>Running site health</p>}
      />
    </>,
  );
  await expect.element(screen.getByText("Running site health")).toBeVisible();
  await act(() => {
    state.approvals = [
      {
        requestId: "approval",
        threadId: "chat",
        tool: "free_site_health_start",
        free: true,
        readOnly: false,
        arguments: { request: { depth: 1, target: "example.com" } },
        title: "Check site health for example.com",
        consequence: "Uses a few workspace credits.",
        family: "checks",
        summaryArguments: { target: "example.com", depth: 1 },
        message: "Check site health for example.com",
      },
    ];
    state.listeners.forEach((listener) => listener());
  });
  await expect
    .element(screen.getByRole("region", { name: /Approval for Check site health/ }))
    .toBeVisible();
  await expect.element(screen.getByText("Running site health")).not.toBeInTheDocument();
  await screen.getByRole("button", { name: "More approval options" }).click();
  await page.getByRole("menuitem", { name: "Allow in this chat" }).click();
  await expect.element(screen.getByText("Allowed", { exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("region", { name: /Approval for Check site health/ }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText("Running site health")).toBeVisible();
});

it("allows a platform connection change and can persist or undo approval for its group", async () => {
  const platformThreadRef = { ...threadRef, threadId: ThreadId.make("platform-chat") };
  state.settingsPatches = [];
  state.approvals = [
    {
      requestId: "platform-approval",
      threadId: platformThreadRef.threadId,
      tool: "platform_upsert_domain_connection",
      free: false,
      readOnly: false,
      arguments: { platform: "gsc", external_property: "sc-domain:example.com" },
      title: "Run platform upsert domain connection on example.com",
      consequence: "Switching to a different account or property can erase imported history.",
      family: "platformConnections",
      summaryArguments: { platform: "gsc", external_property: "sc-domain:example.com" },
      message: "Run platform upsert domain connection on example.com",
    },
  ];
  const { CloudPendingApprovals, CloudApprovalHistory } = await import("./rpc/amicitedApprovals");
  await using screen = await render(
    <>
      <CloudPendingApprovals threadRef={platformThreadRef} />
      <CloudApprovalHistory threadRef={platformThreadRef} />
    </>,
  );
  await expect.element(screen.getByRole("button", { name: "Allow", exact: true })).toBeVisible();
  await expect
    .element(screen.getByRole("button", { name: "Delete", exact: true }))
    .not.toBeInTheDocument();
  await screen.getByRole("button", { name: "More approval options" }).click();
  await page.getByRole("menuitem", { name: /Always allow platform connection changes/i }).click();
  await expect.element(screen.getByText("Allowed", { exact: true })).toBeVisible();
  expect(state.settingsPatches).toEqual([
    { amicitedConfirmations: { platformConnections: "allow" } },
  ]);
  await screen.getByRole("button", { name: "Undo" }).click();
  await expect.element(screen.getByRole("button", { name: "Undo" })).not.toBeInTheDocument();
  expect(state.settingsPatches.at(-1)).toEqual({
    amicitedConfirmations: { platformConnections: null },
  });
});

it.each([
  ["activate_domain", "Activate domain"],
  ["update_domain", "Confirm"],
  ["delete_domain", "Delete"],
  ["delete_prompts", "Delete"],
  ["linkedin_accounts_remove", "Delete"],
  ["update_prompts", "Confirm"],
  ["platform_delete_domain_connection", "Delete"],
] as const)("requires a one-time decision for %s with the right action", async (tool, label) => {
  const ref = { ...threadRef, threadId: ThreadId.make(tool) };
  state.approvals = [
    {
      requestId: tool,
      threadId: ref.threadId,
      tool,
      free: false,
      readOnly: false,
      ...(tool === "linkedin_accounts_remove"
        ? {
            arguments: { account_id: "hidden-account-id", expected_revision: 1 },
            linkedin: { display_name: "Sam Lee", avatar_base64: null },
            title: "Remove Sam Lee from LinkedIn accounts",
          }
        : { arguments: { domain_id: "site" }, title: tool }),
      consequence: "Changes your workspace.",
      family: "deletes",
      summaryArguments: tool.endsWith("_prompts") ? { prompts: ["a", "b"] } : {},
      message: tool,
    },
  ];
  const { CloudPendingApprovals, CloudApprovalHistory } = await import("./rpc/amicitedApprovals");
  await using screen = await render(
    <>
      <CloudPendingApprovals threadRef={ref} />
      <CloudApprovalHistory threadRef={ref} />
    </>,
  );
  await expect
    .element(screen.getByRole("button", { name: "More approval options" }))
    .not.toBeInTheDocument();
  if (tool === "linkedin_accounts_remove") {
    await expect.element(screen.getByRole("img", { name: "Sam Lee" })).toHaveTextContent("SL");
    expect(screen.container.textContent).not.toContain("hidden-account-id");
    await expect.element(screen.getByRole("button", { name: "Details" })).not.toBeInTheDocument();
  }
  if (tool.endsWith("_prompts")) {
    await expect
      .element(
        screen.getByText(label === "Delete" ? "2 prompts and their results" : "2 prompts", {
          exact: true,
        }),
      )
      .toBeVisible();
  }
  if (label !== "Delete") {
    expect(screen.container.textContent).not.toContain("Delete");
  }
  await screen.getByRole("button", { name: label, exact: true }).click();
  await expect.element(screen.getByText("Allowed", { exact: true })).toBeVisible();
});
