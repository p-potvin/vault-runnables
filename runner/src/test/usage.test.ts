// The daily figures behind Statistics (usage_days) say what averaging every sample said, for new runs and old ones.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Store } from "../db";

const day = (back: number, time: string) => `${new Date(Date.now() - back * 86400_000).toISOString().slice(0, 10)}T${time}.000Z`;
const slow = (s: Store, days: number) => s.db.prepare(`SELECT r.runnable_id, avg(s.cpu_pct) cpu, max(s.mem) mem, max(s.gpu_mem) gpu FROM samples s
  JOIN runs r ON r.id = s.run_id WHERE s.ts >= date('now', ?) GROUP BY r.runnable_id`).all(`-${days} days`) as any[];

function same(s: Store) {
  for (const days of [1, 7, 30]) {
    const a = slow(s, days), b = s.usage(days);
    assert.equal(b.length, a.length);
    for (const x of a) {
      const y = b.find((z) => z.runnable_id === x.runnable_id)!;
      assert.ok(x.cpu === y.cpu || Math.abs(x.cpu - y.cpu!) < 1e-9, `${days} days: ${x.cpu} and ${y.cpu}`);
      assert.deepEqual([y.mem, y.gpu], [x.mem, x.gpu]);
    }
  }
}

function filled(): Store {
  const s = new Store(":memory:");
  for (const name of ["a", "b"]) s.saveRunnable({ name, script: "x.ps1" });
  const [r1, r2, r3] = [s.startRun(1, "manual", "x"), s.startRun(1, "manual", "x"), s.startRun(2, "manual", "x")];
  const one = (runId: number, cpuPct: number | null, mem: number, gpuMem: number | null) => ({ runId, cpuMs: 1, cpuPct, mem, procs: 1, gpuMem });
  s.addSamples([one(r1, null, 10, null), one(r3, null, 5, null)], day(20, "10:00:00"));
  s.addSamples([one(r1, 40, 30, 7), one(r3, null, 6, null)], day(20, "23:59:59"));
  s.addSamples([one(r1, 10, 20, null)], day(3, "00:00:00"));
  s.addSamples([one(r2, 90.5, 15, 3)], day(0, "00:00:01"));
  return s;
}

test("kept while the samples come in", () => same(filled()));

test("filled in for the runs from before, and going on after a stop", () => {
  const s = filled();
  s.db.exec("DELETE FROM usage_days");
  let steps = 0;
  while (s.fillUsage()) if (++steps > 50) assert.fail("never ends");
  same(s);
  s.addSamples([{ runId: 2, cpuMs: 1, cpuPct: 2, mem: 99, procs: 1, gpuMem: 1 }]);
  assert.equal(s.fillUsage(), false);
  same(s);
});

test("a sample taken during the fill is counted once", () => {
  const s = filled();
  s.db.exec("DELETE FROM usage_days");
  for (let i = 0; i < 4; i++) s.fillUsage();
  s.addSamples([{ runId: 1, cpuMs: 1, cpuPct: 70, mem: 1, procs: 1, gpuMem: null }]);
  while (s.fillUsage());
  same(s);
});
