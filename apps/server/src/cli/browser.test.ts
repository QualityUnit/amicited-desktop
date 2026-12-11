import { describe, expect, it } from "@effect/vitest";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import { checkHomeTrusted } from "./browser.ts";

type Dir = readonly [uid: number, mode: number];

const ROOT_DIRS: Readonly<Record<string, Dir>> = {
  "/": [0, 0o755],
  "/home": [0, 0o755],
  "/tmp": [0, 0o1777],
};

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
              gid: Option.none(),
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
      expect(
        yield* checkHome(
          "/srv/link",
          { "/home/me": [1000, 0o750], "/home/me/.amicited": [1000, 0o700] },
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
        // Group write is also the ACL mask, so even the owner's private group cannot have it.
        [
          "/home/me/.amicited",
          { "/home/me": [1000, 0o750], "/home/me/.amicited": [1000, 0o775] },
          "/home/me/.amicited can be changed",
        ],
      ];
      for (const [home, dirs, detail] of refusals) {
        expect(yield* checkHome(home, dirs)).toContain(detail);
      }
    }),
  );
});
