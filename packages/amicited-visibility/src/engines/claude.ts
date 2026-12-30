import { VisibilityEngine, type EngineContext } from "../engine.ts";
import type { EnginePage } from "../page.ts";

export class ClaudeEngine extends VisibilityEngine {
  readonly id = "claude";
  readonly label = "Claude";
  readonly site = "claude";
  readonly selectors = {
    input: '[contenteditable="true"]',
    // The accessible heading repeats the first sentence. Keep all Markdown blocks in the body.
    answer:
      '[data-testid="assistant-message"] > div:has(.standard-markdown), [data-is-streaming]:not([data-testid="assistant-message"]), .font-claude-response',
    busy: '[data-is-streaming="true"]',
  };
  protected ask(page: EnginePage, prompt: string, ctx: EngineContext) {
    return this.typeAndSubmit(page, prompt, ctx);
  }
}
