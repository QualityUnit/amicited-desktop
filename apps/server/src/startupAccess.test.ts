import { expect, it } from "@effect/vitest";

import { resolveHeadlessConnectionString } from "./startupAccess.ts";

it("addresses a headless server on this machine", () => {
  expect(resolveHeadlessConnectionString(undefined, 3773)).toBe("http://localhost:3773");
  expect(resolveHeadlessConnectionString("0.0.0.0", 3773)).toBe("http://localhost:3773");
  expect(resolveHeadlessConnectionString("[::1]", 3773)).toBe("http://[::1]:3773");
  expect(resolveHeadlessConnectionString("127.0.0.1", 3773)).toBe("http://127.0.0.1:3773");
});
