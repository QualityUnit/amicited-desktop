import { describe, expect, it } from "vite-plus/test";

import { getPairingTokenFromUrl, stripPairingTokenFromUrl } from "./remote.ts";

describe("pairing token urls", () => {
  it("reads the token from the fragment, or from a query on older links", () => {
    expect(getPairingTokenFromUrl(new URL("http://localhost:3773/pair#token=abc"))).toBe("abc");
    expect(getPairingTokenFromUrl(new URL("http://localhost:3773/pair?token=abc"))).toBe("abc");
    expect(getPairingTokenFromUrl(new URL("http://localhost:3773/pair#token="))).toBeNull();
  });

  it("strips the token from both places and keeps the rest", () => {
    expect(
      stripPairingTokenFromUrl(
        new URL("http://localhost:3773/pair?token=abc&next=1#token=abc&x=2"),
      ).toString(),
    ).toBe("http://localhost:3773/pair?next=1#x=2");
  });
});
