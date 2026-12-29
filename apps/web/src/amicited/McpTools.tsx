import { useAtomValue } from "@effect/atom-react";
import { Link } from "@tanstack/react-router";
import {
  PROVIDER_DISPLAY_NAMES,
  type EnvironmentId,
  type McpConnection,
  type McpConnectionRequest,
  type ServerProvider,
} from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { SettingsRow, SettingsSection } from "../components/settings/settingsLayout";
import { Button } from "../components/ui/button";
import { ensureLocalApi } from "../localApi";
import { connectMcp, useMcpConnections } from "../rpc/amicitedMcp";
import { useThreadShell } from "../state/entities";
import { useEnvironmentProviders } from "../state/environments";
import { useAtomCommand } from "../state/use-atom-command";
import { mcpServerDisplayName } from "./mcpApprovals.logic";
import { needsMcpAttention } from "./McpWarning";

const statusLabels = {
  connected: "Connected",
  failed: "Failed to start",
  "needs-auth": "Needs sign-in",
  pending: "Connecting",
  disabled: "Turned off",
};

function ConnectionRow({
  row,
  environmentId,
  provider,
}: {
  row: McpConnection;
  environmentId: EnvironmentId;
  provider: string;
}) {
  const thread = useThreadShell({ environmentId, threadId: row.threadId });
  const run = useAtomCommand(connectMcp, { reportFailure: false });
  const allowed = useAtomValue(connectMcp.permissionAtom(environmentId));
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string>();
  const signIn = row.status === "needs-auth";
  async function connect(action: McpConnectionRequest["action"]) {
    if (busy || !allowed) return;
    setBusy(true);
    setNotice(undefined);
    const tab = action === "sign-in" && !window.desktopBridge ? window.open("", "_blank") : null;
    if (tab) tab.opener = null;
    try {
      const result = await run({
        environmentId,
        input: { session: row.session, name: row.name, action },
      });
      if (result._tag === "Failure") {
        tab?.close();
        setNotice("Couldn’t connect. Check the server configuration and try again.");
      } else if (!result.value) {
        tab?.close();
        setNotice("Reconnect requested. If the problem persists, check the server configuration.");
      } else {
        const url = result.value;
        const protocol = URL.parse(url)?.protocol;
        if (protocol !== "https:" && protocol !== "http:") {
          tab?.close();
          setNotice("The sign-in link is invalid.");
        } else {
          if (tab) tab.location.href = url;
          else await ensureLocalApi().shell.openExternal(url);
          setNotice("Finish in your browser, then choose Check again.");
        }
      }
    } catch {
      tab?.close();
      setNotice("Couldn’t open sign-in. Allow pop-ups and try again.");
    }
    setBusy(false);
  }
  return (
    <SettingsRow
      title={
        <span className="flex items-center gap-2">
          <span
            aria-hidden
            className={`size-2 shrink-0 rounded-full ${needsMcpAttention(row) ? "bg-warning" : row.status === "connected" ? "bg-success" : "bg-muted-foreground"}`}
          />
          <span className="break-all">{mcpServerDisplayName(row.name)}</span>
        </span>
      }
      description={
        <>
          {provider} · {statusLabels[row.status]}
          {thread && (
            <>
              {" "}
              ·{" "}
              <Link
                className="underline underline-offset-2"
                to="/$environmentId/$threadId"
                params={{ environmentId, threadId: row.threadId }}
              >
                {thread.title || "Open chat"}
              </Link>
            </>
          )}
          {notice && (
            <span role="status" className="mt-1 block">
              {notice}
            </span>
          )}
        </>
      }
      control={
        row.status === "disabled" ? null : (
          <div className="flex flex-wrap justify-end gap-2">
            {signIn && (
              <Button
                size="sm"
                aria-label={`Sign in to ${row.name}`}
                disabled={!allowed || busy}
                onClick={() => void connect("sign-in")}
              >
                Sign in
              </Button>
            )}
            {(needsMcpAttention(row) || row.status === "pending") && (
              <Button
                variant="outline"
                size="sm"
                aria-label={`Check ${row.name} again`}
                disabled={!allowed || busy}
                onClick={() => void connect("reconnect")}
              >
                {busy ? "Checking…" : "Check again"}
              </Button>
            )}
          </div>
        )
      }
    />
  );
}

export function McpTools({ marketer = false }: { marketer?: boolean }) {
  const { environmentId, allowed, state, rows } = useMcpConnections();
  const providers = useEnvironmentProviders();
  if (!environmentId || AsyncResult.isInitial(state)) return <p>Loading MCP servers…</p>;
  if (!allowed) return <p>Managing MCP connections requires permission to manage providers.</p>;
  if (AsyncResult.isFailure(state))
    return <p>Couldn’t load MCP connections. Reconnect to the local server and try again.</p>;
  const enabled = providers.get(environmentId)?.filter((provider) => provider.enabled) ?? [];
  const label = (provider: ServerProvider) =>
    marketer &&
    provider.driver === "codex" &&
    (!provider.displayName || provider.displayName === "Codex")
      ? "ChatGPT"
      : (provider.displayName ?? PROVIDER_DISPLAY_NAMES[provider.driver] ?? provider.driver);
  const live = rows;
  const inactive = enabled.flatMap((provider) =>
    (provider.mcpServers?.servers ?? [])
      .filter(
        (name) => !live.some((row) => row.instanceId === provider.instanceId && row.name === name),
      )
      .map((name) => ({ provider, name })),
  );
  const render = (row: McpConnection) => {
    const provider = enabled.find((provider) => provider.instanceId === row.instanceId);
    return (
      <ConnectionRow
        key={JSON.stringify([row.session, row.name, row.status])}
        row={row}
        environmentId={environmentId}
        provider={provider ? label(provider) : row.instanceId}
      />
    );
  };
  const failures = live.filter(needsMcpAttention);
  const others = live.filter((row) => !needsMcpAttention(row));
  return (
    <>
      {failures.length > 0 && (
        <SettingsSection title="Needs attention">{failures.map(render)}</SettingsSection>
      )}
      {others.length > 0 && (
        <SettingsSection title="MCP servers" id="mcp-servers">
          {others.map(render)}
        </SettingsSection>
      )}
      {(inactive.length > 0 || !live.length) && (
        <SettingsSection title={inactive.length ? "Not checked" : "MCP servers"}>
          {inactive.length > 0 && (
            <p className="px-4 py-3 text-sm text-muted-foreground">
              Start a chat with the listed assistant in the project that uses the server to check
              its connection.
            </p>
          )}
          {inactive.map(({ provider, name }) => (
            <SettingsRow
              key={JSON.stringify([provider.instanceId, name])}
              title={mcpServerDisplayName(name)}
              description={label(provider)}
              control={null}
            />
          ))}
          {!live.length && !inactive.length && (
            <SettingsRow
              title="No MCP servers found"
              description="Servers configured in Claude or Codex appear here when the assistant loads them."
              control={null}
            />
          )}
        </SettingsSection>
      )}
    </>
  );
}
