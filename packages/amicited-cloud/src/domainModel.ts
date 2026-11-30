import { cloudPageUrl } from "./model.ts";
export function normalizeDomain(website: string, brand = "") {
  const url = new URL(website.includes("://") ? website.trim() : `https://${website.trim()}`);
  if (
    !["http:", "https:"].includes(url.protocol) ||
    !url.hostname.includes(".") ||
    url.username ||
    url.password
  )
    throw new Error("Enter a website like example.com.");
  const hostname = url.hostname
    .toLowerCase()
    .replace(/^www\./, "")
    .replace(/\.$/, "");
  if (
    hostname.length > 253 ||
    hostname.split(".").some((label) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))
  )
    throw new Error("Enter a website like example.com.");
  return { hostname, brand: brand.trim() };
}

export function threadsForDomain<T extends { projectId: string; environmentId: string }>(
  threads: readonly T[],
  domains: readonly { projectId: string }[],
  environmentId: string | null,
  projectId?: string,
) {
  return threads.filter((thread) =>
    projectId
      ? thread.environmentId === environmentId && thread.projectId === projectId
      : thread.environmentId !== environmentId ||
        !domains.some((domain) => domain.projectId === thread.projectId),
  );
}

export function domainToolInput(
  name: string,
  input: unknown,
  domain?: { hostname: string; brand: string },
) {
  if (!domain || !input || typeof input !== "object" || Array.isArray(input)) return input;
  const row = input as Record<string, unknown>;
  const website = `https://${domain.hostname}`;
  if (name === "seo.ssl.check") return { domain: domain.hostname, ...row };
  if (name.startsWith("seo.")) return { url: website, ...row };
  if (name === "ai.visibility.check") return { website, brand: domain.brand, ...row };
  return input;
}

export const cmsOptions = [
  ["wordpress", "WordPress"],
  ["webflow", "Webflow"],
  ["shopify", "Shopify"],
  ["wix", "Wix"],
  ["squarespace", "Squarespace"],
  ["hubspot", "HubSpot CMS"],
  ["ghost", "Ghost"],
  ["headless", "Headless CMS (Contentful, Sanity, Strapi…)"],
  ["git", "Git-based site (Next.js, Astro, Hugo, Jekyll, Gatsby, Eleventy, Docusaurus…)"],
  ["unknown", "Not sure"],
] as const;
export type Cms = (typeof cmsOptions)[number][0];
export function cmsLabel(cms: Cms = "unknown") {
  return cms === "git"
    ? "Git-based site"
    : cms === "headless"
      ? "Headless CMS"
      : (cmsOptions.find(([value]) => value === cms)?.[1] ?? "Not sure");
}
export function detectFramework(files: readonly string[], packageJson?: string): string | null {
  let dependencies: Record<string, unknown> = {};
  try {
    const json = JSON.parse(packageJson ?? "{}");
    dependencies = { ...json.devDependencies, ...json.dependencies };
  } catch {
    /* Configuration files can still identify the framework. */
  }
  const frameworks = [
    ["Next.js", "next", /^next\.config\./],
    ["Astro", "astro", /^astro\.config\./],
    ["Docusaurus", "@docusaurus/core", /^docusaurus\.config\./],
    ["Gatsby", "gatsby", /^gatsby-config\./],
    ["Eleventy", "@11ty/eleventy", /^(?:\.eleventy\.(?:js|cjs)|eleventy\.config\.)/],
    ["Hugo", "", /^hugo\.(?:toml|yaml|yml|json)$/],
    ["Jekyll", "", /^_config\.ya?ml$/],
  ] as const;
  return (
    frameworks.find(
      ([name, dependency, pattern]) =>
        (dependency && dependency in dependencies) ||
        files.some((file) => pattern.test(file)) ||
        (name === "Hugo" &&
          files.some((file) => /^config\.(toml|ya?ml)$/.test(file)) &&
          files.some((file) => /^(content|archetypes)\/?$/.test(file))),
    )?.[0] ?? null
  );
}
export function domainInstruction(domain?: {
  cms?: Cms;
  siteFiles?: string | null;
  framework?: string | null;
}) {
  if (!domain) return "";
  const preview = domain.siteFiles
    ? " When asked to run or show the site locally, read the project's README, CLAUDE.md, AGENTS.md and scripts to choose a development command yourself. Prefer the fastest supported preview (for large static sites, an in-memory server or one language). Prefer package scripts such as npm run dev so local executables resolve; command not found does not mean dependencies are missing. Use site_preview_start for a foreground server that stays running after your turn, then site_preview_status and an HTTP check to establish readiness. Report progress honestly if it takes minutes. Call preview_open with the local URL and open:true to show the integrated browser beside the chat. Tell the user where it is and that Site process offers logs and Stop site. For a preview-only request, never change or create project files, repair templates, touch submodules, commit, deploy, run linkbuilding, or install dependencies that already exist. If startup fails, report the actual error and stop; ask before changing site files."
    : "";
  if (!domain.cms || domain.cms === "unknown")
    return (
      preview +
      `The CMS is unknown; ask if it matters. ${domain.siteFiles ? "Site files are connected at the workspace root. Agents can edit files in this folder. Nothing is published or pushed for you. Review changes in the chat. Never commit or push unless explicitly asked." : "Site files are not connected; do not claim you can edit the site."}`
    );
  if (domain.siteFiles)
    return (
      preview +
      `This site uses ${domain.cms === "git" ? (domain.framework ?? "a Git-based site") : cmsLabel(domain.cms)}${domain.cms !== "git" && domain.framework ? ` (site files: ${domain.framework})` : ""}. Site files are connected at the workspace root. Agents can edit files in this folder. Nothing is published or pushed for you. Review changes in the chat. Never commit or push unless explicitly asked.`
    );
  return `This site uses ${cmsLabel(domain.cms)}. Site files are not connected. Give steps for its admin; do not claim you can edit the site.`;
}

// Common second-level public suffixes (e.g. the "co" in "acme.co.uk") so we
// pick the registrable label rather than the suffix. Not exhaustive — this is
// only a suggestion the user can edit, so a lightweight heuristic beats pulling
// in a Public Suffix List dependency.
const SECOND_LEVEL_SUFFIXES = new Set([
  "co",
  "com",
  "org",
  "net",
  "gov",
  "edu",
  "ac",
  "go",
  "gob",
  "or",
  "ne",
]);

export function guessBrandName(url: string): string {
  if (!url) return "";

  try {
    let candidate = url.trim();
    if (!/^https?:\/\//i.test(candidate)) {
      candidate = `https://${candidate}`;
    }

    const hostname = new URL(candidate).hostname.toLowerCase().replace(/^www\./, "");
    const parts = hostname.split(".").filter(Boolean);
    if (parts.length === 0) return "";
    if (parts.length === 1) return capitalize(parts[0] ?? "");

    let index = parts.length - 2;
    if (parts.length >= 3 && SECOND_LEVEL_SUFFIXES.has(parts[parts.length - 2] ?? "")) {
      index = parts.length - 3;
    }

    return capitalize(parts[index] ?? parts[0] ?? "");
  } catch {
    return "";
  }
}

function capitalize(value: string): string {
  if (!value) return "";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

export function domainByProject<
  T extends { projectId: string; chatProjects?: readonly { projectId: string }[] },
>(domains: readonly T[], projectId: string | undefined) {
  return domains.find(
    (domain) =>
      domain.projectId === projectId ||
      domain.chatProjects?.some((project) => project.projectId === projectId),
  );
}

/** What agents follow when writing for a website: AmICited's Brand Book, else the local brand profile. */
export function brandBookResult(
  domain:
    | {
        workspaceId?: string | undefined;
        domainId?: string | undefined;
        brandProfile?:
          | Partial<Record<"voice" | "audience" | "facts" | "avoid", string>>
          | undefined;
      }
    | undefined,
  markdown: string | null,
) {
  const kind = "amicited-brand-book";
  if (!domain)
    return { kind, source: "none", message: "Ask in a website's chat to read its brand book." };
  const editUrl = domain.domainId ? cloudPageUrl("brand-book", domain) : undefined;
  const link = editUrl ? { editUrl } : {};
  if (markdown) return { kind, source: "amicited", brandBook: markdown, ...link };
  const profile = Object.fromEntries(
    Object.entries(domain.brandProfile ?? {}).filter(([, value]) => value?.trim()),
  );
  if (Object.keys(profile).length)
    return {
      kind,
      source: "this computer",
      brandProfile: profile,
      message: "AmICited has no Brand Book for this website yet; follow this brand profile.",
      ...link,
    };
  return {
    kind,
    source: "none",
    message:
      "No brand book yet. Infer the voice from the website, say so in your reply, and suggest filling in the Brand Book.",
    ...link,
  };
}
