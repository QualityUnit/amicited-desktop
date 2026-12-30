import * as Schema from "effect/Schema";
import { GitPreparePullRequestThreadInput, GitRunStackedActionInput } from "./git.ts";
import {
  AuthOrchestrationOperateScope,
  AuthOrchestrationReadScope,
  AuthProvidersManageScope,
  AuthPreviewOperateScope,
  AuthSettingsWriteScope,
  AuthSourceControlWriteScope,
  AuthTerminalOperateScope,
  type AuthEnvironmentScope,
} from "./auth.ts";
import { ORCHESTRATION_V2_WS_METHODS } from "./orchestrationV2.ts";
import { WS_METHODS } from "./rpc.ts";

/** Incremental client enforcement; the server still authorizes every request. */
export const CLIENT_GUARDED_RPC_SCOPES = {
  "amicited.mcp.connect": AuthProvidersManageScope,
  "amicited.account.addWorkspace": AuthSettingsWriteScope,
  "amicited.account.cancelSignIn": AuthSettingsWriteScope,
  "amicited.tracking.save": AuthSettingsWriteScope,
  "amicited.tracking.dismiss": AuthOrchestrationOperateScope,
  "amicited.tracking.checkMissing": AuthOrchestrationOperateScope,
  "amicited.tracking.run": AuthOrchestrationOperateScope,
  "amicited.tracking.reportIssue": AuthOrchestrationOperateScope,
  "amicited.workers.installBrowser": AuthSettingsWriteScope,
  "amicited.workers.update": AuthSettingsWriteScope,
  "amicited.workers.run": AuthSettingsWriteScope,
  "amicited.workers.review": AuthSettingsWriteScope,
  "amicited.connections.check": AuthSettingsWriteScope,
  "amicited.connections.connect": AuthSettingsWriteScope,
  "amicited.connections.cancel": AuthSettingsWriteScope,
  "amicited.connections.finish": AuthSettingsWriteScope,
  "amicited.connections.disconnect": AuthSettingsWriteScope,
  "amicited.connections.useBrowser": AuthSettingsWriteScope,
  "amicited.linkedin.manage": AuthSettingsWriteScope,
  "amicited.linkedin.asset": AuthSettingsWriteScope,
  "amicited.connections.verify": AuthSettingsWriteScope,
  "amicited.connections.stopVerify": AuthSettingsWriteScope,
  "amicited.account.reopenSignIn": AuthSettingsWriteScope,
  "amicited.account.removeWorkspace": AuthSettingsWriteScope,
  "amicited.account.selectWorkspace": AuthSettingsWriteScope,
  "amicited.account.signOut": AuthSettingsWriteScope,
  "amicited.domains.adopt": AuthSettingsWriteScope,
  "amicited.setup.prepare": AuthSettingsWriteScope,
  "amicited.setup.start": AuthSettingsWriteScope,
  "amicited.setup.write": AuthSettingsWriteScope,
  "amicited.domains.reuse": AuthSettingsWriteScope,
  "amicited.domains.inspect": AuthSettingsWriteScope,
  "amicited.domains.save": AuthSettingsWriteScope,
  "amicited.domains.configure": AuthSettingsWriteScope,
  "amicited.projects.add": AuthSettingsWriteScope,
  "amicited.domains.connection": AuthSettingsWriteScope,
  "amicited.cloud.connectOAuth": AuthSettingsWriteScope,
  "amicited.cloud.connectApiKey": AuthSettingsWriteScope,
  "amicited.cloud.resetAccess": AuthSettingsWriteScope,
  "amicited.cloud.disconnect": AuthSettingsWriteScope,
  "amicited.cloud.answerApproval": AuthSettingsWriteScope,
  "amicited.tools.run": AuthOrchestrationOperateScope,
  "amicited.agents.save": AuthOrchestrationOperateScope,
  "amicited.agents.delete": AuthOrchestrationOperateScope,
  "amicited.agents.runNow": AuthOrchestrationOperateScope,
  "amicited.agents.setEnabled": AuthOrchestrationOperateScope,
  "amicited.issues.update": AuthOrchestrationOperateScope,
  "amicited.issues.configureAudit": AuthSettingsWriteScope,
  "amicited.issues.runAudit": AuthOrchestrationOperateScope,
  [WS_METHODS.previewClose]: AuthPreviewOperateScope,
  // Stopping a server signals its processes, as closing a terminal does.
  [WS_METHODS.previewStopLocalServer]: AuthTerminalOperateScope,
  [WS_METHODS.serverRunStorageCleanup]: AuthSettingsWriteScope,
  [WS_METHODS.serverCheckOtlpEndpoint]: AuthSettingsWriteScope,
  [WS_METHODS.serverRefreshProviders]: AuthOrchestrationReadScope,
  [WS_METHODS.pullRequestsRunAction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdate]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsUpdateComment]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSubmitReview]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsReplyToThread]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetThreadResolution]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetReaction]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetFilesViewed]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsRequestReviewers]: AuthSourceControlWriteScope,
  [WS_METHODS.pullRequestsSetLabels]: AuthSourceControlWriteScope,
  // Writing a guide runs a model on this environment's providers, which reading one does not.
  [WS_METHODS.pullRequestsGenerateReviewGuide]: AuthOrchestrationOperateScope,
  [WS_METHODS.projectsCreateFromThread]: AuthOrchestrationOperateScope,
  [WS_METHODS.sourceControlCloneRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlPublishRepository]: AuthSourceControlWriteScope,
  [WS_METHODS.sourceControlStar]: AuthSourceControlWriteScope,
  // Signing in replaces the server's GitHub credential, as saving a token in Settings does.
  [WS_METHODS.sourceControlSignInStart]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInWait]: AuthSettingsWriteScope,
  [WS_METHODS.sourceControlSignInCancel]: AuthSettingsWriteScope,
  [WS_METHODS.projectCloneStart]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneCancel]: AuthSourceControlWriteScope,
  [WS_METHODS.projectCloneRetry]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsPull]: AuthSourceControlWriteScope,
  [WS_METHODS.gitRunStackedAction]: AuthSourceControlWriteScope,
  [WS_METHODS.gitPreparePullRequestThread]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsRemoveWorktree]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsCreateRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsSwitchRef]: AuthSourceControlWriteScope,
  [WS_METHODS.vcsInit]: AuthSourceControlWriteScope,

  // Starts an agent session on this environment that can read its logs and database.
  [WS_METHODS.serverPrepareTriage]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksUpsert]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksSetEnabled]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksDelete]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRunNow]: AuthOrchestrationOperateScope,
  [WS_METHODS.scheduledTasksRotateWebhookToken]: AuthOrchestrationOperateScope,
  [ORCHESTRATION_V2_WS_METHODS.stopWorkflow]: AuthOrchestrationOperateScope,
  // Force stop kills agent processes, as Stop on a terminal does.
  [ORCHESTRATION_V2_WS_METHODS.forceStopThread]: AuthOrchestrationOperateScope,
} as const;
export type ClientGuardedRpcTag = keyof typeof CLIENT_GUARDED_RPC_SCOPES;

const decodePrepareThread = Schema.decodeUnknownSync(GitPreparePullRequestThreadInput);
const decodeStackedAction = Schema.decodeUnknownSync(GitRunStackedActionInput);

export function clientRpcRequiredScopes(
  method: string,
  input: unknown,
): readonly AuthEnvironmentScope[] {
  if (
    method === "amicited.setup.start" ||
    method === "amicited.domains.configure" ||
    method === "amicited.projects.add"
  )
    return [AuthSettingsWriteScope, AuthOrchestrationOperateScope];
  if (method === WS_METHODS.gitPreparePullRequestThread && input !== undefined) {
    const payload = decodePrepareThread(input);
    if (payload.mode === "worktree" && payload.threadId !== undefined)
      return [AuthSourceControlWriteScope, AuthOrchestrationOperateScope];
  }
  if (method === WS_METHODS.gitRunStackedAction && input !== undefined) {
    const payload = decodeStackedAction(input);
    if (
      payload.threadId !== undefined &&
      (payload.action === "create_pr" || payload.action === "commit_push_pr")
    )
      return [AuthSourceControlWriteScope, AuthOrchestrationReadScope];
  }
  return Object.hasOwn(CLIENT_GUARDED_RPC_SCOPES, method)
    ? [CLIENT_GUARDED_RPC_SCOPES[method as ClientGuardedRpcTag]]
    : [];
}
