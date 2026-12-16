// @effect-diagnostics nodeBuiltinImport:off globalConsole:off
// Launches a packaged desktop app against a seeded T3 home, opens a thread, and checks its
// messages render. Release jobs run it so a build whose backend or bundle cannot start fails
// before it is published.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeTimersPromises from "node:timers/promises";
import * as NodeUtil from "node:util";
import { chromium, type Browser, type Page } from "playwright-core";

// A snapshot from an older build on purpose: the packaged server must migrate it forward, as it
// does for every upgrading user. It holds one project and two threads, nothing else.
const FIXTURE_DB = NodePath.join(import.meta.dirname, "fixtures/desktop-launch/statev2.sqlite");
const THREAD_TITLE = "Release launch check";
const THREAD_MESSAGE = "The release opens and shows this thread.";
const STEP_TIMEOUT_MS = 60_000;
const WORKSPACE_ID = "desktop-launch-check";
const SIGNED_IN_ACCOUNT = {
  state: "signed_in",
  currentWorkspaceId: WORKSPACE_ID,
  signingIn: false,
  workspaces: [
    {
      id: WORKSPACE_ID,
      name: THREAD_TITLE,
      email: "release-check@example.com",
      userName: THREAD_TITLE,
      plan: "Free",
      access: "free",
      sessionEnded: false,
      attentionCount: 0,
      websites: [],
    },
  ],
};

function readRpcFrame(
  frame: string | Buffer,
): { _tag?: string; id?: string | number; tag?: string; requestId?: string | number } | undefined {
  try {
    return JSON.parse(frame.toString());
  } catch {
    // Large RPC replies can span multiple frames. Forward those frames intact.
    return undefined;
  }
}

const { values } = NodeUtil.parseArgs({
  options: {
    executable: { type: "string" },
    "artifacts-dir": { type: "string" },
  },
});
const executable = values.executable;
if (!executable)
  throw new Error("Usage: smoke-desktop-app.ts --executable <app> [--artifacts-dir <dir>]");
const artifactsDir = NodePath.resolve(values["artifacts-dir"] ?? "desktop-launch-check");

const home = NodeFS.mkdtempSync(NodePath.join(NodeOS.tmpdir(), "t3-desktop-launch-"));
const t3Home = NodePath.join(home, "t3");
NodeFS.mkdirSync(NodePath.join(t3Home, "userdata"), { recursive: true });
NodeFS.copyFileSync(FIXTURE_DB, NodePath.join(t3Home, "userdata/statev2.sqlite"));
const appOutput = NodePath.join(home, "app-output.log");

let step = "launching the app";
let app: NodeChildProcess.ChildProcess | undefined;
let browser: Browser | undefined;
try {
  // Packaged builds disable the --inspect fuse that Playwright's Electron launcher relies on, so
  // the check attaches to Chromium's DevTools endpoint instead.
  app = NodeChildProcess.spawn(
    executable,
    // Linux CI runners do not allow the Chromium sandbox's user namespaces.
    ["--no-sandbox", "--remote-debugging-port=0"],
    {
      // HOME stays real: on macOS a fake HOME has no login keychain, and safeStorage blocks the
      // main process on a keychain dialog. macOS keeps its Electron profile in the runner's HOME.
      env: {
        ...process.env,
        XDG_CONFIG_HOME: NodePath.join(home, ".config"),
        XDG_DATA_HOME: NodePath.join(home, ".local/share"),
        AMICITED_HOME: t3Home,
        AMICITED_TELEMETRY_ENABLED: "false",
        AMICITED_DISABLE_AUTO_UPDATE: "true",
      },
      stdio: ["ignore", "pipe", "pipe"],
    },
  );
  const launched = app;
  launched.stdout?.on("data", (chunk) => NodeFS.appendFileSync(appOutput, chunk));
  launched.stderr?.on("data", (chunk) => NodeFS.appendFileSync(appOutput, chunk));
  const devTools = new Promise<string>((resolve, reject) => {
    let stderr = "";
    const onStderr = (chunk: Buffer) => {
      stderr += chunk.toString();
      const match = /DevTools listening on (ws:\/\/\S+)/u.exec(stderr);
      if (!match?.[1]) return;
      launched.stderr?.off("data", onStderr);
      resolve(match[1]);
    };
    launched.stderr?.on("data", onStderr);
    launched.once("exit", (code, signal) => {
      reject(new Error(`The app exited (${signal ?? code}) before opening DevTools.`));
    });
  });
  const endpoint = await Promise.race([
    devTools,
    NodeTimersPromises.setTimeout(STEP_TIMEOUT_MS, undefined, { ref: false }).then(() => {
      throw new Error(`No DevTools endpoint after ${STEP_TIMEOUT_MS}ms.`);
    }),
  ]);
  browser = await chromium.connectOverCDP(endpoint, { timeout: STEP_TIMEOUT_MS });
  // A backend that never starts leaves no window, or only the "could not start" window, so the
  // thread wait below fails either way and its screenshot shows the startup error.
  step = "waiting for the first window";
  const context = browser.contexts()[0];
  if (!context) throw new Error("The app exposed no browser context.");
  const page: Page =
    context.pages()[0] ?? (await context.waitForEvent("page", { timeout: STEP_TIMEOUT_MS }));
  try {
    step = "waiting for the AmICited sign-in screen";
    await page.waitForURL(/^amicited:\/\/app\//u, { timeout: STEP_TIMEOUT_MS });
    await page.getByRole("button", { name: "Continue with AmICited", exact: true }).waitFor({
      timeout: STEP_TIMEOUT_MS,
    });

    // Exercise the account gate with a local signed-in fixture, leaving the packaged server
    // responsible for every other RPC, including the domain list, sidebar and thread history.
    step = "opening the signed-in developer workspace";
    await page.routeWebSocket("**/ws?*", (socket) => {
      const server = socket.connectToServer();
      let accountRequestId: string | number | undefined;
      socket.onMessage((frame) => {
        const message = readRpcFrame(frame);
        if (message?._tag === "Request" && message.tag === "amicited.account.subscribe") {
          accountRequestId = message.id;
        }
        server.send(frame);
      });
      server.onMessage((frame) => {
        const message = readRpcFrame(frame);
        if (
          accountRequestId !== undefined &&
          message?._tag === "Chunk" &&
          message.requestId === accountRequestId
        ) {
          socket.send(JSON.stringify({ ...message, values: [SIGNED_IN_ACCOUNT] }));
        } else {
          socket.send(frame);
        }
      });
    });
    await page.evaluate(() => {
      localStorage.setItem("amicited.developer-surface", "developer");
    });
    await page.reload();
    step = `finding "${THREAD_TITLE}" in the sidebar`;
    const thread = page.locator("li[data-thread-item]", { hasText: THREAD_TITLE });
    await thread.waitFor({ timeout: STEP_TIMEOUT_MS });
    step = "opening the thread";
    await thread.click();
    await page.getByText(THREAD_MESSAGE).waitFor({ timeout: STEP_TIMEOUT_MS });
  } catch (error) {
    NodeFS.mkdirSync(artifactsDir, { recursive: true });
    await page
      .screenshot({ path: NodePath.join(artifactsDir, "window.png"), timeout: 10_000 })
      .catch(() => {});
    throw error;
  }
  console.log("Desktop launch check passed: the app opened and showed the seeded thread.");
} catch (error) {
  console.error(`Desktop launch check failed while ${step}.`);
  NodeFS.mkdirSync(artifactsDir, { recursive: true });
  console.error(error instanceof Error ? error.message : error);
  if (NodeFS.existsSync(appOutput)) {
    NodeFS.copyFileSync(appOutput, NodePath.join(artifactsDir, "app-output.log"));
  }
  const logs = NodePath.join(t3Home, "userdata/logs");
  if (NodeFS.existsSync(logs)) {
    NodeFS.cpSync(logs, NodePath.join(artifactsDir, "logs"), { recursive: true });
    const serverLog = NodePath.join(logs, "server-child.log");
    if (NodeFS.existsSync(serverLog)) {
      console.error("\nLast backend output (server-child.log):");
      console.error(NodeFS.readFileSync(serverLog, "utf8").split("\n").slice(-20).join("\n"));
    }
  }
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (app && app.exitCode === null && app.signalCode === null) {
    // A hung app never finishes quitting; kill it so the job does not wait for its timeout.
    const child = app;
    const exited = new Promise((resolve) => child.once("exit", resolve));
    child.kill("SIGTERM");
    await Promise.race([exited, NodeTimersPromises.setTimeout(10_000, undefined, { ref: false })]);
    child.kill("SIGKILL");
  }
  NodeFS.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
}
