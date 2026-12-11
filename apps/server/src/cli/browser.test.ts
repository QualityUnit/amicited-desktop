import { describe, expect, it } from "@effect/vitest";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import { checkHomeTrusted } from "./browser.ts";

/** uid, mode and gid (the uid's private group when omitted). */
type Dir = readonly [uid: number, mode: number, gid?: number];

const ROOT_DIRS: Readonly<Record<string, Dir>> = {
  "/": [0, 0o755],
  "/home": [0, 0o755],
  "/tmp": [0, 0o1777],
};

const GETENT: Readonly<Record<string, string>> = {
  "passwd 0": "root:x:0:0:root:/root:/bin/bash",
  "passwd 1000": "me:x:1000:1000::/home/me:/bin/bash",
  "group 0": "root:x:0:",
  "group 1000": "me:x:1000:",
  "group 1001": "other:x:1001:",
  "group 100": "users:x:100:me,other",
};

const getent = ChildProcessSpawner.make((command) =>
  Effect.sync(() => {
    const { args } = command as unknown as { readonly args: ReadonlyArray<string> };
    const entry = GETENT[args.join(" ")];
    return ChildProcessSpawner.makeHandle({
      pid: ChildProcessSpawner.ProcessId(1),
      exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(entry === undefined ? 2 : 0)),
      isRunning: Effect.succeed(false),
      kill: () => Effect.void,
      unref: Effect.succeed(Effect.void),
      stdin: Sink.drain,
      stdout: entry === undefined ? Stream.empty : Stream.make(new TextEncoder().encode(entry)),
      stderr: Stream.empty,
      all: Stream.empty,
      getInputFd: () => Sink.drain,
      getOutputFd: () => Stream.empty,
    });
  }),
);

const checkHome = (
  home: string,
  dirs: Readonly<Record<string, Dir>>,
  links: Readonly<Record<string, string>> = {},
) => {
  const tree: Readonly<Record<string, Dir>> = { ...ROOT_DIRS, ...dirs };
  const missing = (method: string, path: string) =>
    PlatformError.systemError({
      _tag: "NotFound",
      module: "FileSystem",
      method,
      pathOrDescriptor: path,
    });
  return checkHomeTrusted(home).pipe(
    Effect.map((resolved) => `trusted ${resolved}`),
    Effect.catchTags({ BrowserSetupStepError: (error) => Effect.succeed(error.detail) }),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, getent),
    Effect.provide(
      Layer.merge(
        Path.layer,
        FileSystem.layerNoop({
          realPath: (path) => {
            const real = links[path] ?? path;
            return real in tree ? Effect.succeed(real) : Effect.fail(missing("realPath", path));
          },
          stat: (path) => {
            const entry = tree[path];
            if (entry === undefined) return Effect.fail(missing("stat", path));
            return Effect.succeed({
              type: "Directory",
              mtime: Option.none(),
              atime: Option.none(),
              birthtime: Option.none(),
              dev: 1n,
              ino: Option.none(),
              mode: entry[1],
              nlink: Option.none(),
              uid: Option.some(entry[0]),
              gid: Option.some(entry[2] ?? entry[0]),
              rdev: Option.none(),
              size: ByteSize.bytes(0),
              blksize: Option.none(),
              blocks: Option.none(),
            });
          },
        }),
      ),
    ),
  );
};

describe("checkHomeTrusted", () => {
  it.effect("trusts a home only its owner and root can change", () =>
    Effect.gen(function* () {
      expect(
        yield* checkHome("/home/me/.amicited", {
          "/home/me": [1000, 0o750],
          "/home/me/.amicited": [1000, 0o700],
        }),
      ).toBe("trusted /home/me/.amicited");
      // A umask of 002 leaves homes writable by the owner's private group.
      expect(
        yield* checkHome(
          "/srv/link",
          { "/home/me": [1000, 0o750], "/home/me/.amicited": [1000, 0o775] },
          { "/srv/link": "/home/me/.amicited" },
        ),
      ).toBe("trusted /home/me/.amicited");
    }),
  );

  it.effect("refuses a home another user could create, replace or write, even under /tmp", () =>
    Effect.gen(function* () {
      const refusals: ReadonlyArray<readonly [string, Readonly<Record<string, Dir>>, string]> = [
        ["/tmp/x", {}, "does not exist yet"],
        ["/tmp/x", { "/tmp/x": [1000, 0o700] }, "/tmp can be changed"],
        [
          "/home/me/.amicited",
          { "/home/me": [1000, 0o750], "/home/me/.amicited": [1000, 0o777] },
          "/home/me/.amicited can be changed",
        ],
        [
          "/home/me/.amicited",
          { "/home/me": [1001, 0o755], "/home/me/.amicited": [1000, 0o700] },
          "/home/me can be changed",
        ],
        [
          "/home/me/.amicited",
          { "/home/me": [1000, 0o770, 100], "/home/me/.amicited": [1000, 0o700] },
          "/home/me can be changed",
        ],
        [
          "/home/me/.amicited",
          { "/home/me": [1000, 0o750], "/home/me/.amicited": [1000, 0o770, 1001] },
          "/home/me/.amicited can be changed",
        ],
      ];
      for (const [home, dirs, detail] of refusals) {
        expect(yield* checkHome(home, dirs)).toContain(detail);
      }
    }),
  );
});
