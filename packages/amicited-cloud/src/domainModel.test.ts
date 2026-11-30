import { expect, it } from "vite-plus/test";
import { brandBookResult, detectFramework, domainInstruction } from "./domainModel.ts";
import { readAccountBrandBook } from "./account.ts";

it.each([
  [["next.config.ts"], undefined, "Next.js"],
  [["astro.config.mjs"], undefined, "Astro"],
  [["hugo.toml"], undefined, "Hugo"],
  [["config.yaml"], undefined, null],
  [["config.yaml", "content"], undefined, "Hugo"],
  [["config.toml", "archetypes"], undefined, "Hugo"],
  [["_config.yml"], undefined, "Jekyll"],
  [["docusaurus.config.js"], undefined, "Docusaurus"],
  [[".eleventy.js"], undefined, "Eleventy"],
  [["gatsby-config.ts"], undefined, "Gatsby"],
  [[], '{"dependencies":{"next":"16"}}', "Next.js"],
  [[], '{"devDependencies":{"astro":"5"}}', "Astro"],
  [["astro.config.ts"], "invalid json", "Astro"],
  [[], "invalid json", null],
  [["README.md"], undefined, null],
])("detects site framework from %j", (files, json, expected) => {
  expect(detectFramework(files, json)).toBe(expected);
});
it("describes connected site access without requiring approval", () => {
  expect(domainInstruction({ cms: "wordpress" })).toContain("WordPress");
  expect(domainInstruction({ cms: "wordpress" })).toContain("do not claim you can edit");
  expect(domainInstruction({ cms: "git", siteFiles: "/site", framework: "Next.js" })).toContain(
    "Next.js",
  );
  expect(domainInstruction({ cms: "git", siteFiles: "/site" })).toContain("Agents can edit files");
});

it("does not invent an admin or CMS for an unknown site", () => {
  expect(domainInstruction({ cms: "unknown" })).not.toContain("uses Not sure");
  expect(domainInstruction({ cms: "unknown" })).not.toContain("its admin");
});

it("gives agents the cloud Brand Book, else the brand profile saved here, else says there is none", async () => {
  const domain = {
    workspaceId: "w1",
    domainId: "d1",
    brandProfile: { voice: "Plain", avoid: " " },
  };
  const editUrl = "https://app.flowhunt.io/amicited/brand-book?ws=w1&domainId=d1";
  expect(brandBookResult(domain, "# Voice")).toEqual({
    kind: "amicited-brand-book",
    source: "amicited",
    brandBook: "# Voice",
    editUrl,
  });
  expect(brandBookResult(domain, null)).toMatchObject({
    source: "this computer",
    brandProfile: { voice: "Plain" },
    editUrl,
  });
  expect(brandBookResult({}, null)).toMatchObject({ source: "none" });
  expect(brandBookResult({}, null)).not.toHaveProperty("editUrl");
  const markdown = await readAccountBrandBook(
    "token",
    "https://flowhunt.test",
    "w1",
    "d1",
    async (url, init) => {
      expect(String(url)).toBe(
        "https://flowhunt.test/v2/amicited/brand-book/skill?workspace_id=w1&domain_id=d1",
      );
      expect(init?.headers).toEqual({ Authorization: "Bearer token" });
      return Response.json({ domain_id: "d1", markdown: "# Voice", char_count: 7 });
    },
  );
  expect(markdown).toBe("# Voice");
});
