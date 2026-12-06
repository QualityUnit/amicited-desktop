import { GitCommandError, GitManagerError } from "@t3tools/contracts";
import { isMissingExecutable } from "@t3tools/source-control-core/server/discovery";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

const isGitCommandError = Schema.is(GitCommandError);
const isGitManagerError = Schema.is(GitManagerError);

/** Git is not installed: VcsProcess reports a spawn error, the driver's own runner a raw ChildProcess NotFound. */
export function isGitUnavailable(error: unknown): boolean {
  const commandError = isGitManagerError(error) ? error.cause : error;
  if (!isGitCommandError(commandError)) return isMissingExecutable(commandError);
  const cause = commandError.cause;
  return (
    isMissingExecutable(cause) ||
    (PlatformError.isPlatformError(cause) &&
      cause.reason._tag === "NotFound" &&
      cause.reason.module === "ChildProcess")
  );
}
