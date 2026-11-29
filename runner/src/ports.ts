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
