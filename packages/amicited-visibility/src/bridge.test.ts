import { describe, expect, it } from "vite-plus/test";
import { isBridgeUrl } from "./bridge.ts";

describe("isBridgeUrl", () => {
  it.each([
    ["about:blank", true],
    ["https://chatgpt.com/?q=hi", true],
    ["https://www.google.com/search?q=hi", true],
    ["https://www.linkedin.com/feed/", true],
    ["http://chatgpt.com/", false],
    ["https://chatgpt.com:8443/", false],
    ["https://chatgpt.com.evil.example/", false],
    ["https://accounts.google.com/", false],
    ["http://127.0.0.1:3773/", false],
    ["https://bank.example/", false],
    ["javascript:alert(1)", false],
    ["not a url", false],
  ])("%s → %s", (url, allowed) => {
    expect(isBridgeUrl(url)).toBe(allowed);
  });
});
