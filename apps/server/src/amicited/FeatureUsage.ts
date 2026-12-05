/**
 * AmICited RPCs that mean a person started something, counted as product usage. Visibility
 * runs are counted when they settle, in Tracking. Actions that only forward to AmICited cloud
 * tools are left out: FlowHunt already counts those calls.
 */
export const AMICITED_METHOD_FEATURES: Readonly<Record<string, string>> = {
  "amicited.tools.run": "marketing_tool.run",
  "amicited.tracking.save": "ai_visibility.prompts_save",
  "amicited.tracking.reportIssue": "ai_visibility.report_issue",
  "amicited.projects.add": "domain.add",
  "amicited.domains.save": "domain.save",
  "amicited.connections.connect": "connection.connect",
  "amicited.issues.runAudit": "audit.run",
  "amicited.issues.update": "issue.update",
  "amicited.agents.save": "agent.save",
  "amicited.agents.runNow": "agent.run_now",
};

/**
 * AmICited's own agent tools, recorded on success too. Other successful tool calls are not:
 * agents poll status and read tools in tight loops, and each record is one request to FlowHunt.
 */
export const AMICITED_COUNTED_TOOLS: ReadonlySet<string> = new Set([
  "amicited_agent_draft",
  "amicited_connection",
  "amicited_tracking",
  "issues_list",
  "issue_upsert",
  "issue_set_status",
  "marketing_tools_run",
  "marketing_tools_search",
  "site_preview_start",
  "site_preview_stop",
]);
