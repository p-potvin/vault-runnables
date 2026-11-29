// The runner: owns every runnable's process, the schedule, the logs and the stats. Started elevated at logon by the
// one Windows task \VaultWares\Runnables (scripts\Register-Runnables.ps1); the tray app is only a client.
import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";

import { startApi } from "./api";
import { now, Store } from "./db";
import { DB_PATH, ensureDirs, HOST, PORT, ROOT, token } from "./paths";
import { startSampler } from "./sampler";
import { startScheduler } from "./scheduler";
import { Supervisor } from "./supervisor";

async function main() {
  ensureDirs();
  const store = new Store(DB_PATH);
  const orphans = store.closeOrphans();
  if (orphans) store.event("runner", `${orphans} run(s) were still marked running from before: closed as killed`);
  store.event("runner", `runner started (pid ${process.pid})`);
  store.meta("runner_started_at", now());

  const sup = new Supervisor(store);
  const api = startApi(store, sup, token(), HOST, PORT);
  api.on("error", (e: any) => {
    console.error(`API: ${e.message}`);
    if (e.code === "EADDRINUSE") process.exit(3);       // another runner is up: leave it alone
  });
  startScheduler(store, sup);
  startSampler(store, sup);

  // "on login": the runner itself starts at logon, so its login triggers fire once now
  if (!process.argv.includes("--no-login-triggers")) {
    for (const t of store.triggers()) {
      if (t.type === "login" && t.enabled && !store.runnable(t.runnable_id)?.archived) void sup.start(t.runnable_id, "login");
    }
  }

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
