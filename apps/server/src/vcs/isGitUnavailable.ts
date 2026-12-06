import { GitCommandError, GitManagerError } from "@t3tools/contracts";
import { isMissingExecutable } from "@t3tools/source-control-core/server/discovery";
import * as Schema from "effect/Schema";

const isGitCommandError = Schema.is(GitCommandError);
const isGitManagerError = Schema.is(GitManagerError);

export function isGitUnavailable(error: unknown): boolean {
  const commandError = isGitManagerError(error) ? error.cause : error;
  return isMissingExecutable(isGitCommandError(commandError) ? commandError.cause : commandError);
}

// The macOS /usr/bin/git shim without Command Line Tools runs but cannot do anything.
export const isGitStubOutput = (stderr: string) =>
  /^(?:xcrun|git): error: (?:invalid active developer path\b|active developer path [^\r\n]+ does not exist\r?$|unable to find utility ["']git["'], not a developer tool or in PATH\r?$)/m.test(
    stderr,
  ) ||
  /^xcode-select: note: no developer tools were found\b/im.test(stderr) ||
  /^xcode-select: Failed to locate 'git', (?:requesting installation of command line developer tools|and no install could be requested)\b/m.test(
    stderr,
  ) ||
  /^The ["'“‘]?git["'”’]? command requires the command line developer tools\b/m.test(stderr);
