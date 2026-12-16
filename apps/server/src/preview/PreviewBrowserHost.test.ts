import { makeTestChildProcessHandle } from "@t3tools/shared/testing/childProcessHandle";
import { describe, expect, it } from "@effect/vitest";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as PlatformError from "effect/PlatformError";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";
import { ChildProcessSpawner } from "effect/process";

import * as PreviewBrowserHost from "./PreviewBrowserHost.ts";

// What `ldd` printed for the pinned headless shell in a bare debian:trixie-slim container.
const LDD_IN_BARE_DEBIAN = `\tlinux-vdso.so.1 (0x00007ffd2d1f8000)
\tlibdl.so.2 => /lib/x86_64-linux-gnu/libdl.so.2 (0x00007f0c1b6a1000)
\tlibglib-2.0.so.0 => not found
\tlibnss3.so => not found
\tlibX11.so.6 => not found
\tlibc.so.6 => /lib/x86_64-linux-gnu/libc.so.6 (0x00007f0c1b4c0000)
`;

// Chrome's own abort on Ubuntu 26.04 with unprivileged user namespaces restricted.

const LOADER_ERROR =
  "chrome-headless-shell: error while loading shared libraries: libglib-2.0.so.0: cannot open shared object file: No such file or directory";

const ownedBy = (uid: number, mode = 0o755): FileSystem.File.Info => ({
  type: "File",
  mtime: Option.none(),
  atime: Option.none(),
  birthtime: Option.none(),
  dev: 1n,
  ino: Option.none(),
  mode,
  nlink: Option.none(),
  uid: Option.some(uid),
  gid: Option.some(uid),
  rdev: Option.none(),
  size: ByteSize.bytes(1),
  blksize: Option.none(),
  blocks: Option.none(),
});

const hostReporting = (output: { readonly version: string; readonly ldd: string }) => {
  const commands: Array<string> = [];
  const spawner = ChildProcessSpawner.make((command) =>
    Effect.sync(() => {
      const { command: name, args } = command as unknown as {
        readonly command: string;
        readonly args: ReadonlyArray<string>;
      };
      commands.push([name, ...args].join(" "));
      return makeTestChildProcessHandle({
        pid: ChildProcessSpawner.ProcessId(1),
        exitCode: Effect.succeed(ChildProcessSpawner.ExitCode(0)),
        isRunning: Effect.succeed(false),
        kill: () => Effect.void,
        unref: Effect.succeed(Effect.void),
        stdin: Sink.drain,
        stdout: Stream.empty,
        stderr: Stream.empty,
        all: Stream.make(
          new TextEncoder().encode([name, ...args].includes("ldd") ? output.ldd : output.version),
        ),
        getInputFd: () => Sink.drain,
        getOutputFd: () => Stream.empty,
      });
    }),
  );
  return { spawner, commands };
};

const diagnose = (input: {
  platform: NodeJS.Platform;
  output: string;
  ldd: string;
  version?: string;
  uid?: number;
  stat?: (path: string) => FileSystem.File.Info;
}) => {
  const { spawner, commands } = hostReporting({
    ldd: input.ldd,
    version: input.version ?? LOADER_ERROR,
  });
  return PreviewBrowserHost.diagnoseLaunchFailure({
    executable: "/home/me/.t3/tools/chrome-headless-shell/linux64/154/chrome-headless-shell",
    output: input.output,
    setupCommand: "sudo t3 browser setup",
  }).pipe(
    Effect.provide(
      FileSystem.layerNoop({
        realPath: (path) => Effect.succeed(path),
        // A root-owned file under a home its account owns: the account can still swap it.
        stat: (path) =>
          Effect.succeed(input.stat?.(path) ?? ownedBy(path === "/home/me" ? 1000 : 0)),
      }),
    ),
    Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner),
    Effect.provideService(HostProcess.Platform, input.platform),
    Effect.provideService(HostProcess.UserId, input.uid ?? 1000),
    Effect.map((error) => ({ error, commands })),
  );
};

describe("diagnoseLaunchFailure", () => {
  it.effect("explains how to restart a root server without Chrome's sandbox", () =>
    Effect.gen(function* () {
      const { error, commands } = yield* diagnose({
        platform: "linux",
        uid: 0,
        output: PreviewBrowserHost.NO_SANDBOX_SIGNATURE,
        ldd: "",
      });
      expect(error).toBeInstanceOf(PreviewBrowserHost.PreviewBrowserRootError);
      expect(error?.message).toContain("T3 server is running as root");
      expect(error?.message).toContain("T3 server's environment and restart the server");
      expect(error?.message).toContain("AMICITED_SERVER_BROWSER_SANDBOX=0 t3 serve");
      expect(error?.message).toContain("Environment=AMICITED_SERVER_BROWSER_SANDBOX=0");
      expect(error?.message).toContain("this disables Chrome's sandbox");
      expect(commands).toEqual([]);
    }),
  );

  it.effect("keeps host setup guidance for a nonroot sandbox failure", () =>
    Effect.gen(function* () {
      const { error } = yield* diagnose({
        platform: "linux",
        output: PreviewBrowserHost.NO_SANDBOX_SIGNATURE,
        ldd: "",
      });
      expect(error).toBeInstanceOf(PreviewBrowserHost.PreviewBrowserSandboxError);
      expect(error?.message).toContain("Run `sudo t3 browser setup` on the host");
    }),
  );

  it.effect("names every library the loader cannot find", () =>
    Effect.gen(function* () {
      const { error } = yield* diagnose({
        platform: "linux",
        output: "error while loading shared libraries: libglib-2.0.so.0",
        ldd: LDD_IN_BARE_DEBIAN,
      });
      expect(error).toMatchObject({
        _tag: "PreviewBrowserLibrariesError",
        libraries: ["libglib-2.0.so.0", "libnss3.so", "libX11.so.6"],
      });
      expect(error?.message).toContain("Run `sudo t3 browser setup` on the host");

      // `browser setup` probes as root a browser the server's own account installed and could swap.
      const asRoot = yield* diagnose({
        platform: "linux",
        uid: 0,
        output: "error while loading shared libraries: libglib-2.0.so.0",
        ldd: LDD_IN_BARE_DEBIAN,
      });
      expect(asRoot.error).toMatchObject({
        libraries: ["libglib-2.0.so.0", "libnss3.so", "libX11.so.6"],
      });
      expect(asRoot.commands.map((command) => command.split(" -- ")[0])).toEqual([
        "setpriv --reuid=1000 --regid=1000 --clear-groups",
        "setpriv --reuid=1000 --regid=1000 --clear-groups",
      ]);

      // Root owns every directory, but anyone can add to a sticky one and swap their own entry.
      const groupWritable = yield* diagnose({
        platform: "linux",
        uid: 0,
        output: "error while loading shared libraries: libglib-2.0.so.0",
        ldd: LDD_IN_BARE_DEBIAN,
        stat: (path) => ownedBy(0, path === "/home" ? 0o1777 : 0o755),
      });
      expect(groupWritable.commands).toEqual([]);

      // Another account above the owner's home could swap that home for its own.
      const otherAbove = yield* diagnose({
        platform: "linux",
        uid: 0,
        output: "error while loading shared libraries: libglib-2.0.so.0",
        ldd: LDD_IN_BARE_DEBIAN,
        stat: (path) => ownedBy(path === "/home/me" ? 1000 : path === "/home" ? 2000 : 0),
      });
      expect(otherAbove.commands).toEqual([]);

      // Others can swap entries in a home its owner left group-writable.
      const openHome = yield* diagnose({
        platform: "linux",
        uid: 0,
        output: "error while loading shared libraries: libglib-2.0.so.0",
        ldd: LDD_IN_BARE_DEBIAN,
        stat: (path) => (path === "/home/me" ? ownedBy(1000, 0o775) : ownedBy(0)),
      });
      expect(openHome.commands).toEqual([]);
    }),
  );

  it.effect("trusts the browser's own start over ldd", () =>
    Effect.gen(function* () {
      // NixOS: ldd lists libraries that nix-ld still provides to the real loader.
      const { error } = yield* diagnose({
        platform: "linux",
        output: "crashed",
        ldd: LDD_IN_BARE_DEBIAN,
        version: "Google Chrome for Testing 154.0.8037.92\n",
      });
      expect(error).toBeUndefined();
    }),
  );
});

describe("AppArmor profile", () => {
  const HOME = "/home/me/.amicited";
  const profile = PreviewBrowserHost.appArmorProfile(HOME)!;

  const blocked = (files: Readonly<Record<string, string>>) =>
    PreviewBrowserHost.sandboxBlocked(`${HOME}/`).pipe(
      Effect.provide(
        FileSystem.layerNoop({
          readFileString: (path) =>
            path in files
              ? Effect.succeed(files[path]!)
              : Effect.fail(
                  PlatformError.systemError({
                    _tag: "NotFound",
                    module: "FileSystem",
                    method: "readFileString",
                    pathOrDescriptor: path,
                  }),
                ),
        }),
      ),
      Effect.provideService(HostProcess.Platform, "linux"),
    );

  it("attaches only to the browser under one home", () => {
    expect(profile.text).toContain(
      `"${HOME}/tools/chrome-headless-shell/*/*/chrome-headless-shell"`,
    );
    expect(profile.text).not.toContain("**");
    expect(profile.path).toMatch(/^\/etc\/apparmor\.d\/t3-chrome-headless-shell-[0-9a-f]{16}$/);
    expect(PreviewBrowserHost.appArmorProfile(`${HOME}/`)).toEqual(profile);
    expect(PreviewBrowserHost.appArmorProfile("/home/other/.amicited")?.path).not.toBe(
      profile.path,
    );
  });

  it("refuses a home AppArmor would read as a pattern or as more rules", () => {
    for (const home of ["relative/.amicited", "/home/*", "/home/{a,b}", "/home/a\n}", '/home/"a']) {
      expect(PreviewBrowserHost.appArmorProfile(home)).toBeUndefined();
    }
  });

  it.effect("still needs setup when only the any-path profile is installed", () =>
    Effect.gen(function* () {
      const restricted = { "/proc/sys/kernel/apparmor_restrict_unprivileged_userns": "1\n" };
      expect(
        yield* blocked({ ...restricted, [PreviewBrowserHost.LEGACY_APPARMOR_PROFILE_PATH]: "" }),
      ).toBe(true);
      expect(yield* blocked({ ...restricted, [profile.path]: profile.text })).toBe(false);
      expect(yield* blocked({})).toBe(false);
    }),
  );
});
