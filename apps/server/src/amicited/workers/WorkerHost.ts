// @effect-diagnostics nodeBuiltinImport:off - Host routing uses native process and filesystem probes.
import * as NodeChildProcess from "node:child_process";
import * as NodeFSP from "node:fs/promises";
import * as NodeOS from "node:os";
import * as NodeUtil from "node:util";
import type { HostPowerSnapshot } from "@t3tools/contracts";
import * as DateTime from "effect/DateTime";

export interface WorkerHostSnapshot {
  readonly profile: "mobile" | "wifi" | "ethernet" | "unknown";
  readonly metered: boolean;
  readonly idle: boolean;
  readonly onPower: boolean;
  readonly cpuPercent: number | null;
  readonly memoryMb: number | null;
  readonly online: boolean;
}

type NetworkState = Pick<WorkerHostSnapshot, "profile" | "metered" | "online">;

const run = NodeUtil.promisify(NodeChildProcess.execFile);
const offline = { profile: "unknown", metered: true, online: false } as const;

async function readCommand(file: string, args: string[]) {
  const result = await run(file, args, {
    encoding: "utf8",
    timeout: 1_500,
    maxBuffer: 64 * 1024,
    windowsHide: true,
    env: { ...process.env, LANG: "C", LC_ALL: "C" },
  }).catch(() => null);
  return result?.stdout ?? null;
}

function networkState(port: string | null): NetworkState {
  const profile = /\b(?:iPhone|cellular|mobile|wwan|wwp)/i.test(port ?? "")
    ? "mobile"
    : /\b(?:wi-?fi|airport|wireless|wlan|wlp)\b/i.test(port ?? "") ||
        /^wl[a-z0-9]+$/i.test(port ?? "")
      ? "wifi"
      : /\bethernet\b|^(?:eth|enp|eno|ens|enx)[a-z0-9]+$/i.test(port ?? "")
        ? "ethernet"
        : "unknown";
  return { profile, metered: profile === "mobile" || profile === "unknown", online: true };
}

const windowsNetworkProbe = `
$ErrorActionPreference = 'Stop'
$profileInfo = [Windows.Networking.Connectivity.NetworkInformation, Windows.Networking.Connectivity, ContentType=WindowsRuntime]::GetInternetConnectionProfile()
if (!$profileInfo -or $profileInfo.GetNetworkConnectivityLevel() -ne 'InternetAccess') {
  'offline'
} else {
  $cost = $profileInfo.GetConnectionCost()
  $type = $cost.NetworkCostType
  if ($cost.Roaming -or $cost.OverDataLimit -or $cost.ApproachingDataLimit -or $cost.BackgroundDataUsageRestricted) {
    $type = 'Restricted'
  }
  '{0} {1}' -f $profileInfo.NetworkAdapter.IanaInterfaceType, $type
}`;

export function classifyWindowsNetwork(output: string): NetworkState {
  if (output.trim() === "offline") return offline;
  const [adapter, cost] = output.trim().split(/\s+/);
  // IANA interface types are independent of localized or renamed adapter names.
  const profile =
    adapter === "71"
      ? "wifi"
      : adapter === "6"
        ? "ethernet"
        : adapter === "243" || adapter === "244"
          ? "mobile"
          : "unknown";
  return {
    profile,
    online: true,
    metered: profile === "mobile" || profile === "unknown" || cost !== "Unrestricted",
  };
}

function macRouteDevice(route: string | null) {
  return route?.match(/^\s*interface:\s*([a-z0-9][a-z0-9_.-]*)\s*$/im)?.[1];
}

export function classifyMacNetwork(
  route: string | null,
  hardwarePorts: string | null,
  interfaceFlags: string | null,
): NetworkState {
  const device = macRouteDevice(route);
  if (!device) return offline;
  const port = hardwarePorts
    ?.split(/\r?\n\s*\r?\n/)
    .find((section) => section.match(/^Device:\s*(\S+)\s*$/m)?.[1] === device)
    ?.match(/^Hardware Port:\s*([^\r\n]+)/m)?.[1];
  const network = networkState(port ?? null);
  const macMetered = /^\s*[ex]flags=[^<]*<[^>]*\b(?:EXPENSIVE|CONSTRAINED)\b/m.test(
    interfaceFlags ?? "",
  );
  return {
    ...network,
    metered:
      network.metered || macMetered || (network.profile === "wifi" && interfaceFlags === null),
  };
}

export function linuxRouteDevice(ipv4: string, ipv6: string) {
  const candidates = [
    ...ipv4.split("\n").flatMap((line) => {
      const [device, address, , flags, , , metric, mask] = line.trim().split(/\s+/);
      return device &&
        flags &&
        address === "00000000" &&
        mask === "00000000" &&
        (parseInt(flags, 16) & 1) !== 0
        ? [{ device, metric: Number(metric) }]
        : [];
    }),
    ...ipv6.split("\n").flatMap((line) => {
      const [address, prefix, , , , metric, , , flags, device] = line.trim().split(/\s+/);
      return device &&
        device !== "lo" &&
        flags &&
        /^0{32}$/.test(address ?? "") &&
        prefix === "00" &&
        (parseInt(flags, 16) & 0x201) === 1
        ? [{ device, metric: parseInt(metric ?? "", 16) }]
        : [];
    }),
  ];
  candidates.sort((left, right) => left.metric - right.metric);
  const device = candidates[0]?.device;
  return device && /^[a-z0-9][a-z0-9_.-]*$/i.test(device) ? device : undefined;
}

export function classifyLinuxNetwork(
  device: string | undefined,
  metered: string | null,
): NetworkState {
  if (!device) return offline;
  const network = networkState(device);
  const state = metered?.trim().toLowerCase();
  const reportedMetered = state === "yes" || state === "guess-yes";
  const reportedUnlimited = state === "no" || state === "guess-no";
  return {
    ...network,
    metered:
      network.metered || reportedMetered || (network.profile === "wifi" && !reportedUnlimited),
  };
}

let hardwarePorts: { expiresAt: number; value: Promise<string | null> } | undefined;
let nmcliAvailable: Promise<boolean> | undefined;

async function readNetwork(platform: NodeJS.Platform): Promise<NetworkState> {
  if (platform === "win32") {
    const root = process.env.SYSTEMROOT || process.env.windir || "C:\\Windows";
    const output = await readCommand(`${root}\\System32\\WindowsPowerShell\\v1.0\\powershell.exe`, [
      "-NoProfile",
      "-NonInteractive",
      "-Command",
      windowsNetworkProbe,
    ]);
    if (output) return classifyWindowsNetwork(output);
  }
  if (platform === "darwin") {
    const now = performance.now();
    if (!hardwarePorts || now >= hardwarePorts.expiresAt) {
      hardwarePorts = {
        expiresAt: now + 60_000,
        value: readCommand("/usr/sbin/networksetup", ["-listallhardwareports"]),
      };
    }
    const route = await readCommand("/sbin/route", ["-n", "get", "default"]);
    const selected =
      route ?? (await readCommand("/sbin/route", ["-n", "get", "-inet6", "default"]));
    const device = macRouteDevice(selected);
    const flags = device ? readCommand("/sbin/ifconfig", ["-v", device]) : null;
    return classifyMacNetwork(selected, await hardwarePorts.value, await flags);
  }
  if (platform === "linux") {
    const [ipv4, ipv6] = await Promise.all([
      NodeFSP.readFile("/proc/net/route", "utf8").catch(() => ""),
      NodeFSP.readFile("/proc/net/ipv6_route", "utf8").catch(() => ""),
    ]);
    const device = linuxRouteDevice(ipv4, ipv6);
    nmcliAvailable ??= NodeFSP.access("/usr/bin/nmcli").then(
      () => true,
      () => false,
    );
    const metered =
      device && (await nmcliAvailable)
        ? await readCommand("/usr/bin/nmcli", ["-g", "GENERAL.METERED", "device", "show", device])
        : null;
    return classifyLinuxNetwork(device, metered);
  }
  return Object.values(NodeOS.networkInterfaces()).some((addresses) =>
    addresses?.some((address) => !address.internal),
  )
    ? networkState(null)
    : offline;
}

let currentNetwork: { key: string; expiresAt: number; value: Promise<NetworkState> } | undefined;
let previousCpu: { total: number; idle: number } | undefined;

function readCpuPercent() {
  let total = 0;
  let idle = 0;
  for (const { times } of NodeOS.cpus()) {
    total += times.user + times.nice + times.sys + times.idle + times.irq;
    idle += times.idle;
  }
  const last = previousCpu;
  previousCpu = { total, idle };
  return last && total > last.total
    ? Math.max(
        0,
        Math.min(100, (100 * (total - last.total - (idle - last.idle))) / (total - last.total)),
      )
    : null;
}

export async function readWorkerHost(
  power: HostPowerSnapshot,
  platform: NodeJS.Platform,
): Promise<WorkerHostSnapshot> {
  const now = performance.now();
  // Avoid starting PowerShell on every sample, but recheck immediately when interfaces change.
  const key = platform === "win32" ? JSON.stringify(NodeOS.networkInterfaces()) : platform;
  if (currentNetwork?.key !== key || now >= currentNetwork.expiresAt) {
    currentNetwork = {
      key,
      expiresAt: now + (platform === "win32" ? 15_000 : 2_000),
      value: readNetwork(platform).catch(() => offline),
    };
  }
  const network = await currentNetwork.value;
  const powerAge =
    DateTime.toEpochMillis(DateTime.nowUnsafe()) - DateTime.toEpochMillis(power.updatedAt);
  const powerIsCurrent = !power.stale && powerAge >= 0 && powerAge < 150_000;
  return {
    ...network,
    idle: powerIsCurrent && power.idle === "true",
    onPower: powerIsCurrent && power.onBattery === "false",
    cpuPercent: readCpuPercent(),
    memoryMb: process.memoryUsage.rss() / 1_000_000,
    online: network.online && !power.suspended,
  };
}
