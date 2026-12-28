// The page talks to the runner only through the app (preload.ts): the token never reaches it.
import type { CSSProperties } from "react";
export type Kind = "server" | "job";
export type TriggerType = "manual" | "login" | "datetime";
export type Repeat = "none" | "minutes" | "hourly" | "daily" | "weekly" | "monthly";
export type Outcome = "running" | "ok" | "failed" | "killed" | "timeout" | "crashed" | "skipped";
export type Status = "running" | "stopping" | "restarting" | "blocked" | "idle";

export interface Trigger {
  id?: number; type: TriggerType; start_at: string | null; repeat: Repeat; every: number; days: number;
  enabled: boolean; next_at?: string | null; last_fired_at?: string | null; label?: string;
}
export interface Run {
  id: number; runnable_id: number; trigger: string; started_at: string; ended_at: string | null; exit_code: number | null;
  outcome: Outcome; pid: number | null; log_path: string; log_bytes: number; cpu_ms: number | null; peak_mem: number | null;
  note: string | null; name?: string; tail?: string[]; core?: CoreError;
}
/** A failed run in one line (runner/src/core-error.ts). */
export interface CoreError { type: string | null; message: string; file: string | null; line: number | null }
export interface Runnable {
  id: number; name: string; description: string; project: string; category: string; kind: Kind; script: string;
  args: string; cwd: string; port: number | null; env: Record<string, string>; depends_on: number[];
  restart_delay_s: number; crash_limit: number; crash_window_s: number; timeout_s: number | null; notify: boolean;
  log_files: string[];
  source: string | null; enabled: boolean;
  status: Status; live: { runId: number; started: number; job: string } | null; last_run: Run | null;
  triggers: Trigger[]; next_at: string | null; port_listening: boolean | null;
}
/** What a server writes to its own log files (runner/src/server-log.ts). */
export interface ServerLog {
  files: Array<{ path: string; size: number; modified: string }>; path: string | null; lines: string[]; partial: string;
  next: number; reset: boolean;
}
export interface LogLine { runId: number; runnableId: number; ts: string; stream: "O" | "E" | "S"; text: string }
export interface Alert { runnableId: number; name: string; kind: string; message: string }

interface Bridge {
  api: (method: string, path: string, body?: unknown) => Promise<any>;
  state: () => Promise<Runnable[]>;
  on: (channel: string, fn: (payload: any) => void) => () => void;
  win: (action: "minimize" | "maximize" | "close") => void;
  menu: (action: "open" | "create" | "statistics" | "close") => void;
  openPath: (p: string) => Promise<string>;
  showInFolder: (p: string) => Promise<void>;
}

declare global { interface Window { runnables?: Bridge } }

// in a plain browser (vite dev without Electron) the page still renders, with nothing behind it
const none: Bridge = {
  api: async () => { throw new Error("not running inside the Runnables app"); },
  state: async () => [],
  on: () => () => undefined,
  win: () => undefined,
  menu: () => undefined,
  openPath: async () => "",
  showInFolder: async () => undefined,
};
export const bridge: Bridge = window.runnables ?? none;

export const api = {
  get: <T = any>(p: string): Promise<T> => bridge.api("GET", p),
  post: <T = any>(p: string, b?: unknown): Promise<T> => bridge.api("POST", p, b ?? {}),
  put: <T = any>(p: string, b?: unknown): Promise<T> => bridge.api("PUT", p, b ?? {}),
  del: <T = any>(p: string): Promise<T> => bridge.api("DELETE", p),
};

export type Action = "start" | "stop" | "restart" | "enable" | "disable";

// --- formatting ---

export const fmtDuration = (s: number | null | undefined): string => {
  if (s === null || s === undefined || !isFinite(s)) return "—";
  if (s < 60) return `${Math.round(s)}s`;
  if (s < 3600) return `${Math.floor(s / 60)}m${String(Math.round(s % 60)).padStart(2, "0")}`;
  if (s < 86400) return `${Math.floor(s / 3600)}h${String(Math.floor((s % 3600) / 60)).padStart(2, "0")}`;
  return `${Math.floor(s / 86400)}d${Math.floor((s % 86400) / 3600)}h`;
};

export const fmtBytes = (b: number | null | undefined): string => {
  if (!b) return "—";
  const u = ["B", "KB", "MB", "GB"];
  let i = 0;
  let v = b;
  while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 && i ? 1 : 0)} ${u[i]}`;
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "Sat, 28 Nov 2026 18:26" (the operator's timestamp format) */
export const fmtWhen = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${DAYS[d.getDay()]}, ${p(d.getDate())} ${MONTHS[d.getMonth()]} ${d.getFullYear()} ${p(d.getHours())}:${p(d.getMinutes())}`;
};
/** today: "18:26"; else "Sat 28 Nov 18:26" */
export const fmtShort = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  const p = (n: number) => String(n).padStart(2, "0");
  const t = `${p(d.getHours())}:${p(d.getMinutes())}`;
  return d.toDateString() === new Date().toDateString() ? t : `${DAYS[d.getDay()]} ${p(d.getDate())} ${MONTHS[d.getMonth()]} ${t}`;
};
export const sinceS = (iso: string, end?: string | null) => ((end ? new Date(end) : new Date()).getTime() - new Date(iso).getTime()) / 1000;

export const OUTCOME_SIGNAL: Record<Outcome, "online" | "alert" | "warning" | "idle" | "sync" | "relay"> = {
  ok: "online", failed: "alert", crashed: "alert", timeout: "warning", killed: "idle", skipped: "idle", running: "sync",
};

/** One hue per category (operator, Mon 07 Dec 2026: the pills get a colour per kind of runnable). The categories are
 *  sorted and spread around the colour wheel by the golden angle, so neighbours never look alike and a category keeps
 *  its colour while the set of categories stays the same. */
export function categoryHues(state: Runnable[]): Map<string, number> {
  const cats = [...new Set(state.map((r) => r.category))].sort((a, b) => a.localeCompare(b));
  return new Map(cats.map((c, i) => [c, Math.round((i * 137.508 + 20) % 360)]));
}
/** CSS custom property the .rn-chip--cat / .rn-swatch rules read */
export const hueStyle = (hue: number | undefined) => (hue === undefined ? undefined : ({ "--rn-hue": hue } as CSSProperties));
