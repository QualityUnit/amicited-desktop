import { describe, expect, it } from "@effect/vitest";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as PlatformError from "effect/PlatformError";

import { checkHomeTrusted } from "./browser.ts";

const ROOT_DIRS = { "/": [0, 0o755], "/home": [0, 0o755], "/tmp": [0, 0o1777] } as const;

const checkHome = (home: string, dirs: Readonly<Record<string, readonly [number, number]>>) => {
  const tree: Readonly<Record<string, readonly [number, number]>> = { ...ROOT_DIRS, ...dirs };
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
          realPath: (path) =>
            path in tree ? Effect.succeed(path) : Effect.fail(missing("realPath", path)),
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
      // A umask of 002 leaves homes writable by the owner's private group.
      expect(
        yield* checkHome("/home/me/.amicited", {
          "/home/me": [1000, 0o750],
          "/home/me/.amicited": [1000, 0o775],
        }),
      ).toBe("trusted /home/me/.amicited");
    }),
  );

  it.effect("refuses a home another user could create, replace or write, even under /tmp", () =>
    Effect.gen(function* () {
      expect(yield* checkHome("/tmp/x", {})).toContain("does not exist yet");
      expect(yield* checkHome("/tmp/x", { "/tmp/x": [1000, 0o700] })).toContain(
        "/tmp can be changed",
      );
      expect(
        yield* checkHome("/home/me/.amicited", {
          "/home/me": [1000, 0o750],
          "/home/me/.amicited": [1000, 0o777],
        }),
      ).toContain("/home/me/.amicited can be changed");
      expect(
        yield* checkHome("/home/me/.amicited", {
          "/home/me": [1001, 0o755],
          "/home/me/.amicited": [1000, 0o700],
        }),
      ).toContain("/home/me can be changed");
      expect(
        yield* checkHome("/home/me/.amicited", {
          "/home/me": [1000, 0o757],
          "/home/me/.amicited": [1000, 0o700],
        }),
      ).toContain("/home/me can be changed");
    }),
  );
});
