import { BUILT_IN_MCP_SERVER, ProviderDriverKind } from "@t3tools/contracts";
import { expect, it } from "vite-plus/test";

import { mcpApprovalRows } from "./mcpApprovals.logic";

it("lists the built-in server, enabled providers’ servers, and saved overrides once each", () => {
  const claude = {
    driver: ProviderDriverKind.make("claudeAgent"),
    enabled: true,
    mcpServers: { servers: ["shared", "atlas", BUILT_IN_MCP_SERVER] },
  };
  const codex = {
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    mcpServers: { servers: ["shared", "shared"] },
  };
  const cursor = { driver: ProviderDriverKind.make("cursor"), enabled: true };
  const disabled = { ...claude, enabled: false, mcpServers: { servers: ["disabled"] } };
  const disabledUnsupported = { ...cursor, enabled: false };

  expect(
    mcpApprovalRows({ shared: "inherit", removed: "ask" }, [
      claude,
      codex,
      cursor,
      disabled,
      disabledUnsupported,
    ]),
  ).toEqual([
    {
      server: BUILT_IN_MCP_SERVER,
      label: "AmICited",
      builtIn: true,
      mode: "allow",
      isDefault: true,
      unsupported: [cursor],
      unconfigured: [],
      skipsAskInFullAccess: [],
    },
    {
      server: "atlas",
      label: "Atlas",
      builtIn: false,
      mode: "inherit",
      isDefault: true,
      unsupported: [cursor],
      unconfigured: [codex],
      skipsAskInFullAccess: [],
    },
    {
      server: "removed",
      label: "Removed",
      builtIn: false,
      mode: "ask",
      isDefault: false,
      unsupported: [cursor],
      unconfigured: [claude, codex],
      skipsAskInFullAccess: [],
    },
    {
      server: "shared",
      label: "Shared",
      builtIn: false,
      mode: "inherit",
      isDefault: false,
      unsupported: [cursor],
      unconfigured: [],
      skipsAskInFullAccess: [],
    },
  ]);
});

it("uses an explicit built-in override even without provider snapshots", () => {
  expect(mcpApprovalRows({ [BUILT_IN_MCP_SERVER]: "ask" }, [])).toMatchObject([
    { server: BUILT_IN_MCP_SERVER, mode: "ask", isDefault: false },
  ]);
});

it("flags Codex, which runs Ask servers without asking in Full access", () => {
  const codex = {
    driver: ProviderDriverKind.make("codex"),
    enabled: true,
    mcpServers: { servers: ["github"] },
  };
  const claude = { ...codex, driver: ProviderDriverKind.make("claudeAgent") };
  expect(
    mcpApprovalRows({ [BUILT_IN_MCP_SERVER]: "ask", github: "ask", linear: "ask" }, [
      codex,
      claude,
    ]).map(({ server, skipsAskInFullAccess }) => [server, skipsAskInFullAccess]),
  ).toEqual([
    [BUILT_IN_MCP_SERVER, [codex]],
    ["github", [codex]],
    ["linear", []],
  ]);
});
