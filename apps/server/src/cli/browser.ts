import { DATA_DIR_NAME } from "@amicited/identity";
import * as HostProcess from "@t3tools/shared/HostProcess";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import { Command } from "effect/cli";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

import * as PreviewBrowserHost from "../preview/PreviewBrowserHost.ts";
import { resolveBaseDir } from "../os-jank.ts";
import { baseDirFlag } from "./config.ts";
import { resolveRootCliCommand } from "./invocation.ts";

export class BrowserSetupStepError extends Schema.TaggedError<BrowserSetupStepError>()(
  "BrowserSetupStepError",
  { step: Schema.String, detail: Schema.String },
) {
  override get message(): string {
    return `Could not ${this.step}: ${this.detail}`;
  }
}

const runStep = Effect.fn("browserSetup.runStep")(function* (
  step: string,
  command: string,
  args: ReadonlyArray<string>,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const exitCode = yield* spawner
    .exitCode(
      ChildProcess.make(command, args, { stdin: "inherit", stdout: "inherit", stderr: "inherit" }),
    )
    .pipe(Effect.mapError((cause) => new BrowserSetupStepError({ step, detail: String(cause) })));
  if (exitCode !== 0) {
    return yield* new BrowserSetupStepError({ step, detail: `${command} exited with ${exitCode}` });
  }
});

/** Under sudo, an unspecified home uses the invoking user's ~/.amicited. */
const setupBaseDir = Effect.fn("browserSetup.baseDir")(function* (explicit: Option.Option<string>) {
  const env = yield* HostProcess.Environment;
  const raw = Option.getOrUndefined(explicit) ?? env.T3CODE_HOME;
  if (raw !== undefined || env.SUDO_USER === undefined) return yield* resolveBaseDir(raw);
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const entry = yield* spawner
    .string(
      ChildProcess.make("getent", ["passwd", env.SUDO_USER], { stdin: "ignore", stderr: "ignore" }),
    )
    .pipe(Effect.orElseSucceed(() => ""));
  const home = entry.trim().split(":")[5];
  const path = yield* Path.Path;
  return home ? path.join(home, DATA_DIR_NAME) : yield* resolveBaseDir(undefined);
});

const LOADED_APPARMOR_PROFILES = "/sys/kernel/security/apparmor/profiles";

const getentEntry = Effect.fn("browserSetup.getentEntry")(function* (
  database: "passwd" | "group",
  id: number,
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const entry = yield* spawner
    .string(
      ChildProcess.make("getent", [database, String(id)], { stdin: "ignore", stderr: "ignore" }),
    )
    .pipe(Effect.orElseSucceed(() => ""));
  return entry.trim().split(":");
});

/** A umask of 002 leaves homes writable by the owner's own group, which adds no writer. */
const privateGroup = Effect.fn("browserSetup.privateGroup")(function* (uid: number, gid: number) {
  const [user] = yield* getentEntry("passwd", uid);
  const [group, , , members = ""] = yield* getentEntry("group", gid);
  return (
    user !== undefined &&
    user !== "" &&
    group === user &&
    members.split(",").every((member) => member === "" || member === user)
  );
});

/** The profile trusts whoever can write the home or replace it: only its owner and root may. */
export const checkHomeTrusted = Effect.fn("browserSetup.checkHomeTrusted")(function* (
  baseDir: string,
) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const refuse = (detail: string) =>
    new BrowserSetupStepError({ step: "allow Chrome's sandbox", detail });
  const home = yield* fs
    .realPath(baseDir)
    .pipe(
      Effect.mapError(() =>
        refuse(`${baseDir} does not exist yet. Start AmICited once, then run this again.`),
      ),
    );
  let owner: number | undefined;
  for (let dir = home; ; dir = path.dirname(dir)) {
    const info = yield* fs
      .stat(dir)
      .pipe(Effect.mapError((cause) => refuse(`could not check ${dir}: ${cause.message}`)));
    const uid = Option.getOrUndefined(info.uid);
    const gid = Option.getOrUndefined(info.gid);
    owner ??= uid;
    // Sticky directories such as /tmp count too: the profile outlives a home deleted there.
    const sharedWrite =
      (info.mode & 0o002) !== 0 ||
      ((info.mode & 0o020) !== 0 &&
        (uid === undefined || gid === undefined || !(yield* privateGroup(uid, gid))));
    if (info.type !== "Directory" || (uid !== 0 && uid !== owner) || sharedWrite) {
      return yield* refuse(
        `${dir} can be changed by users other than ${home}'s owner and root, who could then use the profile. Fix its owner, or remove write access for its group and others, then run this again.`,
      );
    }
    if (dir === path.dirname(dir)) return home;
  }
});

const aptOffers = Effect.fn("browserSetup.aptOffers")(function* (name: string) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const policy = yield* spawner
    .string(ChildProcess.make("apt-cache", ["policy", name], { stdin: "ignore", stderr: "ignore" }))
    .pipe(Effect.orElseSucceed(() => ""));
  const candidate = /Candidate:\s*(\S+)/.exec(policy)?.[1];
  return candidate !== undefined && candidate !== "(none)";
});

const installedBrowser = Effect.fn("browserSetup.installedBrowser")(function* (baseDir: string) {
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;
  const root = path.join(baseDir, "tools", "chrome-headless-shell");
  for (const platform of yield* fs.readDirectory(root).pipe(Effect.orElseSucceed(() => []))) {
    for (const version of yield* fs
      .readDirectory(path.join(root, platform))
      .pipe(Effect.orElseSucceed(() => []))) {
      const executable = path.join(root, platform, version, "chrome-headless-shell");
      if (yield* fs.exists(executable).pipe(Effect.orElseSucceed(() => false))) {
        return Option.some(executable);
      }
    }
  }
  return Option.none<string>();
});

/**
 * Chrome starts without fonts, but pages then render no text. Without
 * fontconfig there is no `fc-match` at all, which counts as no font.
 */
const fontAvailable = Effect.gen(function* () {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const font = yield* spawner
    .string(
      ChildProcess.make("fc-match", ["--format=%{file}", "sans-serif"], {
        stdin: "ignore",
        stderr: "ignore",
      }),
    )
    .pipe(
      Effect.timeout("5 seconds"),
      Effect.orElseSucceed(() => ""),
    );
  return font.trim() !== "";
}).pipe(Effect.withSpan("browserSetup.fontAvailable"));

const FONT_PACKAGES = ["fontconfig", "fonts-liberation"];

const browserSetupCommand = Command.make("setup", { baseDir: baseDirFlag }).pipe(
  Command.withDescription(
    "Set up this Linux host for AmICited's browser: allow Chrome's sandbox and install its libraries and fonts.",
  ),
  Command.withHandler(({ baseDir }) =>
    Effect.gen(function* () {
      if ((yield* HostProcess.Platform) !== "linux") {
        return yield* Console.log(
          "Nothing to set up: AmICited's browser runs as is on this system.",
        );
      }
      const fs = yield* FileSystem.FileSystem;
      const isRoot = (yield* HostProcess.UserId) === 0;
      const env = yield* HostProcess.Environment;
      const baseDirPath = yield* setupBaseDir(baseDir);
      // sudo resets the environment, so a chosen home has to be on the command line.
      const setupCommand = yield* resolveRootCliCommand(
        PreviewBrowserHost.SETUP_SUBCOMMAND,
        Option.isSome(baseDir) || env.T3CODE_HOME !== undefined ? ["--base-dir", baseDirPath] : [],
      );
      // Root, unless sudo came from another user, is likely the server's own account.
      const rootWarning =
        isRoot && (env.SUDO_USER ?? "root") === "root" && !PreviewBrowserHost.sandboxDisabled(env)
          ? new PreviewBrowserHost.PreviewBrowserRootError().message
          : undefined;

      const needsProfile = yield* PreviewBrowserHost.sandboxBlocked(baseDirPath);
      const profile = yield* PreviewBrowserHost.appArmorProfileFor(baseDirPath);
      const legacyProfile = yield* fs
        .exists(PreviewBrowserHost.LEGACY_APPARMOR_PROFILE_PATH)
        .pipe(Effect.orElseSucceed(() => false));
      const browser = yield* installedBrowser(baseDirPath);
      const missing = Option.isSome(browser)
        ? yield* PreviewBrowserHost.missingLibraries(browser.value)
        : [];
      const needsFonts = !(yield* fontAvailable);
      const hasApt = yield* fs.exists("/usr/bin/apt-get").pipe(Effect.orElseSucceed(() => false));

      if (!needsProfile && !legacyProfile && missing.length === 0 && !needsFonts) {
        return yield* Console.log(
          rootWarning ??
            (Option.isSome(browser)
              ? "This host is ready for AmICited's browser."
              : "Chrome's sandbox is allowed here. AmICited's browser installs on first use; if it then reports missing libraries, run this again."),
        );
      }

      if (!isRoot) {
        if (legacyProfile) {
          yield* Console.log(
            `An earlier setup installed ${PreviewBrowserHost.LEGACY_APPARMOR_PROFILE_PATH}, which lets any program on this host use user namespaces. Setup removes it.`,
          );
        }
        if (needsProfile) {
          yield* Console.log(
            `This host blocks the sandbox AmICited's browser runs in. Setup installs an AppArmor profile${profile ? ` at ${profile.path}` : ""} that allows it for the browser in ${baseDirPath}.`,
          );
        }
        if (missing.length > 0) {
          yield* Console.log(
            `AmICited's browser is missing ${missing.join(", ")}; setup installs them.`,
          );
        }
        if (needsFonts) {
          yield* Console.log(
            "AmICited's browser needs fontconfig and system fonts; setup installs them.",
          );
        }
        return yield* Console.log(`\nThis needs root. Run:\n\n  ${setupCommand}\n`);
      }

      if (legacyProfile) {
        const legacyPath = PreviewBrowserHost.LEGACY_APPARMOR_PROFILE_PATH;
        const unloaded = yield* runStep("unload the old AppArmor profile", "apparmor_parser", [
          "-R",
          legacyPath,
        ]).pipe(
          Effect.as(true),
          Effect.orElseSucceed(() => false),
        );
        // apparmor_parser -R also fails when the profile was never loaded.
        const stillLoaded =
          !unloaded &&
          (yield* fs.readFileString(LOADED_APPARMOR_PROFILES).pipe(
            Effect.map((loaded) =>
              loaded.split("\n").some((line) => line.startsWith("t3-chrome-headless-shell (")),
            ),
            Effect.orElseSucceed(() => true),
          ));
        if (stillLoaded) {
          return yield* new BrowserSetupStepError({
            step: "unload the old AppArmor profile",
            detail: `it is still loaded, so ${legacyPath} was kept. Run this again, or delete that file and reboot.`,
          });
        }
        yield* fs
          .remove(legacyPath)
          .pipe(
            Effect.mapError(
              (cause) =>
                new BrowserSetupStepError({ step: `remove ${legacyPath}`, detail: cause.message }),
            ),
          );
        yield* Console.log(`Removed ${legacyPath}, which matched any path.`);
      }

      if (needsProfile) {
        const home = yield* checkHomeTrusted(baseDirPath);
        const trusted = PreviewBrowserHost.appArmorProfile(home);
        if (trusted === undefined) {
          return yield* new BrowserSetupStepError({
            step: "allow Chrome's sandbox",
            detail: `AppArmor cannot match ${home} exactly. Use a home directory whose path has no control characters or any of " * ? [ ] { } ^ \\ @.`,
          });
        }
        yield* fs
          .writeFileString(trusted.path, trusted.text)
          .pipe(
            Effect.mapError(
              (cause) =>
                new BrowserSetupStepError({ step: `write ${trusted.path}`, detail: cause.message }),
            ),
          );
        // A profile file left unloaded would make the next run report this host ready.
        yield* runStep("load the AppArmor profile", "apparmor_parser", ["-r", trusted.path]).pipe(
          Effect.tapError(() => fs.remove(trusted.path).pipe(Effect.ignore)),
        );
        yield* Console.log("Allowed Chrome's sandbox for AmICited's browser.");
      }

      if ((missing.length > 0 || needsFonts) && !hasApt) {
        if (missing.length > 0) {
          yield* Console.log(
            `AmICited's browser is missing ${missing.join(", ")}. Install them with your package manager, then run this again.`,
          );
        }
        if (needsFonts) {
          yield* Console.log(
            "AmICited's browser needs fontconfig and system fonts. Install them with your package manager, then run this again.",
          );
        }
        return;
      }
      if (missing.length > 0 || needsFonts) {
        yield* runStep("refresh the package lists", "apt-get", ["update"]);
      }

      if (missing.length > 0) {
        const packages = yield* Effect.forEach(PreviewBrowserHost.DEBIAN_PACKAGES, (names) =>
          Effect.findFirst(names, aptOffers).pipe(Effect.map(Option.getOrElse(() => names[0]!))),
        );
        yield* runStep("install the browser's libraries", "apt-get", [
          "install",
          "-y",
          "--no-install-recommends",
          ...packages,
        ]);
        yield* Console.log("Installed the browser's libraries.");
      }

      if (needsFonts) {
        yield* runStep("install the browser's fonts", "apt-get", [
          "install",
          "-y",
          "--no-install-recommends",
          ...FONT_PACKAGES,
        ]);
        if (!(yield* fontAvailable)) {
          return yield* Console.log(
            "Font packages are installed, but Fontconfig still finds no system font. Check its configuration and run setup again.",
          );
        }
        yield* Console.log(
          "Installed the browser's fonts. Restart the AmICited server if browser tabs were already open.",
        );
      }

      yield* Console.log(rootWarning ?? "This host is ready for AmICited's browser.");
    }),
  ),
);

export const browserCommand = Command.make("browser").pipe(
  Command.withDescription("Manage AmICited's headless browser on this host."),
  Command.withSubcommands([browserSetupCommand]),
);
