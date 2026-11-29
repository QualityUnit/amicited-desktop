/// <reference lib="dom" />
// @effect-diagnostics nodeBuiltinImport:off - Standalone browser harness owns its Node processes and temporary files.
// @effect-diagnostics globalTimers:off - Bounds startup readiness outside the Effect runtime.
// @effect-diagnostics globalConsole:off - CLI prints the capture destination.

// Captures every marketer Settings view against a signed-in fixture account.
// Usage: node scripts/amicited/settings-screenshots.ts [out-dir]

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodeFSP from "node:fs/promises";
import * as NodeHttp from "node:http";
import * as NodeModule from "node:module";
import * as NodeNet from "node:net";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import { chromium } from "playwright-core";

const root = NodePath.resolve(import.meta.dirname, "../..");
const out = NodePath.resolve(process.argv[2] ?? ".amicited-shots/settings");
await NodeFSP.mkdir(out, { recursive: true });
const home = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "amicited-settings-"));
const stateDir = NodePath.join(home, "userdata");
const workspaceId = "capture-workspace";

// A local MCP endpoint that accepts any key, so the saved session stays connected.
const fixture = NodeHttp.createServer(async (req, res) => {
  if (req.method !== "POST") {
    res.writeHead(req.url?.startsWith("/.well-known/") ? 404 : 405).end();
    return;
  }
  const chunks: Buffer[] = [];
  for await (const chunk of req) chunks.push(Buffer.from(chunk));
  const rpc = JSON.parse(Buffer.concat(chunks).toString());
  if (rpc.id === undefined) {
    res.writeHead(202).end();
    return;
  }
  const result =
    rpc.method === "initialize"
      ? {
          protocolVersion: "2025-03-26",
          capabilities: { tools: {} },
          serverInfo: { name: "settings-capture", version: "1" },
        }
      : rpc.method === "tools/list"
        ? { tools: [] }
        : { content: [{ type: "text", text: JSON.stringify({ toolsets: [], workspaces: [] }) }] };
  res
    .writeHead(200, { "Content-Type": "application/json" })
    .end(JSON.stringify({ jsonrpc: "2.0", id: rpc.id, result }));
});
await new Promise<void>((resolve) => fixture.listen(0, "127.0.0.1", resolve));
const fixturePort = (fixture.address() as NodeNet.AddressInfo).port;

// Sign the fixture workspace in: the account file, its keyring secret and a finished setup.
const avatar =
  "data:image/svg+xml," +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="#6d5bd0"/><circle cx="32" cy="25" r="11" fill="#f2d4b8"/><path d="M12 60c2-14 11-21 20-21s18 7 20 21z" fill="#f2d4b8"/></svg>',
  );
await NodeFSP.mkdir(stateDir, { recursive: true });
await NodeFSP.writeFile(
  NodePath.join(stateDir, "settings.json"),
  JSON.stringify({
    providerInstances: Object.fromEntries(
      ["devReplay", "codex", "claudeAgent", "cursor", "grok", "opencode", "antigravity"].map(
        (driver) => [driver, { driver, enabled: false }],
      ),
    ),
  }),
);
await NodeFSP.writeFile(
  NodePath.join(stateDir, "amicited-account.json"),
  JSON.stringify({
    workspaces: [
      {
        id: workspaceId,
        name: "Northwind",
        email: "jana@northwind.example",
        userName: "Jana Novak",
        avatarUrl: avatar,
        plan: "Pro",
        access: "full",
        sessionEnded: false,
        attentionCount: 0,
        websites: [],
      },
    ],
    currentWorkspaceId: workspaceId,
  }),
);
await NodeFSP.writeFile(
  NodePath.join(stateDir, `amicited-setup-${workspaceId}.json`),
  JSON.stringify({ finished: true, trackingOffered: true }),
);
const requireServer = NodeModule.createRequire(NodePath.join(root, "apps/server/package.json"));
// The keyring addon belongs to the server package; scripts only borrow it here.
const { AsyncEntry } = requireServer("@napi-rs/keyring") as {
  AsyncEntry: new (
    service: string,
    account: string,
  ) => {
    setPassword(value: string): Promise<void>;
    deleteCredential(): Promise<unknown>;
  };
};
const secret = new AsyncEntry("AmICited Desktop Cloud", `${stateDir}:workspace:${workspaceId}`);
await secret.setPassword(JSON.stringify({ apiKey: "settings-capture" }));

async function availablePort() {
  const socket = NodeNet.createServer();
  await new Promise<void>((done) => socket.listen(0, "127.0.0.1", done));
  const { port } = socket.address() as NodeNet.AddressInfo;
  await new Promise<void>((done) => socket.close(() => done()));
  return port;
}
const serverPort = await availablePort();
const webPort = await availablePort();
const env: NodeJS.ProcessEnv = {
  ...process.env,
  AMICITED_HOME: home,
  AMICITED_PORT: String(serverPort),
  PORT: String(webPort),
  VITE_DEV_SERVER_URL: `http://127.0.0.1:${webPort}`,
  AMICITED_SINGLE_ORIGIN_DEV: "1",
  AMICITED_NO_BROWSER: "1",
  AMICITED_TELEMETRY_ENABLED: "false",
  AMICITED_AUTO_BOOTSTRAP_PROJECT_FROM_CWD: "0",
  AMICITED_DEV_SEED: "0",
  AMICITED_DEV_REPLAY_CAPTURE: "1",
  AMICITED_ACCOUNT_SIGNIN: "0",
  AMICITED_DEV_AMICITED_ENDPOINT: `http://127.0.0.1:${fixturePort}/mcp`,
};
for (const key of ["VITE_HTTP_URL", "VITE_WS_URL", "AMICITED_ENV_MAPPED"]) delete env[key];
for (const key of Object.keys(env)) if (key.startsWith("T3CODE_")) delete env[key];
const spawn = (script: string) =>
  NodeChildProcess.spawn(process.execPath, [script], { cwd: root, env, stdio: "pipe" });
const children = [spawn("apps/server/src/bin.ts"), spawn("scripts/amicited/serve-web.ts")];
let logs = "";
const ready = new Promise<string>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Stack did not start; see stack.log")), 300_000);
  for (const child of children) {
    const consume = (chunk: Buffer) => {
      logs += chunk.toString();
      NodeFS.writeFileSync(NodePath.join(out, "stack.log"), logs);
      const pairing = /pairingUrl:\s*(https?:\/\/[^\s\x1b]+)/.exec(logs)?.[1];
      if (pairing && logs.includes("Local:")) {
        clearTimeout(timer);
        resolve(pairing);
      }
    };
    child.stdout!.on("data", consume);
    child.stderr!.on("data", consume);
    child.once("exit", (code) => reject(new Error(`Stack process exited: ${code}`)));
  }
});

const views = [
  ["/settings/general", "01-general"],
  ["/settings/appearance", "02-appearance"],
  ["/settings/chat", "03-chat"],
  ["/settings/providers", "04-ai-assistant"],
  ["/settings/projects", "05-domains"],
  ["/settings/maintenance", "06-privacy-data"],
  ["/settings/about", "07-about"],
  ["/settings/open-source-licenses", "08-open-source-licenses"],
  ["/settings/keybindings", "10-developer-path-opens-general"],
  ["/settings/account", "09-account"],
] as const;

const browser = await chromium.launch({ headless: true });
try {
  const pairing = await ready;
  const origin = `http://127.0.0.1:${webPort}`;
  const context = await browser.newContext({
    viewport: { width: 1344, height: 1016 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  page.setDefaultTimeout(120_000);
  page.on("pageerror", (error) => console.error("BROWSER ERROR", error));
  await page.goto(pairing.replace(new URL(pairing).origin, origin));
  await page.locator("[data-amicited-shell]").waitFor();
  const settle = async (theme: "light" | "dark") => {
    await page.evaluate(
      (dark) => document.documentElement.classList.toggle("dark", dark),
      theme === "dark",
    );
    await page.addStyleTag({
      content:
        "*, *::before, *::after { transition: none !important; animation: none !important; }",
    });
    await page.waitForLoadState("networkidle");
  };
  const shot = async (name: string, theme: "light" | "dark") => {
    await settle(theme);
    const file = NodePath.join(out, `${name}-${theme}.png`);
    await page.screenshot({ path: file });
    console.log(file);
  };

  await page.goto(`${origin}/issues`);
  await page.getByRole("heading", { name: "Issues", exact: true }).waitFor();
  // Best effort: a local domain makes the Domains section show a real row.
  try {
    await page.getByRole("button", { name: "New domain", exact: true }).first().click();
    await page.getByLabel("Domain source", { exact: true }).selectOption("local");
    await page.getByLabel("Website", { exact: true }).fill("northwind.example");
    await page
      .getByRole("button", { name: /^(Create domain|Add local domain|Use domain)$/ })
      .click({ timeout: 15_000 });
    await page.getByRole("dialog", { name: "New domain" }).waitFor({ state: "detached" });
    // The first domain starts the product tour; dismiss it so it does not cover Settings.
    await page.getByRole("button", { name: "Skip tour", exact: true }).click({ timeout: 30_000 });
  } catch (error) {
    await page.screenshot({ path: NodePath.join(out, "domain-setup-failed.png") });
    console.error("Domain setup skipped", error);
    await page.keyboard.press("Escape");
  }
  await page.goto(`${origin}/issues`);
  await page.getByRole("heading", { name: "Issues", exact: true }).waitFor();
  await shot("00-before-opening-settings", "light");
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await shot("00-opened-from-sidebar", "light");

  for (const [path, name] of views) {
    await page.goto(origin + path);
    await page.getByRole("dialog", { name: "Settings" }).waitFor();
    for (const theme of ["light", "dark"] as const) await shot(name, theme);
  }

  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByRole("heading", { name: "Sign out?", exact: true }).waitFor();
  await shot("11-sign-out-confirm", "light");
  await page.getByRole("button", { name: "Cancel", exact: true }).click();

  await page.goto(`${origin}/settings/general`);
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await page.setViewportSize({ width: 720, height: 900 });
  await shot("12-narrow-icon-rail", "light");
  await page.setViewportSize({ width: 1344, height: 1016 });

  // A full load of a Settings URL has no page to return to, so open it from Issues.
  await page.goto(`${origin}/issues`);
  await page.getByRole("heading", { name: "Issues", exact: true }).waitFor();
  await page.getByRole("link", { name: "Settings", exact: true }).click();
  await page.getByRole("dialog", { name: "Settings" }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog", { name: "Settings" }).waitFor({ state: "detached" });
  await page.getByRole("heading", { name: "Issues", exact: true }).waitFor();
  await shot("13-closed-returns-to-issues", "light");
} finally {
  await browser.close();
  for (const child of children) child.kill("SIGTERM");
  fixture.close();
  await secret.deleteCredential().catch(() => {});
  await NodeFSP.rm(home, { recursive: true, force: true });
}
