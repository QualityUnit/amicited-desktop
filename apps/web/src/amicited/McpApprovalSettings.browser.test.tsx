import {
  BUILT_IN_MCP_SERVER,
  DEFAULT_SERVER_SETTINGS,
  EnvironmentId,
  ProviderDriverKind,
  ProviderInstanceId,
  type ManagedPolicySummary,
  type ServerProvider,
  type ServerSettings,
  type ServerSettingsPatch,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";

import { render } from "../../test/render";
import { SettingsScopeProvider } from "../components/settings/SettingsScopeContext";
import "../index.css";

type TestEnvironment = {
  environmentId: EnvironmentId;
  label: string;
  connection: { phase: "connected" };
  serverConfig: {
    settings: ServerSettings;
    managedPolicy: Pick<ManagedPolicySummary, "organization" | "lockedSettings">;
  };
};

const state = vi.hoisted(() => ({
  environments: [] as TestEnvironment[],
  providers: new Map<EnvironmentId, readonly ServerProvider[]>(),
  update:
    vi.fn<
      (request: {
        environmentId: EnvironmentId;
        input: { patch: ServerSettingsPatch };
      }) => Promise<AsyncResult.Success<void>>
    >(),
}));

vi.mock(import("../state/environments"), async (original) => ({
  ...(await original()),
  useEnvironments: (() => ({ environments: state.environments })) as never,
  useEnvironmentProviders: () => state.providers,
}));
vi.mock(import("../state/session"), async (original) => ({
  ...(await original()),
  useEnvironmentsWithScope: (environments) =>
    new Set(environments.map(({ environmentId }) => environmentId)),
  readEnvironmentScope: () => true,
}));
vi.mock(import("../state/use-atom-command"), async (original) => ({
  ...(await original()),
  useAtomCommand: (() => state.update) as never,
}));

import { McpApprovalSettings } from "./McpApprovalSettings";

const selectedEnvironment = EnvironmentId.make("selected");
const otherEnvironment = EnvironmentId.make("other");

function provider(driver: string, mcpServers?: ServerProvider["mcpServers"]): ServerProvider {
  return {
    instanceId: ProviderInstanceId.make(driver),
    driver: ProviderDriverKind.make(driver),
    enabled: true,
    installed: true,
    version: null,
    status: "ready",
    auth: { status: "authenticated" },
    checkedAt: "2026-01-01T00:00:00.000Z",
    models: [],
    slashCommands: [],
    skills: [],
    ...(mcpServers ? { mcpServers } : {}),
  };
}

function setup(lockedSettings: readonly string[] = []) {
  state.update.mockReset().mockResolvedValue(AsyncResult.success(undefined));
  state.environments = [selectedEnvironment, otherEnvironment].map((environmentId) => ({
    environmentId,
    label: environmentId,
    connection: { phase: "connected" },
    serverConfig: {
      settings: {
        ...DEFAULT_SERVER_SETTINGS,
        mcpServerApprovals: { removed: "ask", "removed.details": "allow" },
      },
      managedPolicy: { organization: "Example Corp", lockedSettings },
    },
  }));
  state.providers = new Map([
    [selectedEnvironment, [provider("cursor")]],
    [otherEnvironment, [provider("codex", { servers: ["other-server"] })]],
  ]);
  return render(
    <SettingsScopeProvider search={{ machine: selectedEnvironment }} onChange={() => {}}>
      <McpApprovalSettings />
    </SettingsScopeProvider>,
  );
}

it("changes one server and restores a stale override in the selected environment", async () => {
  await using screen = await setup();
  const mode = screen.getByRole("group", { name: "Tool approvals for AmICited" });
  const allow = mode.getByRole("button", { name: "Allow", pressed: true });
  await expect.element(allow).toBeVisible();
  await expect
    .element(screen.getByRole("heading", { name: "Other server" }))
    .not.toBeInTheDocument();
  await expect.element(screen.getByText(/Cursor can’t apply this setting/).first()).toBeVisible();

  await userEvent.click(allow);
  expect(state.update).not.toHaveBeenCalled();
  await userEvent.click(mode.getByRole("button", { name: "Ask" }));
  await userEvent.click(
    screen.getByRole("button", { name: "Restore default for Removed", exact: true }),
  );

  expect(state.update.mock.calls).toEqual([
    [
      {
        environmentId: selectedEnvironment,
        input: { patch: { mcpServerApprovals: { [BUILT_IN_MCP_SERVER]: "ask" } } },
      },
    ],
    [
      {
        environmentId: selectedEnvironment,
        input: { patch: { mcpServerApprovals: { removed: null } } },
      },
    ],
  ]);
});

it("locks a single server without locking a server whose name shares its prefix", async () => {
  await using screen = await setup(["mcpServerApprovals.removed"]);

  await vi.waitFor(() => {
    expect(
      screen
        .getByRole("group", { name: "Tool approvals for Removed.details" })
        .element()
        .closest("[inert]"),
    ).toBeNull();
    expect(
      screen
        .getByRole("group", { name: "Tool approvals for Removed", exact: true })
        .element()
        .closest("[inert]"),
    ).not.toBeNull();
    expect(
      screen
        .getByRole("button", { name: "Restore default for Removed", exact: true })
        .element()
        .closest("[inert]"),
    ).not.toBeNull();
  });
});

it("locks every server when the policy manages all approvals", async () => {
  await using screen = await setup(["mcpServerApprovals"]);

  await vi.waitFor(() => {
    const controls = screen.getByRole("group", { name: /Tool approvals for/ }).elements();
    expect(controls).toHaveLength(3);
    expect(controls.every((control) => control.closest("[inert]") !== null)).toBe(true);
  });
});

it("writes an AmICited family preference and keeps the other managed family locked", async () => {
  await using screen = await setup(["amicitedConfirmations.checks"]);
  await vi.waitFor(() => {
    expect(
      screen.getByRole("group", { name: "Checks that use credits" }).element().closest("[inert]"),
    ).not.toBeNull();
  });
  await userEvent.click(
    screen
      .getByRole("group", { name: "Platform connection changes" })
      .getByRole("button", { name: "Allow" }),
  );
  expect(state.update).toHaveBeenCalledWith({
    environmentId: selectedEnvironment,
    input: { patch: { amicitedConfirmations: { platformConnections: "allow" } } },
  });
});
