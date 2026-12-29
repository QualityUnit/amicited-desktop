import { describe, expect, it } from "vite-plus/test";
import * as DateTime from "effect/DateTime";

import {
  classifyLinuxNetwork,
  classifyMacNetwork,
  classifyWindowsNetwork,
  linuxRouteDevice,
  readWorkerHost,
} from "./WorkerHost.ts";

describe("worker host network profile", () => {
  it("uses the hardware port of the default Mac route after switching connections", () => {
    const ports = `Hardware Port: Ethernet Adapter
Device: en4
Ethernet Address: hidden

Hardware Port: Wi-Fi
Device: en0
Ethernet Address: hidden

Hardware Port: iPhone USB
Device: en5
Ethernet Address: hidden
`;
    for (const [device, profile, metered] of [
      ["en4", "ethernet", false],
      ["en0", "wifi", false],
      ["en5", "mobile", true],
      ["utun1", "unknown", true],
    ] as const) {
      expect(classifyMacNetwork(` interface: ${device}\n`, ports, "eflags=0<>")).toEqual({
        profile,
        metered,
        online: true,
      });
    }
    expect(classifyMacNetwork(" interface: en0", ports, " eflags=4000<EXPENSIVE>").metered).toBe(
      true,
    );
    expect(classifyMacNetwork(" interface: en0", ports, " xflags=200<CONSTRAINED>").metered).toBe(
      true,
    );
    expect(classifyMacNetwork(" interface: en0", ports, null).metered).toBe(true);
    expect(classifyMacNetwork(null, ports, null).online).toBe(false);
  });

  it("uses the preferred Windows adapter and its connection cost", () => {
    expect(classifyWindowsNetwork("71 Unrestricted\r\n")).toEqual({
      profile: "wifi",
      metered: false,
      online: true,
    });
    expect(classifyWindowsNetwork("6 Unrestricted")).toEqual({
      profile: "ethernet",
      metered: false,
      online: true,
    });
    for (const cost of ["Fixed", "Variable", "Restricted", "Unknown"]) {
      expect(classifyWindowsNetwork(`71 ${cost}`).metered).toBe(true);
    }
    expect(classifyWindowsNetwork("243 Unrestricted")).toEqual({
      profile: "mobile",
      metered: true,
      online: true,
    });
    expect(classifyWindowsNetwork("131 Unrestricted").profile).toBe("unknown");
    expect(classifyWindowsNetwork("offline").online).toBe(false);
  });

  it("uses the lowest-metric active Linux default route and fails closed on unknown interfaces", () => {
    const device = linuxRouteDevice(
      "enp2s0 00000000 01000000 0003 0 0 100 00000000\nwlp3s0 00000000 01000000 0003 0 0 10 00000000\neth0 00000000 01000000 0000 0 0 1 00000000",
      "",
    );
    expect(classifyLinuxNetwork(device, "no")).toEqual({
      profile: "wifi",
      metered: false,
      online: true,
    });
    expect(classifyLinuxNetwork(device, "guess-yes").metered).toBe(true);
    expect(classifyLinuxNetwork(device, null).metered).toBe(true);
    expect(classifyLinuxNetwork("tun0", null)).toEqual({
      profile: "unknown",
      metered: true,
      online: true,
    });
    expect(classifyLinuxNetwork(linuxRouteDevice("", ""), null).online).toBe(false);
  });
});

it("fails idle and external power checks when the last host telemetry is expired", async () => {
  const host = await readWorkerHost(
    {
      source: "electron-main",
      idle: "true",
      idleSeconds: 100,
      locked: "false",
      suspended: false,
      onBattery: "false",
      lowPowerMode: "false",
      thermalState: "nominal",
      stale: false,
      updatedAt: DateTime.makeUnsafe("2026-01-01T10:00:00Z"),
    },
    "win32",
  );
  expect(host.idle).toBe(false);
  expect(host.onPower).toBe(false);
});
