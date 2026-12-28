// Resource samples for every live run, every 5 s: CPU time / %, working set and process count from the job object
// (one helper call for all jobs), GPU memory from nvidia-smi for the job's processes.
import { execFile } from "node:child_process";
import { promisify } from "node:util";

import { Sample, Store } from "./db";
import { HELPER, noteProblem } from "./paths";
import { Supervisor } from "./supervisor";

const run = promisify(execFile);
const EVERY_MS = 5000;
const FILL_PAUSE_MS = 25;

/** The daily figures of the runs from before they were kept, a day of a run at a time between the runner's other work. */
export function startUsageFill(store: Store): void {
  const step = () => {
    try { if (store.fillUsage()) setTimeout(step, FILL_PAUSE_MS).unref(); } catch (e) { noteProblem("usage fill", e); }
  };
  setTimeout(step, 60_000).unref();          // after the servers are up
}

export function startSampler(store: Store, sup: Supervisor): NodeJS.Timeout {
  const lastCpu = new Map<number, { ms: number; at: number }>();
  let gpuOk = true;
  const tick = async () => {
    const lives = [...sup.live.values()];
    if (!lives.length) return;
    let jobs: any[] = [];
    try {
      const out = await run(HELPER, ["stats", ...lives.map((l) => l.job)], { windowsHide: true });
      jobs = JSON.parse(out.stdout.trim() || "[]");
    } catch {
      return;
    }
    let gpu = new Map<number, number>();
    if (gpuOk) {
      try {
        const g = await run("nvidia-smi", ["--query-compute-apps=pid,used_memory", "--format=csv,noheader,nounits"],
          { windowsHide: true, timeout: 4000 });
        for (const line of g.stdout.split(/\r?\n/)) {
          const [pid, mb] = line.split(",").map((s) => Number(s.trim()));
          if (pid) gpu.set(pid, (gpu.get(pid) ?? 0) + mb * 1024 * 1024);
        }
      } catch {
        gpuOk = false;                       // no NVIDIA driver: stop asking
      }
    }
    const read: Sample[] = [];
    for (const j of jobs) {
      const l = lives.find((x) => x.job === j.job);
      if (!l || j.gone) continue;
      const prev = lastCpu.get(l.runId);
      const t = Date.now();
      const pct = prev ? ((j.cpu_ms - prev.ms) / (t - prev.at)) * 100 : null;
      lastCpu.set(l.runId, { ms: j.cpu_ms, at: t });
      const g = (j.pids as number[]).reduce((s, p) => s + (gpu.get(p) ?? 0), 0);
      read.push({ runId: l.runId, cpuMs: j.cpu_ms, cpuPct: pct === null ? null : Math.round(pct * 10) / 10, mem: j.mem, procs: j.procs, gpuMem: gpuOk ? g : null });
    }
    store.addSamples(read);
    // the runs that ended: their last CPU reading is no longer needed (the map grew forever)
    const liveIds = new Set(lives.map((l) => l.runId));
    for (const id of lastCpu.keys()) if (!liveIds.has(id)) lastCpu.delete(id);
  };
  // a sample the database refuses (G: busy or failing) is skipped, not fatal
  return setInterval(() => tick().catch((e) => noteProblem("sampler", e)), EVERY_MS);
}
