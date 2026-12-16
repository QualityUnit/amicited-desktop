import * as Effect from "effect/Effect";
import { ChildProcessSpawner } from "effect/process";

export function makeTestChildProcessHandle(
  params: Omit<Parameters<typeof ChildProcessSpawner.makeHandle>[0], "exitStatus">,
) {
  return ChildProcessSpawner.makeHandle({
    ...params,
    exitStatus: Effect.map(params.exitCode, (code) => ({ _tag: "Exited" as const, code })),
  });
}
