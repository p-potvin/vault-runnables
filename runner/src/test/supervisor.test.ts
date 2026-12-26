// One run per runnable, however many triggers fire at once (Tue 09 Dec 2026: login + "runner restart" both started
// vault-qbit after a reboot while it waited on its dependency).
import assert from "node:assert/strict";
import { test } from "node:test";

import type { Runnable, Store } from "../db";
import { Supervisor } from "../supervisor";

function runnable(id: number, extra: Partial<Runnable> = {}): Runnable {
  return {
    id, name: `r${id}`, description: "", project: "", category: "", kind: "server", script: "x.ps1", args: "", cwd: "",
    port: null, env: {}, depends_on: [], restart_delay_s: 30, crash_limit: 5, crash_window_s: 600, timeout_s: null, log_files: [],
    notify: false, archived: false, enabled: true, source: null, created_at: "", updated_at: "", ...extra,
  };
}

/** A supervisor whose runs are fake: spawnRun records the trigger and marks the runnable live. */
function harness(list: Runnable[]) {
  const byId = new Map(list.map((r) => [r.id, r]));
  const runs: { id: number; runnable: number; trigger: string; outcome?: string }[] = [];
  const store = {
    runnable: (id: number) => byId.get(id),
    startRun: (rid: number, trigger: string) => { runs.push({ id: runs.length + 1, runnable: rid, trigger }); return runs.length; },
    endRun: (runId: number, outcome: string) => { runs[runId - 1].outcome = outcome; },
    setPid: () => {},
    event: () => {},
  } as unknown as Store;
  const sup = new Supervisor(store);
  const spawned: { runnable: number; trigger: string }[] = [];
  (sup as any).spawnRun = (r: Runnable, trigger: string) => {
    const already = sup.live.get(r.id);
    if (already) return { ok: false, runId: already.runId, reason: "already running" };
    spawned.push({ runnable: r.id, trigger });
    const runId = 1000 + spawned.length;
    sup.live.set(r.id, { runId, runnableId: r.id, done: new Promise(() => {}) } as any);
    return { ok: true, runId };
  };
  return { sup, runs, spawned };
}

test("two triggers while a server waits on its dependency start it once", async () => {
  const { sup, spawned } = harness([runnable(21), runnable(68, { depends_on: [21] })]);
  const a = sup.start(68, "runner restart");
  const b = sup.start(68, "login");
  assert.equal(sup.isRunning(68), true, "a start waiting on its dependency counts as running");
  const [ra, rb] = await Promise.all([a, b]);
  assert.deepEqual(spawned.filter((s) => s.runnable === 68), [{ runnable: 68, trigger: "runner restart" }]);
  assert.equal(ra.ok, true);
  assert.equal(rb.ok, false);
  assert.equal(rb.runId, ra.runId, "the second caller is told about the run the first one made");
  assert.equal(spawned.filter((s) => s.runnable === 21).length, 1, "the dependency is started once too");
});

test("a job triggered while it is still starting is recorded as skipped", async () => {
  const { sup, runs, spawned } = harness([runnable(1), runnable(2, { kind: "job", depends_on: [1] })]);
  await Promise.all([sup.start(2, "datetime"), sup.start(2, "datetime")]);
  assert.equal(spawned.filter((s) => s.runnable === 2).length, 1);
  assert.deepEqual(runs.filter((r) => r.runnable === 2).map((r) => r.outcome), ["skipped"]);
});

test("once the start is over, the runnable can be started again after it stopped", async () => {
  const { sup, spawned } = harness([runnable(5)]);
  await sup.start(5, "login");
  sup.live.delete(5);                                     // the run ended
  assert.equal(sup.isRunning(5), false);
  const again = await sup.start(5, "restart");
  assert.equal(again.ok, true);
  assert.equal(spawned.length, 2);
});
