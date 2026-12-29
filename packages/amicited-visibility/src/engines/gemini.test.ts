/// <reference lib="dom" />
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";
import type { EngineContext } from "../engine.ts";
import type { EnginePage } from "../page.ts";
import { GeminiEngine } from "./gemini.ts";
import { openGeminiSources, type GeminiLink } from "./gemini.scripts.ts";

// Fixtures are real signed-out Gemini answers (the `model-response` element) as XHTML, with
// tracking attributes stripped. XHTML keeps Angular's <div>-inside-<p> nesting, which an HTML
// parser would rearrange. `<name>.sources.json` holds what each citation chip's popover listed.
const fixtureFile = (file: string) =>
  NodePath.join(import.meta.dirname, "fixtures", "gemini", file);
const fixture = (name: string) => ({
  xhtml: NodeFS.readFileSync(fixtureFile(`${name}.xhtml`), "utf8"),
  sources: NodeFS.existsSync(fixtureFile(`${name}.sources.json`))
    ? (JSON.parse(
        NodeFS.readFileSync(fixtureFile(`${name}.sources.json`), "utf8"),
      ) as GeminiLink[][])
    : [],
});

const context = (): EngineContext => {
  let now = Date.parse("2026-11-19T09:00:00Z");
  return {
    signal: new AbortController().signal,
    now: () => new Date(now),
    sleep: async (ms) => {
      now += ms;
    },
    random: () => 0.5,
  };
};

/**
 * Stands in for gemini.google.com: a consent dialog that blocks sending (opened after the first
 * read with `consent: "late"`), or, with `landing`, consent answered and the welcome page drawn
 * after the first read. Chips open their source cards on Enter, except those in `stuck`.
 */
function geminiPage(
  name: string,
  options: {
    readonly stuck?: readonly number[];
    readonly consent?: "late";
    readonly signedIn?: boolean;
    readonly landing?: "signed_out" | "signed_in";
  } = {},
) {
  const { xhtml, sources } = fixture(name);
  document.cookie = "SOCS=; expires=Thu, 01 Jan 1970 00:00:00 GMT";
  // The welcome page's markup, from Gemini's own component template.
  const landing = `<landing-page-variant-a><div class="landing-page-wrapper"><div class="welcome-content">
        <h1 data-test-id="bard-title">Gemini</h1>
        <h2 data-test-id="bard-subtitle">Supercharge your creativity and productivity</h2>
        <p data-test-id="bard-content">Chat to start writing, planning, learning and more with Google AI</p>
        <button data-test-id="action-button">Chat with Gemini</button>
      </div></div></landing-page-variant-a>${
        options.landing === "signed_in"
          ? '<a href="https://accounts.google.com/SignOutOptions?hl=en" hidden>Google Account</a>'
          : ""
      }`;
  document.body.innerHTML = options.landing
    ? ""
    : `
    <rich-textarea><div class="ql-editor" contenteditable="true"></div></rich-textarea>
    <div data-test-id="send-button-container"><div class="send-button"><button>Send</button></div></div>
    <main></main>`;
  if (options.signedIn) {
    document.querySelector("rich-textarea")!.outerHTML =
      '<a href="https://accounts.google.com/SignOutOptions" hidden></a><form><div role="textbox" data-test-id="prompt-input" contenteditable="true"></div><button type="button" data-test-id="send-button">Send</button></form>';
    document.querySelector('[data-test-id="send-button-container"]')!.remove();
  }
  const main = document.querySelector("main");
  const reject = document.createElement("button");
  reject.dataset.testId = "reject-button";
  reject.addEventListener("click", () => {
    reject.remove();
    document.cookie = "SOCS=CAESHAgB";
  });
  if (options.landing) document.cookie = "SOCS=CAESHAgB";
  else if (!options.consent) document.body.prepend(reject);
  let lateShown = false;
  document
    .querySelector('[data-test-id="send-button-container"] button, [data-test-id="send-button"]')
    ?.addEventListener("click", () => {
      if (reject.isConnected) return;
      if (options.signedIn && main) {
        main.innerHTML = `<section data-test-id="model-response" data-turn-status="settled">
          <div data-testid="chat-thought-card">Thinking</div>
          <div data-model-response-turn-id="one">
            <p>Use <a href="https://python.org/">Python</a>.</p>
            <div data-testid="elicitation"><p>Suggested next steps</p></div>
          </div>
          <div data-test-id="chat-response-action-bar">Copy</div>
        </section>`;
        return;
      }
      const answer = new DOMParser().parseFromString(xhtml, "application/xhtml+xml");
      main?.replaceChildren(document.importNode(answer.documentElement, true));
    });
  main?.addEventListener("keydown", (event: KeyboardEvent) => {
    const chip = (event.target as Element).closest("source-inline-chip");
    if (!chip) return;
    const index = [...document.querySelectorAll("source-inline-chip")].indexOf(chip);
    if (event.key === "Escape") chip.querySelector("[popover]")?.remove();
    if (event.key !== "Enter" || options.stuck?.includes(index)) return;
    const cards = (sources[index] ?? [])
      .map(
        (s) =>
          `<inline-source-card><a href="${s.url}"><div class="title">${s.title}</div></a></inline-source-card>`,
      )
      .join("");
    chip.insertAdjacentHTML("beforeend", `<div popover="manual">${cards}</div>`);
  });
  const page: EnginePage = {
    driver: "fake",
    browser: "jsdom",
    goto: async () => {},
    run: async (script, arg) => {
      const value = await script.fn(arg);
      if (script.name === "prepareGemini" && !lateShown) {
        lateShown = true;
        if (options.landing) document.body.innerHTML = landing;
        else if (options.consent === "late") document.body.prepend(reject);
      }
      return value;
    },
    type: async (selector, text) => {
      document.querySelector(selector)!.textContent = text;
    },
    press: async () => {},
    click: async (selector) => {
      (document.querySelector(selector) as HTMLElement).click();
    },
    close: async () => {},
    isClosed: () => false,
  };
  return { page, sources, consentAnswered: () => document.cookie.includes("SOCS=") };
}

const ask = async (
  name: string,
  prompt: string,
  brand: string,
  domain: string,
  options: Parameters<typeof geminiPage>[1] = {},
) => {
  // jsdom lays nothing out; give every element a box so visibility checks pass.
  using _layout = vi
    .spyOn(Element.prototype, "getBoundingClientRect")
    .mockReturnValue({ width: 10, height: 10 } as DOMRect);
  const site = geminiPage(name, options);
  const result = await new GeminiEngine().run(
    site.page,
    { prompt, brand, domain, country: "SK" },
    context(),
  );
  return { ...site, result };
};

describe("Gemini", () => {
  it("reads a table answer and the sources behind its citation chips, in order", async () => {
    const { result, sources, consentAnswered } = await ask(
      "table",
      "What are the best project management tools for small teams? Include a comparison table.",
      "Asana",
      "asana.com",
    );
    expect(consentAnswered()).toBe(true);
    expect(result).toMatchObject({ status: "answered", reason: null });
    expect(result.text).toMatch(/^Choosing the right project management tool/);
    expect(result.text).toContain("\n2. Asana — Best for Task Management & Team Collaboration\n");
    expect(result.text).toContain(
      "| Tool | Best For | Standout Views | Free Tier? | Starting Paid Price (Approx.) |\n| --- | --- | --- | --- | --- |\n| Trello |",
    );
    expect(result.text).not.toMatch(/Gemini said|Flowii|Plaky/);
    expect(result.sources.map((s) => s.url)).toEqual(
      sources.flat().map((s) => s.url.replace(/#:~:.*/, "")),
    );
    expect(result.sources[0]).toMatchObject({ position: 1, domain: "flowii.com" });
    expect(result.brand).toMatchObject({ mentioned: true, listPosition: 2 });
    expect(result.competitors).toEqual(["Trello", "ClickUp", "monday.com", "Basecamp"]);
  });

  it("keeps list structure, drops repeated chips' duplicate sources, and finds the brand", async () => {
    const { result } = await ask(
      "multi-chip",
      "What are the best email marketing platforms for ecommerce brands?",
      "Klaviyo",
      "klaviyo.com",
    );
    expect(result.text).toContain("\n- Key Strengths: Unmatched data segmentation");
    expect(result.sources.map((s) => [s.position, s.domain])).toEqual([
      [1, "sender.net"],
      [2, "ventureharbour.com"],
    ]);
    expect(result.brand).toMatchObject({ mentioned: true, listPosition: 1 });
    expect(result.competitors).not.toContain("Key Strengths");
  });

  it("renders step-by-step answers as a numbered list with fenced code", async () => {
    const { result } = await ask(
      "steps",
      "How do I create and activate a Python virtual environment on Linux?",
      "Python",
      "python.org",
    );
    expect(result.text).toContain(
      "\n1. Install the venv package (Required for Ubuntu, Debian, and Linux Mint users)\n",
    );
    expect(result.text).toContain("```\nsudo apt update && sudo apt install python3-venv\n```");
    expect(result.text).toContain("\n4. Activate the virtual environment\n");
    expect(result.text).not.toMatch(/1\.Install|Bash|Download code/);
  });

  it("asks in the signed-in prompt editor", async () => {
    const { result } = await ask(
      "steps",
      "How do I create a virtual environment?",
      "Python",
      "python.org",
      { signedIn: true },
    );
    expect(result).toMatchObject({
      status: "answered",
      text: "Use Python.",
      sources: [{ url: "https://python.org/" }],
    });
    expect(document.querySelector('[data-test-id="prompt-input"]')?.textContent).toBe(
      result.prompt,
    );
  });

  it("waits for the consent dialog Gemini opens after loading before it types", async () => {
    const { result, consentAnswered } = await ask(
      "multi-chip",
      "What are the best email marketing platforms for ecommerce brands?",
      "Klaviyo",
      "klaviyo.com",
      { consent: "late" },
    );
    expect(consentAnswered()).toBe(true);
    expect(result).toMatchObject({ status: "answered", brand: { mentioned: true } });
  });

  it.each([
    ["signed_out", "Gemini asks you to sign in."],
    [
      "signed_in",
      "Gemini shows its welcome page instead of a chat for this Google account. Start a chat in the page below, or sign in with another account.",
    ],
  ] as const)(
    "stops on the %s welcome page for the user, and probes it as signed out",
    async (landing, reason) => {
      const { page, result } = await ask("table", "Which CRM is best?", "HubSpot", "hubspot.com", {
        landing,
      });
      expect(result).toMatchObject({ status: "logged_out", session: "logged_out", reason });
      using _layout = vi
        .spyOn(Element.prototype, "getBoundingClientRect")
        .mockReturnValue({ width: 10, height: 10 } as DOMRect);
      expect(await new GeminiEngine().probe(page)).toBe("logged_out");
    },
  );

  it("reports Gemini's own error reply as a failure, not an answer", async () => {
    const { result } = await ask("error", "Which CRM is best?", "HubSpot", "hubspot.com");
    expect(result).toMatchObject({
      status: "failed",
      reason:
        "Gemini did not answer: I encountered an error doing what you asked. Could you try again?",
      text: "",
    });
  });

  it("gives up on a chip whose sources never open and reads the rest", async () => {
    const { page, sources } = geminiPage("table", { stuck: [0] });
    document.querySelector<HTMLElement>('[data-test-id="reject-button"]')!.click();
    document.querySelector<HTMLElement>('[data-test-id="send-button-container"] button')!.click();
    expect(await page.run(openGeminiSources, { openMs: 0 })).toEqual([[], sources[1]]);
  });
});
