// Every listening socket on this PC, with its process: netstat -ano + tasklist, cached a few seconds.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface Listen { proto: "TCP" | "UDP"; address: string; port: number; pid: number; process: string; scope: string }

let cache: { at: number; rows: Listen[] } | null = null;

function scope(addr: string): string {
  if (addr === "127.0.0.1" || addr === "[::1]") return "loopback";
  if (addr.startsWith("100.")) return "tailnet";
  if (addr === "0.0.0.0" || addr === "[::]" || addr === "*") return "all interfaces";
  return "lan";
}

export async function listening(maxAgeMs = 3000): Promise<Listen[]> {
  if (cache && Date.now() - cache.at < maxAgeMs) return cache.rows;
  const [ns, tl] = await Promise.all([
    run("netstat", ["-ano"], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }),
    run("tasklist", ["/fo", "csv", "/nh"], { windowsHide: true, maxBuffer: 16 * 1024 * 1024 }),
  ]);
  const names = new Map<number, string>();
  for (const line of tl.stdout.split(/\r?\n/)) {
    const m = line.match(/^"([^"]*)","(\d+)"/);
    if (m) names.set(Number(m[2]), m[1]);
  }
  const rows: Listen[] = [];
  const seen = new Set<string>();
  for (const line of ns.stdout.split(/\r?\n/)) {
    const p = line.trim().split(/\s+/);
    if (p[0] === "TCP" && p[3] === "LISTENING") {
      const [addr, port] = split(p[1]);
      push("TCP", addr, port, Number(p[4]));
    } else if (p[0] === "UDP" && p.length >= 4) {
      const [addr, port] = split(p[1]);
      push("UDP", addr, port, Number(p[p.length - 1]));
    }
  }
  function push(proto: "TCP" | "UDP", address: string, port: number, pid: number) {
    const k = `${proto}|${address}|${port}`;
    if (seen.has(k) || !port) return;
    seen.add(k);
    rows.push({ proto, address, port, pid, process: names.get(pid) ?? "", scope: scope(address) });
  }
  rows.sort((a, b) => a.port - b.port || a.proto.localeCompare(b.proto));
  cache = { at: Date.now(), rows };
  return rows;
}

function split(endpoint: string): [string, number] {
  const i = endpoint.lastIndexOf(":");
  return [endpoint.slice(0, i), Number(endpoint.slice(i + 1))];
}

// --- the Ports tab (operator, Thu 03 Dec 2026): VaultWares listeners only, no OS / common-program noise ---

/** Windows and common-program ports: never a VaultWares server. */
const NOISE_PORTS = new Set([22, 135, 139, 443, 445, 2179, 3389, 5040, 5354, 5357, 5985, 13508, 27015, 47001]);
/** Processes that are the OS, the tailnet, editors and vendor services. */
const NOISE_PROCESS = /^(system|idle|svchost|lsass|wininit|services|spoolsv|sshd|vmms|tailscaled?|tailscale-ipn|mdnsresponder|applemobiledeviceservice|itunes|antigravity|language_server|claude|code|cursor|windsurf|msedge|chrome|onedrive|teams|steam\w*)(\.exe)?$/i;

/** Noise unless a runnable owns it: system ports, OS processes, and the dynamic range (49152+) the OS hands out. */
export function isNoise(row: Listen, owned: boolean): boolean {
  if (owned) return false;
  return NOISE_PORTS.has(row.port) || NOISE_PROCESS.test(row.process) || row.port >= 49152;
}

const cmdCache = new Map<number, string>();

/** Full command lines of these processes (one PowerShell call for the ones not seen yet; a PID's line never changes). */
export async function commandLines(pids: number[]): Promise<Map<number, string>> {
  const want = [...new Set(pids)].filter((p) => p > 4 && !cmdCache.has(p));
  if (want.length) {
    const filter = want.map((p) => `ProcessId=${p}`).join(" OR ");
    try {
      const out = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
        `Get-CimInstance Win32_Process -Filter '${filter}' | Select-Object ProcessId,CommandLine | ConvertTo-Json -Compress`],
        { windowsHide: true, maxBuffer: 16 * 1024 * 1024, timeout: 15_000 });
      const got = JSON.parse(out.stdout.trim() || "[]");
      for (const p of Array.isArray(got) ? got : [got]) cmdCache.set(Number(p.ProcessId), p.CommandLine ?? "");
    } catch { /* no command lines this time: the column stays empty */ }
    for (const p of want) if (!cmdCache.has(p)) cmdCache.set(p, "");
  }
  if (cmdCache.size > 5000) cmdCache.clear();
  return new Map(pids.map((p) => [p, cmdCache.get(p) ?? ""]));
}
