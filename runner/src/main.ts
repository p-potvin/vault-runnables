// The runner: owns every runnable's process, the schedule, the logs and the stats. Started elevated at logon by the
// one Windows task \VaultWares\Runnables (scripts\Register-Runnables.ps1); the tray app is only a client.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

import { startApi } from "./api";
import { now, Store } from "./db";
import { DB_PATH, ensureDirs, HOST, noteProblem, PORT, ROOT, stageHelper, token } from "./paths";
import { startSampler, startUsageFill } from "./sampler";
import { startScheduler } from "./scheduler";
import { Supervisor } from "./supervisor";

// Every server is a child of this process: when it dies, all of them stop (Thu 03 Dec and Sun 06 Dec 2026, both
// without a trace: the console is headless). A rejected promise nobody awaited is noted and the runner keeps going;
// an uncaught exception may have left it half-way through something, so it is noted and the runner exits, and the
// watchdog task (scripts\Watch-Runner.ps1) starts it again.
process.on("unhandledRejection", (e) => noteProblem("unhandled rejection (kept running)", e));
process.on("uncaughtException", (e) => {
  noteProblem("uncaught exception (runner exiting; the watchdog restarts it)", e);
  process.exit(1);
});

async function main() {
  ensureDirs();
  stageHelper();
  const store = new Store(DB_PATH);
  const sup = new Supervisor(store);
  // The API port is the single-instance lock, so it is taken before anything is written. A second runner used to
  // close the first one's live runs as "killed" and start a second copy of every server before its listen failed
  // (Mon 30 Nov 2026 03:15Z: 19 live runs marked killed, 17 duplicate runs left "running" on dead pids).
  const api = startApi(store, sup, token(), HOST, PORT);
  try {
    await new Promise<void>((resolve, reject) => {
      api.once("listening", resolve);
      api.once("error", reject);
    });
  } catch (e: any) {
    console.error(`API: ${e.message}`);
    if (e.code === "EADDRINUSE") process.exit(3);       // another runner is up: leave it and its runs alone
    throw e;
  }
  api.on("error", (e: any) => console.error(`API: ${e.message}`));
  // servers to bring back: those running when the runner last stopped cleanly, and those whose run it left open
  // (it crashed). Without this, a runner restart in the same session would leave every server down.
  const orphans = store.closeOrphans();
  if (orphans.length) store.event("runner", `${orphans.length} run(s) were still marked running from before: closed as killed`);
  const resume = new Set<number>([...orphans, ...JSON.parse(store.meta("servers_at_shutdown") ?? "[]")]);
  store.meta("servers_at_shutdown", "[]");
  store.event("runner", `runner started (pid ${process.pid})`);
  const previousStart = store.meta("runner_started_at");
  store.meta("runner_started_at", now());
  // "on login" means once per Windows session: a runner restarted later in the same session (an update, a crash)
  // must not start a second copy of every server that is already up.
  const bootedAt = Date.now() - os.uptime() * 1000;
  const loginAlreadyFired = previousStart !== null && new Date(previousStart).getTime() > bootedAt;

  startScheduler(store, sup);
  startSampler(store, sup);
  startUsageFill(store);

  // "on login": the runner itself starts at logon, so its login triggers fire once now
  if (loginAlreadyFired) {
    store.event("runner", "on-login triggers not fired: the runner already started once in this Windows session");
  } else if (!process.argv.includes("--no-login-triggers")) {
    const fired = new Set<number>();
    for (const t of store.triggers()) {
      const r = store.runnable(t.runnable_id);
      if (t.type === "login" && t.enabled && r && !r.archived && r.enabled && !fired.has(r.id)) {
        fired.add(r.id);                                   // two login triggers on one runnable start it once
        void sup.start(t.runnable_id, "login");
      }
    }
  }

  const resumed: string[] = [];
  for (const id of resume) {
    const r = store.runnable(id);
    if (r && r.kind === "server" && r.enabled && !r.archived && !sup.isRunning(id)) {
      resumed.push(r.name);
      void sup.start(id, "runner restart");
    }
  }
  if (resumed.length) store.event("runner", `servers brought back after the runner restart: ${resumed.join(", ")}`);

  // the tray app, unless it is already open (single-instance lock in the app) or the runner was started by hand
  if (process.argv.includes("--with-app")) {
    const electron = join(ROOT, "node_modules", "electron", "dist", "electron.exe");
    if (existsSync(electron)) spawn(electron, [ROOT], { detached: true, stdio: "ignore" }).unref();
  }

  // started by Task Scheduler through conhost: when the task is ended, conhost dies but this process would not.
  // Watch the parent; when it goes, stop everything cleanly and exit (the helpers would kill their trees anyway).
  const parent = process.ppid;
  setInterval(() => {
    try { process.kill(parent, 0); } catch { void shutdown("parent process ended"); }
  }, 3000).unref();

  let closing = false;
  async function shutdown(why: string) {
    if (closing) return;
    closing = true;
    store.event("runner", `runner stopping: ${why}`);
    const servers = [...sup.live.keys()].filter((id) => store.runnable(id)?.kind === "server");
    store.meta("servers_at_shutdown", JSON.stringify(servers));
    await sup.stopAll();
    process.exit(0);
  }
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  console.log(`runnables runner on http://${HOST}:${PORT} (pid ${process.pid}, data ${DB_PATH})`);
}

main().catch((e) => {
  noteProblem("runner could not start", e);
  process.exit(1);
});
