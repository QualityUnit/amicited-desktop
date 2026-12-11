// @effect-diagnostics nodeBuiltinImport:off - Effect has no digest.
import { CLI_NAME, PRODUCT_NAME } from "@amicited/identity";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as NodeCrypto from "node:crypto";

export const SETUP_SUBCOMMAND = "browser setup";

export const NO_SANDBOX_SIGNATURE = "No usable sandbox";

export const sandboxDisabled = (env: Readonly<Record<string, string | undefined>>) =>
  env.T3CODE_SERVER_BROWSER_SANDBOX === "0";

/** Set on Ubuntu 23.10+: unprivileged user namespaces need an AppArmor profile. */
const USERNS_RESTRICTION = "/proc/sys/kernel/apparmor_restrict_unprivileged_userns";
/** Attached to every path; setup unloads and deletes it. */
export const LEGACY_APPARMOR_PROFILE_PATH = "/etc/apparmor.d/t3-chrome-headless-shell";

/** AppArmor reads these as globs, quotes, escapes or variables, or they would end the line. */
const APPARMOR_PATH_SPECIAL = /[\x00-\x1f\x7f"*?[\]{}^\\@]/;

export interface AppArmorProfile {
  readonly path: string;
  readonly text: string;
}

/**
 * Attaches only under one resolved home, so only that home's writers can use it, not any
 * user who copies a binary to a matching path. Ubuntu's Chrome profile is also unconfined.
 */
export const appArmorProfile = (realBaseDir: string): AppArmorProfile | undefined => {
  if (!realBaseDir.startsWith("/") || APPARMOR_PATH_SPECIAL.test(realBaseDir)) return undefined;
  const base = realBaseDir.replace(/\/+$/, "");
  const name = `t3-chrome-headless-shell-${NodeCrypto.createHash("sha256").update(base).digest("hex").slice(0, 16)}`;
  return {
    path: `/etc/apparmor.d/${name}`,
    text: `# Written by \`${CLI_NAME} browser setup\`: lets ${PRODUCT_NAME}'s headless browser in ${base} use Chrome's sandbox.
abi <abi/4.0>,
include <tunables/global>

profile ${name} "${base}/tools/chrome-headless-shell/*/*/chrome-headless-shell" flags=(unconfined) {
  userns,

  include if exists <local/${name}>
}
`,
  };
};

/** AppArmor matches the executable's resolved path, so symlinks in the home must be resolved. */
export const appArmorProfileFor = Effect.fn("PreviewBrowserHost.appArmorProfileFor")(function* (
  baseDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  return appArmorProfile(yield* fs.realPath(baseDir).pipe(Effect.orElseSucceed(() => baseDir)));
});

/** Ubuntu 24.04 and Debian 13 use some t64 library names; choose names available through apt. */
export const DEBIAN_PACKAGES: ReadonlyArray<ReadonlyArray<string>> = [
  ["libnss3"],
  ["libglib2.0-0t64", "libglib2.0-0"],
  ["libatk1.0-0t64", "libatk1.0-0"],
  ["libatk-bridge2.0-0t64", "libatk-bridge2.0-0"],
  ["libatspi2.0-0t64", "libatspi2.0-0"],
  ["libdbus-1-3"],
  ["libx11-6"],
  ["libxcb1"],
  ["libxcomposite1"],
  ["libxdamage1"],
  ["libxext6"],
  ["libxfixes3"],
  ["libxrandr2"],
  ["libxkbcommon0"],
  ["libgbm1"],
  ["libasound2t64", "libasound2"],
  ["libexpat1"],
];

export class PreviewBrowserSandboxError extends Schema.TaggedError<PreviewBrowserSandboxError>()(
  "PreviewBrowserSandboxError",
  { setupCommand: Schema.String },
) {
  override get message(): string {
    return `This host blocks the sandbox T3's browser runs in (AppArmor on Ubuntu 23.10+). Run \`${this.setupCommand}\` on the host once to allow it, then try again.`;
  }
}

export class PreviewBrowserLibrariesError extends Schema.TaggedError<PreviewBrowserLibrariesError>()(
  "PreviewBrowserLibrariesError",
  { setupCommand: Schema.String, libraries: Schema.Array(Schema.String) },
) {
  override get message(): string {
    return `This host is missing libraries T3's browser needs (${this.libraries.join(", ")}). Run \`${this.setupCommand}\` on the host to install them, then try again.`;
  }
}

/** Chrome will not start its sandbox as root (crbug.com/638180), which no host setup fixes. */
export class PreviewBrowserRootError extends Schema.TaggedError<PreviewBrowserRootError>()(
  "PreviewBrowserRootError",
  {},
) {
  override get message(): string {
    return "T3 server is running as root; Chrome's sandbox cannot start. Run T3 as a nonroot user. Otherwise set `AMICITED_SERVER_BROWSER_SANDBOX=0` in the T3 server's environment and restart the server; this disables Chrome's sandbox. Manual: `AMICITED_SERVER_BROWSER_SANDBOX=0 t3 serve`. Systemd: add `Environment=AMICITED_SERVER_BROWSER_SANDBOX=0` under `[Service]`, reload systemd, then restart the service. `t3 browser setup` cannot fix root sandboxing.";
  }
}

export type PreviewBrowserHostError =
  | PreviewBrowserSandboxError
  | PreviewBrowserLibrariesError
  | PreviewBrowserRootError;

const MISSING_LIBRARY = /^\s*(\S+) => not found$/gm;
const LOADER_ERROR = /error while loading shared libraries: ([^:\s]+)/;

export const diagnoseLaunchFailure = Effect.fn("PreviewBrowserHost.diagnoseLaunchFailure")(
  function* (input: {
    readonly executable: string;
    readonly output: string;
    readonly setupCommand: string;
  }) {
    const { setupCommand } = input;
    if (input.output.includes(NO_SANDBOX_SIGNATURE)) {
      // Playwright reports Chrome's refusal to sandbox as root as a sandbox failure too.
      return (yield* HostProcess.UserId) === 0
        ? new PreviewBrowserRootError()
        : new PreviewBrowserSandboxError({ setupCommand });
    }
    if ((yield* HostProcess.Platform) !== "linux") return undefined;
    const libraries = yield* missingLibraries(input.executable);
    return libraries.length === 0
      ? undefined
      : new PreviewBrowserLibrariesError({ setupCommand, libraries });
  },
);

/** Detect missing libraries with --version; ldd can report misses that NixOS nix-ld provides. */
export const missingLibraries = Effect.fn("PreviewBrowserHost.missingLibraries")(function* (
  executable: string,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  // As root, run the file as the one account that owns it or a directory above it, since that
  // account could swap it between check and exec; ldd runs the file's loader too. The real path
  // leaves no symlink to swap. Any other way to swap a component skips the probe.
  let target = executable;
  let runAs: ReadonlyArray<string> = [];
  if ((yield* HostProcess.UserId) === 0) {
    const fs = yield* FileSystem.FileSystem;
    const real = yield* fs.realPath(executable).pipe(Effect.option);
    if (Option.isNone(real)) return [];
    target = real.value;
    let owner: number | undefined;
    for (let at = target; ; at = at.slice(0, at.lastIndexOf("/")) || "/") {
      const info = yield* fs.stat(at).pipe(Effect.option);
      if (Option.isNone(info)) return [];
      const { uid, gid, mode } = info.value;
      if (Option.isNone(uid) || Option.isNone(gid)) return [];
      // Group or other write, even sticky, lets another account swap an entry (as browser setup's
      // home check rules: group write is also the ACL mask).
      if ((mode & 0o022) !== 0) return [];
      if (uid.value !== 0 && owner === undefined) {
        owner = uid.value;
        runAs = ["setpriv", `--reuid=${uid.value}`, `--regid=${gid.value}`, "--clear-groups", "--"];
      } else if (uid.value !== 0 && uid.value !== owner) {
        return [];
      }
      if (at === "/") break;
    }
  }
  const run = (command: string, args: ReadonlyArray<string>) => {
    const [name = command, ...argv] = [...runAs, command, ...args];
    return spawner
      .string(ChildProcess.make(name, argv, { stdin: "ignore" }), { includeStderr: true })
      .pipe(
        Effect.timeout("5 seconds"),
        Effect.orElseSucceed(() => ""),
      );
  };
  const loaderError = LOADER_ERROR.exec(yield* run(target, ["--version"]))?.[1];
  if (loaderError === undefined) return [];
  const listed = [...(yield* run("ldd", [target])).matchAll(MISSING_LIBRARY)].map(
    (match) => match[1]!,
  );
  return listed.length > 0 ? listed : [loaderError];
});

export const sandboxBlocked = Effect.fn("PreviewBrowserHost.sandboxBlocked")(function* (
  baseDir: string,
) {
  if ((yield* HostProcess.Platform) !== "linux") return false;
  const fs = yield* FileSystem.FileSystem;
  const restricted = yield* fs.readFileString(USERNS_RESTRICTION).pipe(
    Effect.map((value) => value.trim() === "1"),
    Effect.orElseSucceed(() => false),
  );
  if (!restricted) return false;
  const profile = yield* appArmorProfileFor(baseDir);
  if (profile === undefined) return true;
  const installed = yield* fs
    .readFileString(profile.path)
    .pipe(Effect.orElseSucceed(() => undefined));
  return installed !== profile.text;
});
