import { GitCommandError } from "@t3tools/contracts";
import * as Effect from "effect/Effect";
import * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";

const isGitCommandError = Schema.is(GitCommandError);

export class SetupRequestError extends Schema.TaggedError<SetupRequestError>()(
  "SetupRequestError",
  { cause: Schema.Defect() },
) {}

export function logSetupFailure(message: string, error: unknown) {
  // Error text and stacks can include website inputs, cloud responses, and process output.
  const causes: string[] = [];
  for (let cause = error; causes.length < 6 && cause instanceof Error; cause = cause.cause) {
    if (PlatformError.isPlatformError(cause)) {
      const { module, method, _tag } = cause.reason;
      causes.push(`${module}.${method} (${_tag})`);
    } else if (isGitCommandError(cause)) {
      causes.push(`${cause.operation} (${cause.reason ?? cause.exitCode ?? "GitCommandError"})`);
    } else {
      causes.push(cause.constructor.name);
    }
  }
  return Effect.logWarning(message, { causes });
}
