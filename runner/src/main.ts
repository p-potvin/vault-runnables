// The runner: owns every runnable's process, the schedule, the logs and the stats. Started elevated at logon by the
// one Windows task \VaultWares\Runnables (scripts\Register-Runnables.ps1); the tray app is only a client.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";

import { startApi } from "./api";
import { now, Store } from "./db";
import { DB_PATH, ensureDirs, HOST, PORT, ROOT, stageHelper, token } from "./paths";
import { startSampler } from "./sampler";
import { startScheduler } from "./scheduler";
import { Supervisor } from "./supervisor";

async function main() {
  ensureDirs();
  stageHelper();
  const store = new Store(DB_PATH);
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

  const sup = new Supervisor(store);
  const api = startApi(store, sup, token(), HOST, PORT);
  api.on("error", (e: any) => {
    console.error(`API: ${e.message}`);
    if (e.code === "EADDRINUSE") process.exit(3);       // another runner is up: leave it alone
  });
  startScheduler(store, sup);
  startSampler(store, sup);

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
  console.error(e);
  process.exit(1);
});
