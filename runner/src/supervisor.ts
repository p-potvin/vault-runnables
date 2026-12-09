// Starts, stops and watches runs. Every run goes through runnables-spawn (helper/), which holds a kill-on-close job
// object around the whole process tree: Stop kills the helper and Windows takes the tree down with it.
import { ChildProcess, spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, WriteStream } from "node:fs";
import { join } from "node:path";

import { bus } from "./bus";
import { launchFor } from "./command";
import { now, Outcome, Runnable, Store } from "./db";
import { HELPER, LOGS, noteProblem } from "./paths";
import { listening } from "./ports";

interface Live {
  runId: number;
  runnableId: number;
  job: string;
  child: ChildProcess;
  started: number;
  log: WriteStream;
  bytes: number;
  partial: { O: string; E: string };
  stopping: boolean;
  timedOut: boolean;
  timer?: NodeJS.Timeout;
  done: Promise<Outcome>;
}

export interface StartResult { ok: boolean; runId?: number; reason?: string }

const safe = (s: string) => s.replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 60);

export class Supervisor {
  readonly live = new Map<number, Live>();
  private crashes = new Map<number, number[]>();
  private restartTimers = new Map<number, NodeJS.Timeout>();
  // starts still waiting for their dependencies: a second trigger in that window must not start a second copy.
  // Tue 09 Dec 2026 12:08Z: after a reboot the login trigger and "runner restart" both started vault-qbit while it
  // waited on its dependency; the copy that lost the port crashed, its close handler removed the winner from `live`,
  // and every restart then collided with the untracked winner.
  private starting = new Map<number, Promise<StartResult>>();
  readonly blocked = new Set<number>();          // crash-looping servers, held until started by hand

  constructor(private store: Store) {}

  /** Running, or starting (waiting for its dependencies). */
  isRunning(id: number): boolean { return this.live.has(id) || this.starting.has(id); }

  /** After an edit: a crash-loop hold and a pending restart are cleared (the new settings decide). */
  reset(id: number): void {
    this.clearRestart(id);
    this.blocked.delete(id);
    this.crashes.delete(id);
  }

  /** Disable = stop the current run (if any) and hold every trigger; enable = triggers fire again. */
  async setEnabled(id: number, enabled: boolean): Promise<void> {
    this.store.setEnabled(id, enabled);
    if (!enabled) {
      this.clearRestart(id);
      this.blocked.delete(id);
      await this.stop(id);
    }
  }

  status(id: number): "running" | "stopping" | "restarting" | "blocked" | "idle" {
    const l = this.live.get(id);
    if (l) return l.stopping ? "stopping" : "running";
    if (this.restartTimers.has(id)) return "restarting";
    if (this.blocked.has(id)) return "blocked";
    return "idle";
  }

  liveInfo(id: number): { runId: number; started: number; job: string } | null {
    const l = this.live.get(id);
    return l ? { runId: l.runId, started: l.started, job: l.job } : null;
  }

  /** Start a runnable. A job already running is not started twice (the attempt is recorded as skipped). */
  async start(id: number, trigger: string, depth = 0): Promise<StartResult> {
    // everything up to `this.starting.set` runs without an await, so two starts cannot both get past the checks
    const r = this.store.runnable(id);
    if (!r) return { ok: false, reason: "no such runnable" };
    // disabled: triggers, restarts and dependencies do not start it; Run now (manual) still does
    if (!r.enabled && trigger !== "manual") return { ok: false, reason: "disabled" };
    const pending = this.starting.get(id);
    if (this.live.has(id) || pending) {
      if (r.kind === "job" && trigger !== "manual") {
        const runId = this.store.startRun(id, trigger, "");
        this.store.endRun(runId, "skipped", null, 0, "still running from an earlier trigger");
      }
      if (pending) {
        await pending;                                     // the caller sees the run the earlier start made
        const l = this.live.get(id);
        return l ? { ok: false, runId: l.runId, reason: "already running" } : { ok: false, reason: "already starting" };
      }
      return { ok: false, reason: "already running" };
    }
    if (trigger === "manual") this.blocked.delete(id);
    this.clearRestart(id);
    const p = this.startAfterDependencies(r, trigger, depth);
    this.starting.set(id, p);
    try {
      return await p;
    } finally {
      this.starting.delete(id);
    }
  }

  private async startAfterDependencies(r: Runnable, trigger: string, depth: number): Promise<StartResult> {
    const id = r.id;

    // dependencies first: servers must be up (their port listening when they declare one), jobs must succeed
    if (depth < 4) {
      for (const depId of r.depends_on) {
        const dep = this.store.runnable(depId);
        if (!dep || dep.archived) continue;
        if (dep.kind === "server") {
          if (!this.live.has(depId)) await this.start(depId, `dependency of ${r.name}`, depth + 1);
          if (dep.port) await waitForPort(dep.port, 60_000);
        } else {
          let outcome: Outcome | undefined;
          if (!this.live.has(depId)) await this.start(depId, `dependency of ${r.name}`, depth + 1);
          outcome = await this.live.get(depId)?.done;      // also when another trigger was already starting it
          if (outcome && outcome !== "ok") {
            const runId = this.store.startRun(id, trigger, "");
            this.store.endRun(runId, "skipped", null, 0, `dependency ${dep.name} ended ${outcome}`);
            bus.state();
            return { ok: false, reason: `dependency ${dep.name} ended ${outcome}` };
          }
        }
      }
    }
    return this.spawnRun(r, trigger);
  }

  private spawnRun(r: Runnable, trigger: string): StartResult {
    const already = this.live.get(r.id);
    if (already) return { ok: false, runId: already.runId, reason: "already running" };
    const dir = join(LOGS, `${r.id}-${safe(r.name)}`);
    mkdirSync(dir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    const logPath = join(dir, `${stamp}.log`);
    const runId = this.store.startRun(r.id, trigger, logPath);
    const job = `vw-runnables-${runId}`;
    const launch = launchFor(r.script, r.args, r.cwd);
    const log = createWriteStream(logPath, { flags: "a" });
    // a write that fails (G: full, gone, or a bad sector) must not end the runner: without a listener Node treats the
    // stream's error as fatal. The run goes on; its log stops where the drive failed.
    log.on("error", (e) => noteProblem(`log of run ${runId} (${r.name}) at ${logPath}`, e));

    if (!existsSync(HELPER)) {
      this.store.endRun(runId, "failed", null, 0, `helper missing: ${HELPER}`);
      bus.state();
      return { ok: false, reason: "helper missing (npm run build:helper)" };
    }
    if (!existsSync(launch.cwd)) {
      this.store.endRun(runId, "failed", null, 0, `folder not found: ${launch.cwd}`);
      bus.state();
      return { ok: false, reason: `folder not found: ${launch.cwd}` };
    }

    const child = spawn(HELPER, ["run", "--job", job, "--parent", String(process.pid), "--cwd", launch.cwd,
      "--program", launch.program, ...(launch.args ? ["--args", launch.args] : [])], {
      cwd: launch.cwd,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", ...r.env, VW_RUNNABLE: r.name },
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
    });

    let resolveDone!: (o: Outcome) => void;
    const live: Live = {
      runId, runnableId: r.id, job, child, started: Date.now(), log, bytes: 0, partial: { O: "", E: "" },
      stopping: false, timedOut: false, done: new Promise<Outcome>((res) => (resolveDone = res)),
    };
    this.live.set(r.id, live);
    if (child.pid) this.store.setPid(runId, child.pid);
    this.write(live, "S", `start (${trigger}): ${launch.program} ${launch.args}`.trim());

    child.stdout!.on("data", (b: Buffer) => this.chunk(live, "O", b));
    child.stderr!.on("data", (b: Buffer) => this.chunk(live, "E", b));
    if (r.kind === "job" && r.timeout_s) {
      live.timer = setTimeout(() => {
        live.timedOut = true;
        this.write(live, "S", `timeout after ${r.timeout_s} s: stopping`);
        child.kill();
      }, r.timeout_s * 1000);
    }
    child.on("error", (e) => this.write(live, "S", `could not start the helper: ${e.message}`));
    child.on("close", (code) => {
      if (live.timer) clearTimeout(live.timer);
      for (const s of ["O", "E"] as const) if (live.partial[s]) this.line(live, s, live.partial[s]);
      const outcome: Outcome = live.stopping ? "killed" : live.timedOut ? "timeout"
        : code === 0 ? "ok" : r.kind === "server" ? "crashed" : "failed";
      const note = code === 125 ? "the helper could not start the program (see the log)"
        : code === 124 ? "the runner went away" : undefined;
      this.write(live, "S", `end: ${outcome}${code !== null ? ` (exit ${code})` : ""}`);
      live.log.end();
      this.store.endRun(runId, outcome, code, live.bytes, note);
      if (this.live.get(r.id) === live) this.live.delete(r.id);   // only its own entry, never a newer run's
      resolveDone(outcome);
      this.afterExit(r.id, outcome);
      bus.state();
    });
    bus.state();
    return { ok: true, runId };
  }

  private afterExit(id: number, outcome: Outcome): void {
    const r = this.store.runnable(id);
    if (!r || r.archived) return;
    if (outcome === "failed" || outcome === "timeout") {
      if (r.notify) bus.alert({ runnableId: id, name: r.name, kind: outcome === "timeout" ? "timeout" : "failed",
        message: `${r.name} ${outcome === "timeout" ? "timed out" : "failed"}` });
      return;
    }
    // a server that crashed comes back, unless it is crash-looping. A clean exit (code 0) means it chose to stop
    // (e.g. a puller whose downloader finished, Sun 29 Nov 2026): not restarted.
    if (r.kind !== "server" || outcome !== "crashed" || !r.enabled) return;
    const t = Date.now();
    const list = (this.crashes.get(id) ?? []).filter((x) => t - x < r.crash_window_s * 1000);
    list.push(t);
    this.crashes.set(id, list);
    if (list.length >= r.crash_limit) {
      this.blocked.add(id);
      const msg = `${r.name} ended ${list.length} times in ${Math.round(r.crash_window_s / 60)} min: not restarted`;
      this.store.event("crash-loop", msg, id);
      bus.alert({ runnableId: id, name: r.name, kind: "crash-loop", message: msg });
      return;
    }
    if (r.notify && outcome === "crashed") bus.alert({ runnableId: id, name: r.name, kind: "failed",
      message: `${r.name} crashed; restarting in ${r.restart_delay_s} s` });
    this.restartTimers.set(id, setTimeout(() => {
      this.restartTimers.delete(id);
      void this.start(id, "restart");
    }, r.restart_delay_s * 1000));
  }

  private clearRestart(id: number): void {
    const t = this.restartTimers.get(id);
    if (t) clearTimeout(t);
    this.restartTimers.delete(id);
  }

  /** Stop: the helper is killed, its job handle closes, Windows kills every process in the tree. */
  async stop(id: number): Promise<boolean> {
    this.clearRestart(id);
    const l = this.live.get(id);
    if (!l) return false;
    l.stopping = true;
    this.write(l, "S", "stop requested");
    l.child.kill();
    bus.state();
    await Promise.race([l.done, new Promise((res) => setTimeout(res, 10_000))]);
    return true;
  }

  async stopAll(): Promise<void> {
    await Promise.all([...this.live.keys()].map((id) => this.stop(id)));
  }

  private chunk(l: Live, stream: "O" | "E", b: Buffer): void {
    const text = l.partial[stream] + b.toString("utf8");
    const lines = text.split(/\r?\n/);
    l.partial[stream] = lines.pop() ?? "";
    for (const line of lines) this.line(l, stream, line);
    if (l.partial[stream].length > 16_384) {           // a progress bar without newlines: flush it
      this.line(l, stream, l.partial[stream]);
      l.partial[stream] = "";
    }
  }

  private line(l: Live, stream: "O" | "E", text: string): void {
    // progress bars rewrite the line with \r: keep the last state
    const t = text.includes("\r") ? text.slice(text.lastIndexOf("\r") + 1) : text;
    this.write(l, stream, t);
  }

  private write(l: Live, stream: "O" | "E" | "S", text: string): void {
    const ts = now();
    const rec = `${ts}\t${stream}\t${text}\n`;
    l.bytes += Buffer.byteLength(rec);
    l.log.write(rec);
    bus.log({ runId: l.runId, runnableId: l.runnableId, ts, stream, text });
  }
}

export async function waitForPort(port: number, ms: number): Promise<boolean> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if ((await listening()).some((p) => p.port === port)) return true;
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}
