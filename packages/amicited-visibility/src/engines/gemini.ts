import { EngineStop, VisibilityEngine, type EngineContext } from "../engine.ts";
import type { EnginePage } from "../page.ts";
import type { RawAnswer } from "../result.ts";
import { openGeminiSources, prepareGemini, readGeminiAnswer } from "./gemini.scripts.ts";

const geminiError =
  /something went wrong|encounter(?:ed|ing)? an error|an error (?:has )?occurred|reached your (?:daily )?limit|try (?:your request )?again later/i;

/**
 * Gemini answers signed-out visitors too, so a sign-in is optional. Every check opens a new
 * chat. Signed-out chats are not kept; signed in, a check uses a temporary chat when Gemini
 * offers one and otherwise appears in the user's Recent chats, which are never deleted.
 */
export class GeminiEngine extends VisibilityEngine {
  readonly id = "gemini";
  readonly label = "Gemini";
  readonly site = "google";
  override readonly requiresLogin = false;
  readonly selectors = {
    input:
      'rich-textarea .ql-editor[contenteditable="true"], [data-test-id="prompt-input"][contenteditable="true"]',
    submit:
      '[data-test-id="send-button-container"] .send-button button, button[data-test-id="send-button"]',
    // The usage-limit banner counts as an answer so the wait ends; `extract` reports it.
    answer:
      'model-response message-content .markdown, [data-test-id="model-response"][data-turn-status="settled"] [data-model-response-turn-id], [data-test-id="inline-upgrade-banner-title"]',
    busy: 'model-response .markdown[aria-busy="true"]',
  };
  /** Selectors for the temporary chat switch, and the marker that proves it is on. */
  private readonly temporaryChat = {
    button: '[data-test-id="temp-chat-button"], button[aria-label="Temporary chat"]',
    active: '.temporary-chat-header, [data-test-id="temporary-chat-zero-state"]',
  };

  override entryUrl() {
    return "https://gemini.google.com/app";
  }

  protected async ask(page: EnginePage, prompt: string, ctx: EngineContext) {
    const state = await this.prepare(page, ctx);
    if (state.signedIn && (await this.waitFor(page, this.temporaryChat.button, 2_000, ctx))) {
      await page.click(this.temporaryChat.button);
      await this.waitFor(page, this.temporaryChat.active, 3_000, ctx);
    }
    await this.typeAndSubmit(page, prompt, ctx);
  }

  /**
   * Waits for the prompt box, gets past the consent dialog and stops on Google's sign-in pages.
   * Gemini opens the dialog over the prompt box a few seconds after loading, so until this
   * browser has answered it the page counts as ready only once the dialog had time to show.
   */
  private async prepare(page: EnginePage, ctx: EngineContext) {
    const start = ctx.now().getTime();
    for (;;) {
      const waited = ctx.now().getTime() - start;
      // A page mid-navigation fails to run scripts, and so do accounts.google.com and
      // consent.google.com, which the connector has no access to.
      const state = await page
        .run(prepareGemini, { input: this.selectors.input })
        .catch(() => null);
      // Signed in, Gemini still bounces some accounts from /app to this page; only the user can
      // get past it, so the check waits for them either way.
      if (state?.step === "landing")
        throw new EngineStop(
          "logged_out",
          state.signedIn
            ? "Gemini shows its welcome page instead of a chat for this Google account. Start a chat in the page below, or sign in with another account."
            : "Gemini asks you to sign in.",
        );
      if (state?.step === "signin" || (!state && waited >= 10_000))
        throw new EngineStop(
          "logged_out",
          "Google is showing a sign-in or consent page. Open gemini.google.com in your browser and finish it.",
        );
      if (state?.step === "ready" && (state.signedIn || state.consentAnswered || waited >= 10_000))
        return state;
      // `typeAndSubmit` reports a prompt box that never showed.
      if (waited >= 20_000 && state) return state;
      await this.pause(ctx, 1_500, 2_500);
    }
  }

  protected override async extract(page: EnginePage): Promise<RawAnswer> {
    const chipSources = await page.run(openGeminiSources, { openMs: 1_500 });
    const answer = await page.run(readGeminiAnswer, { chipSources });
    if (!answer.text && answer.notice)
      throw new EngineStop("failed", `Gemini did not answer: ${answer.notice}`);
    if (!answer.text) throw new Error("Gemini's answer was empty.");
    // Gemini reports its own failures as a short answer with no sources.
    if (answer.links.length === 0 && answer.text.length < 300 && geminiError.test(answer.text))
      throw new Error(`Gemini did not answer: ${answer.text}`);
    return { text: answer.text, links: answer.links };
  }
}
