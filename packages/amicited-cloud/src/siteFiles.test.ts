import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodePath from "node:path";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import { expect, it } from "vite-plus/test";
import { detectPlatform, detectSitePlatform, inspectSiteFiles } from "./siteFiles.ts";

it("inspects a local fixture with and without Git history", async () => {
  const folder = await NodeFSP.mkdtemp(NodePath.join(NodeOS.tmpdir(), "amicited-site-"));
  try {
    await NodeFSP.writeFile(
      NodePath.join(folder, "package.json"),
      JSON.stringify({ dependencies: { next: "16" } }),
    );
    expect(await inspectSiteFiles(folder)).toEqual({ git: false, framework: "Next.js" });
    await NodeUtil.promisify(NodeChildProcess.execFile)("git", ["init", folder]);
    expect(await inspectSiteFiles(folder)).toEqual({ git: true, framework: "Next.js" });
  } finally {
    await NodeFSP.rm(folder, { recursive: true, force: true });
  }
});

it.each([
  ['<html data-wf-page="1" data-wf-site="2">', "webflow"],
  ['<link href="/wp-content/themes/x/style.css">', "wordpress"],
  ['<meta name="generator" content="WordPress 6.8">', "wordpress"],
  ['<script src="//cdn.shopify.com/s/files/x.js">', "shopify"],
  ["x-wix-request-id: 1\n<html>", "wix"],
  ['<img src="https://static1.squarespace.com/a.png">', "squarespace"],
  ['<script src="/_hcms/forms/v2.js">', "hubspot"],
  ['<meta name="generator" content="Ghost 5.0">', "ghost"],
  ['<script id="__NEXT_DATA__" type="application/json">', "git"],
  ['<meta name="generator" content="Astro v5">', "git"],
  ["<html><body>Hello</body></html>", "unknown"],
] as const)("detects the platform from %s", (page, cms) => {
  expect(detectPlatform(page)).toBe(cms);
});

it("reads the homepage headers and falls back when the site is unreachable", async () => {
  const fetchImpl = (async (url: string) => {
    expect(url).toBe("https://example.com/");
    return new Response("<html></html>", { headers: { "x-shopid": "1" } });
  }) as unknown as typeof fetch;
  expect(await detectSitePlatform("https://www.Example.com/pricing", fetchImpl)).toBe("shopify");
  const offline = (async () => {
    throw new Error("offline");
  }) as unknown as typeof fetch;
  expect(await detectSitePlatform("example.com", offline)).toBe("unknown");
});
