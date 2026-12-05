import { assert, it } from "@effect/vitest";

import { usageCounts } from "./ProductUsage.ts";

// Every event the server records today. A new one counts nothing until it is mapped.
const EVENTS: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
  ["client.turn.requested", { surface: "desktop" }],
  ["client.thread.started", { surface: "web", workspaceStrategy: "worktree" }],
  ["feature.used", { feature: "thread.fork", surface: "desktop" }],
  ["provider.request.completed", { provider: "codex", requestKind: "user" }],
  ["provider.turn.completed", { provider: "codex" }],
  ["mcp.tool.invoked", { tool: "issue_upsert", callerProvider: "codex", outcome: "ok" }],
  ["mcp.tool.invoked", { tool: "amicited_cloud_call", callerProvider: "codex", outcome: "ok" }],
  ["mcp.tool.invoked", { tool: "amicited_cloud_discover", outcome: "ok" }],
  ["mcp.delegated_task.finished", { status: "completed", targetProvider: "claudeAgent" }],
  ["server.boot.heartbeat", { threadCount: 3, projectCount: 1 }],
  ["install.owner_observed", { ownerSource: "openai", ownerId: "hash" }],
  ["chatgpt.auth.started", {}],
  ["chatgpt.auth.completed", { outcome: "succeeded" }],
  ["chatgpt.transfer.completed", { outcome: "failed" }],
  ["amicited.visibility.run", { trigger: "schedule", outcome: "complete" }],
  ["amicited.agent.run", { trigger: "manual", outcome: "done" }],
  ["amicited.audit.run", { trigger: "scheduled", outcome: "failed" }],
  ["some.future.event", { feature: "x" }],
];

it("never counts what FlowHunt already counts for amicited_desktop", () => {
  const counted = EVENTS.flatMap(([event, properties]) => usageCounts(event, properties));
  // FlowHunt counts cloud MCP calls as `cloud_sync` and sends `product_signup` itself.
  assert.isFalse(counted.some((c) => c.feature_group === "cloud_sync"));
  assert.isFalse(counted.some((c) => c.feature.startsWith("amicited_cloud_")));
  assert.deepEqual(
    usageCounts("mcp.tool.invoked", { tool: "amicited_cloud_call", outcome: "ok" }),
    [],
  );
});

it("maps each recorded event to its GA4 feature, or to nothing", () => {
  assert.deepEqual(
    EVENTS.map(([event, properties]) =>
      usageCounts(event, properties).map(
        (c) =>
          `${c.feature_group}/${c.feature}/${c.client}/${c.channel}${c.active ? " active" : ""}${c.error ? " error" : ""}`,
      ),
    ),
    [
      ["agent/turn_requested/desktop/ active"],
      ["agent/thread_started/web/worktree active"],
      ["feature/thread.fork/desktop/ active"],
      ["agent_run/codex//user active"],
      [],
      ["local_tool/issue_upsert/codex/"],
      [],
      [],
      ["delegated_task/claudeAgent//completed"],
      [],
      [],
      [],
      ["setup/chatgpt_sign_in//succeeded"],
      ["setup/chatgpt_transfer//failed error"],
      ["ai_visibility/run//schedule"],
      ["amicited_agent/run//manual active"],
      ["audit/run//scheduled error"],
      [],
    ],
  );
});

it("cuts values to GA4's 100 characters", () => {
  const [counted] = usageCounts("feature.used", {
    feature: "x".repeat(150),
    variant: "y".repeat(150),
  });
  assert.equal(counted?.feature.length, 100);
  assert.equal(counted?.channel.length, 100);
});
