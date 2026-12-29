/// <reference lib="dom" />
import { expect, it } from "vite-plus/test";
import { readAnswer } from "../page.ts";
import { ClaudeEngine } from "./claude.ts";

it("reads Claude's whole reply without the repeated accessibility heading or action bar", async () => {
  document.body.innerHTML = `<div data-testid="assistant-message" data-is-streaming="false">
    <h3 class="sr-only">Claude responded: Compare tools.</h3>
    <div><div class="standard-markdown">Compare tools.</div>
      <div class="standard-markdown">See <a href="https://example.org/">the list</a>.</div></div>
    <div><div data-testid="message-actions">Copy</div></div>
  </div>`;
  const answer = await readAnswer.fn({
    selector: new ClaudeEngine().selectors.answer,
    which: "last",
  });
  expect(answer.text.replace(/\s+/g, " ").trim()).toBe("Compare tools. See the list.");
  expect(answer.links).toEqual([{ url: "https://example.org/", title: "the list" }]);
});
