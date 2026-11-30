import * as NodeFSP from "node:fs/promises";
import * as NodeChildProcess from "node:child_process";
import * as NodeUtil from "node:util";
import { detectFramework, normalizeDomain, type Cms } from "./domainModel.ts";

export async function inspectSiteFiles(path: string) {
  const files = await NodeFSP.readdir(path);
  const packageJson = files.includes("package.json")
    ? await NodeFSP.readFile(`${path}/package.json`, "utf8")
    : undefined;
  const git = await NodeUtil.promisify(NodeChildProcess.execFile)("git", [
    "-C",
    path,
    "rev-parse",
    "--is-inside-work-tree",
  ]).then(
    ({ stdout }) => stdout.trim() === "true",
    () => false,
  );
  return { git, framework: detectFramework(files, packageJson) };
}

const platformSignatures: ReadonlyArray<readonly [Cms, RegExp]> = [
  ["webflow", /data-wf-(?:site|page)=|website-files\.com|generator"?\s+content="Webflow/i],
  ["shopify", /cdn\.shopify\.com|Shopify\.theme|x-shopid:/i],
  ["wix", /static\.wixstatic\.com|x-wix-request-id:|generator"?\s+content="Wix/i],
  [
    "squarespace",
    /static1\.squarespace\.com|SQUARESPACE_CONTEXT|generator"?\s+content="Squarespace/i,
  ],
  ["hubspot", /\/_hcms\/|generator"?\s+content="HubSpot/i],
  ["ghost", /generator"?\s+content="Ghost|ghost-portal/i],
  ["wordpress", /\/wp-content\/|\/wp-includes\/|generator"?\s+content="WordPress|wp-json/i],
  [
    "git",
    /__NEXT_DATA__|\/_next\/static\/|astro-island|___gatsby|__NUXT__|generator"?\s+content="(?:Astro|Hugo|Jekyll|Eleventy|Docusaurus|Gatsby)|x-vercel-id:|x-nf-request-id:|server: GitHub\.com/i,
  ],
];

/** Guesses the platform from a homepage's headers and HTML. */
export function detectPlatform(page: string): Cms {
  return platformSignatures.find(([, pattern]) => pattern.test(page))?.[0] ?? "unknown";
}

/** Reads the homepage so the user can confirm the platform instead of choosing it. */
export async function detectSitePlatform(website: string, fetchImpl: typeof fetch = fetch) {
  try {
    const { hostname } = normalizeDomain(website);
    const response = await fetchImpl(`https://${hostname}/`, {
      redirect: "follow",
      signal: AbortSignal.timeout(6000),
      headers: { accept: "text/html", "user-agent": "Mozilla/5.0 (compatible; AmICited Desktop)" },
    });
    const headers = [...response.headers].map(([key, value]) => `${key}: ${value}`).join("\n");
    const html = (await response.text()).slice(0, 1_000_000);
    return detectPlatform(`${headers}\n${html}`);
  } catch {
    return "unknown";
  }
}
