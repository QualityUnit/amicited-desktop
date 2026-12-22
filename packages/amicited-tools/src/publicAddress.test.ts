import { expect, it, vi } from "vite-plus/test";
import { checkedAddresses, isPublicIpAddress, pinnedLookup } from "./publicAddress.ts";

const lookup = vi.hoisted(() => vi.fn());
vi.mock("node:dns/promises", () => ({ lookup }));

it("rejects a mixed DNS answer before contacting any address", async () => {
  for (const address of [
    "192.168.1.1",
    "168.63.129.16",
    "169.254.169.254",
    "100.100.100.200",
    "10.0.0.1",
    "172.16.0.5",
    "127.0.0.1",
  ]) {
    lookup.mockResolvedValueOnce([
      { address: "8.8.8.8", family: 4 },
      { address, family: 4 },
    ]);
    await expect(checkedAddresses("scan.example.com")).rejects.toThrow("Only public");
    expect(isPublicIpAddress(`::ffff:${address}`)).toBe(false);
  }
  for (const address of [
    "::1",
    "fe80::1",
    "fec0::1",
    "fd00::1",
    "64:ff9b::a00:1",
    "2002:7f00:1::1",
    "2001:db8::1",
  ]) {
    lookup.mockResolvedValueOnce([
      { address: "2606:4700:4700::1111", family: 6 },
      { address, family: 6 },
    ]);
    await expect(checkedAddresses("scan.example.com")).rejects.toThrow("Only public");
  }
});

it("uses the checked DNS answer for the socket even if DNS later changes", async () => {
  lookup.mockClear();
  lookup.mockResolvedValueOnce([{ address: "8.8.8.8", family: 4 }]);
  const pinned = pinnedLookup(await checkedAddresses("scan.example.com"));
  lookup.mockResolvedValue([{ address: "127.0.0.1", family: 4 }]);
  const callback = vi.fn();
  pinned("scan.example.com", { all: false }, callback);
  expect(callback).toHaveBeenCalledWith(null, "8.8.8.8", 4);
  expect(lookup).toHaveBeenCalledTimes(1);
});
