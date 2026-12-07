// Fires date-time triggers. A trigger whose time passed while the runner was down runs once on start (like Task
// Scheduler's "run as soon as possible after a missed start") and is recorded as missed.
import { bus } from "./bus";
import { now, Store } from "./db";
import { noteProblem } from "./paths";
import { nextFire } from "./schedule";
import { Supervisor } from "./supervisor";

const TICK_MS = 10_000;
const LATE_MS = 120_000;          // later than this = the runner was not there: a missed start

export function startScheduler(store: Store, sup: Supervisor): NodeJS.Timeout {
  const tick = () => {
    const t = new Date();
    for (const trig of store.triggers()) {
      if (trig.type !== "datetime" || !trig.enabled) continue;
      const r = store.runnable(trig.runnable_id);
      if (!r || r.archived) continue;
      if (!trig.next_at) {
        const base = trig.last_fired_at ? new Date(trig.last_fired_at) : new Date(t.getTime() - 1);
        const n = nextFire(trig, base);
        store.setNext(trig.id, n ? n.toISOString() : null);
        if (!n || n > t) continue;
        trig.next_at = n.toISOString();
      }
      const due = new Date(trig.next_at);
      if (due > t) continue;
      if (!r.enabled) {                 // disabled: the schedule moves on without firing (no "missed" when re-enabled)
        const n = nextFire(trig, t);
        store.setNext(trig.id, n ? n.toISOString() : null);
        continue;
      }
      if (t.getTime() - due.getTime() > LATE_MS) {
        const msg = `${r.name}: the start of ${due.toLocaleString()} was missed (runner not running); run now`;
        store.event("missed", msg, r.id);
        bus.alert({ runnableId: r.id, name: r.name, kind: "missed", message: msg });
      }
      const n = nextFire(trig, t);
      store.markFired(trig.id, now(), n ? n.toISOString() : null);
      void sup.start(r.id, "schedule");
    }
  };
  // a tick that throws (the database on G: refusing a write) is noted and tried again 10 s later, not fatal
  const safeTick = () => { try { tick(); } catch (e) { noteProblem("scheduler", e); } };
  safeTick();
  return setInterval(safeTick, TICK_MS);
}

/** Recompute next_at for one runnable's triggers (after an edit). */
export function refreshNext(store: Store, runnableId: number): void {
  const t = new Date();
  for (const trig of store.triggers(runnableId)) {
    if (trig.type !== "datetime") continue;
    const n = nextFire(trig, t);
    store.setNext(trig.id, n ? n.toISOString() : null);
  }
}
