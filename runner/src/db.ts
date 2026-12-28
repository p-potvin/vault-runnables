// The store: one SQLite file, written by the runner only. Nothing is ever deleted: runnables are archived, runs,
// samples and events are kept forever (operator, Sat 28 Nov 2026).
// node:sqlite is built into Node 22: no native module to rebuild.
import { DatabaseSync } from "node:sqlite";

export type Kind = "server" | "job";
export type TriggerType = "manual" | "login" | "datetime";
export type Repeat = "none" | "minutes" | "hourly" | "daily" | "weekly" | "monthly";
export type Outcome = "running" | "ok" | "failed" | "killed" | "timeout" | "crashed" | "skipped";

export interface Runnable {
  id: number;
  name: string;
  description: string;
  project: string;
  category: string;
  kind: Kind;
  script: string;
  args: string;
  cwd: string;                 // empty = the script's folder
  port: number | null;
  env: Record<string, string>;
  depends_on: number[];
  restart_delay_s: number;     // servers: wait before restarting after an exit
  crash_limit: number;         // servers: stop restarting after this many crashes in crash_window_s
  crash_window_s: number;
  timeout_s: number | null;    // jobs: kill after this long
  notify: boolean;             // Windows notification on failure
  log_files: string[];         // servers: the log files the server writes itself (server-log.ts)
  archived: boolean;
  enabled: boolean;            // disabled: triggers do not fire (Run now still works)
  source: string | null;       // where it was imported from (a Windows task path), if anywhere
  created_at: string;
  updated_at: string;
}

export interface Trigger {
  id: number;
  runnable_id: number;
  type: TriggerType;
  start_at: string | null;     // ISO local time, datetime triggers
  repeat: Repeat;
  every: number;               // minutes for "minutes", else the step (every 2 days...)
  days: number;                // weekly: bit 0 = Sunday ... bit 6 = Saturday
  enabled: boolean;
  next_at: string | null;
  last_fired_at: string | null;
}

export interface Run {
  id: number;
  runnable_id: number;
  trigger: string;
  started_at: string;
  ended_at: string | null;
  exit_code: number | null;
  outcome: Outcome;
  pid: number | null;
  log_path: string;
  log_bytes: number;
  cpu_ms: number | null;
  peak_mem: number | null;
  note: string | null;
}

const SCHEMA = `
CREATE TABLE IF NOT EXISTS runnables (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, description TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '',
  category TEXT NOT NULL DEFAULT 'General', kind TEXT NOT NULL DEFAULT 'job', script TEXT NOT NULL, args TEXT NOT NULL DEFAULT '',
  cwd TEXT NOT NULL DEFAULT '', port INTEGER, env TEXT NOT NULL DEFAULT '{}', depends_on TEXT NOT NULL DEFAULT '[]',
  restart_delay_s INTEGER NOT NULL DEFAULT 30, crash_limit INTEGER NOT NULL DEFAULT 5, crash_window_s INTEGER NOT NULL DEFAULT 600,
  timeout_s INTEGER, notify INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0, source TEXT,
  created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS triggers (
  id INTEGER PRIMARY KEY, runnable_id INTEGER NOT NULL REFERENCES runnables(id), type TEXT NOT NULL,
  start_at TEXT, repeat TEXT NOT NULL DEFAULT 'none', every INTEGER NOT NULL DEFAULT 1, days INTEGER NOT NULL DEFAULT 0,
  enabled INTEGER NOT NULL DEFAULT 1, next_at TEXT, last_fired_at TEXT);
CREATE TABLE IF NOT EXISTS runs (
  id INTEGER PRIMARY KEY, runnable_id INTEGER NOT NULL REFERENCES runnables(id), trigger TEXT NOT NULL,
  started_at TEXT NOT NULL, ended_at TEXT, exit_code INTEGER, outcome TEXT NOT NULL, pid INTEGER,
  log_path TEXT NOT NULL, log_bytes INTEGER NOT NULL DEFAULT 0, cpu_ms INTEGER, peak_mem INTEGER, note TEXT);
CREATE INDEX IF NOT EXISTS runs_by_runnable ON runs (runnable_id, started_at);
CREATE INDEX IF NOT EXISTS runs_by_start ON runs (started_at);
CREATE TABLE IF NOT EXISTS samples (
  run_id INTEGER NOT NULL REFERENCES runs(id), ts TEXT NOT NULL, cpu_ms INTEGER, cpu_pct REAL, mem INTEGER,
  procs INTEGER, gpu_mem INTEGER);
CREATE INDEX IF NOT EXISTS samples_by_run ON samples (run_id, ts);
CREATE TABLE IF NOT EXISTS usage_days (
  run_id INTEGER NOT NULL, day TEXT NOT NULL, cpu_n INTEGER NOT NULL, cpu_sum REAL NOT NULL, mem INTEGER, gpu_mem INTEGER,
  PRIMARY KEY (run_id, day)) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS events (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, runnable_id INTEGER, kind TEXT NOT NULL, message TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS events_by_ts ON events (ts);
CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT);
`;

export const now = (): string => new Date().toISOString();

export interface Sample { runId: number; cpuMs: number; cpuPct: number | null; mem: number; procs: number; gpuMem: number | null }

export class Store {
  readonly db: DatabaseSync;

  constructor(path: string) {
    this.db = new DatabaseSync(path);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;");
    this.db.exec(SCHEMA);
    // v0.2: a runnable can be disabled (its triggers stay, they just do not fire)
    const cols = (this.db.prepare("PRAGMA table_info(runnables)").all() as any[]).map((c) => c.name);
    if (!cols.includes("enabled")) this.db.exec("ALTER TABLE runnables ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1");
    // v0.8: the log files a server writes itself
    if (!cols.includes("log_files")) this.db.exec("ALTER TABLE runnables ADD COLUMN log_files TEXT NOT NULL DEFAULT '[]'");
  }

  // --- runnables ---

  private toRunnable(r: any): Runnable {
    return { ...r, env: JSON.parse(r.env || "{}"), depends_on: JSON.parse(r.depends_on || "[]"), log_files: JSON.parse(r.log_files || "[]"), notify: !!r.notify,
      archived: !!r.archived, enabled: r.enabled === undefined ? true : !!r.enabled };
  }

  setEnabled(id: number, enabled: boolean): void {
    this.db.prepare("UPDATE runnables SET enabled = ?, updated_at = ? WHERE id = ?").run(enabled ? 1 : 0, now(), id);
  }

  setCategory(id: number, category: string): void {
    this.db.prepare("UPDATE runnables SET category = ?, updated_at = ? WHERE id = ?").run(category.trim() || "General", now(), id);
  }

  /** Permanent: the runnable, its triggers, runs, samples and events. Its log files stay on disk. */
  deleteRunnable(id: number): void {
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM samples WHERE run_id IN (SELECT id FROM runs WHERE runnable_id = ?)").run(id);
      this.db.prepare("DELETE FROM usage_days WHERE run_id IN (SELECT id FROM runs WHERE runnable_id = ?)").run(id);
      this.db.prepare("DELETE FROM runs WHERE runnable_id = ?").run(id);
      this.db.prepare("DELETE FROM triggers WHERE runnable_id = ?").run(id);
      this.db.prepare("DELETE FROM events WHERE runnable_id = ?").run(id);
      this.db.prepare("DELETE FROM runnables WHERE id = ?").run(id);
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  runnables(includeArchived = false): Runnable[] {
    const rows = this.db.prepare(`SELECT * FROM runnables ${includeArchived ? "" : "WHERE archived = 0"} ORDER BY category, name`).all();
    return rows.map((r) => this.toRunnable(r));
  }

  runnable(id: number): Runnable | null {
    const r = this.db.prepare("SELECT * FROM runnables WHERE id = ?").get(id);
    return r ? this.toRunnable(r) : null;
  }

  saveRunnable(input: Partial<Runnable> & { name: string; script: string }, id?: number): number {
    const t = now();
    const v = {
      name: input.name.trim(), description: input.description ?? "", project: input.project ?? "",
      category: (input.category ?? "").trim() || "General", kind: input.kind ?? "job", script: input.script.trim(),
      args: input.args ?? "", cwd: input.cwd ?? "", port: input.port ?? null, env: JSON.stringify(input.env ?? {}),
      depends_on: JSON.stringify(input.depends_on ?? []), restart_delay_s: input.restart_delay_s ?? 30,
      crash_limit: input.crash_limit ?? 5, crash_window_s: input.crash_window_s ?? 600, timeout_s: input.timeout_s ?? null,
      notify: input.notify === false ? 0 : 1, source: input.source ?? null, log_files: JSON.stringify(input.log_files ?? []),
    };
    if (id) {
      this.db.prepare(`UPDATE runnables SET name=?, description=?, project=?, category=?, kind=?, script=?, args=?, cwd=?,
        port=?, env=?, depends_on=?, restart_delay_s=?, crash_limit=?, crash_window_s=?, timeout_s=?, notify=?, log_files=?, updated_at=?
        WHERE id=?`).run(v.name, v.description, v.project, v.category, v.kind, v.script, v.args, v.cwd, v.port, v.env,
        v.depends_on, v.restart_delay_s, v.crash_limit, v.crash_window_s, v.timeout_s, v.notify, v.log_files, t, id);
      return id;
    }
    const r = this.db.prepare(`INSERT INTO runnables (name, description, project, category, kind, script, args, cwd, port,
      env, depends_on, restart_delay_s, crash_limit, crash_window_s, timeout_s, notify, source, log_files, created_at, updated_at)
      VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`).run(v.name, v.description, v.project, v.category, v.kind, v.script,
      v.args, v.cwd, v.port, v.env, v.depends_on, v.restart_delay_s, v.crash_limit, v.crash_window_s, v.timeout_s, v.notify,
      v.source, v.log_files, t, t);
    return Number(r.lastInsertRowid);
  }

  archive(id: number, archived: boolean): void {
    this.db.prepare("UPDATE runnables SET archived = ?, updated_at = ? WHERE id = ?").run(archived ? 1 : 0, now(), id);
  }

  // --- triggers ---

  private toTrigger(r: any): Trigger {
    return { ...r, enabled: !!r.enabled };
  }

  triggers(runnableId?: number): Trigger[] {
    const rows = runnableId === undefined
      ? this.db.prepare("SELECT * FROM triggers").all()
      : this.db.prepare("SELECT * FROM triggers WHERE runnable_id = ?").all(runnableId);
    return rows.map((r) => this.toTrigger(r));
  }

  setTriggers(runnableId: number, list: Array<Omit<Trigger, "id" | "runnable_id" | "last_fired_at">>): void {
    const keep = this.db.prepare("SELECT type, start_at, last_fired_at FROM triggers WHERE runnable_id = ?").all(runnableId) as any[];
    this.db.exec("BEGIN");
    try {
      this.db.prepare("DELETE FROM triggers WHERE runnable_id = ?").run(runnableId);
      const ins = this.db.prepare(`INSERT INTO triggers (runnable_id, type, start_at, repeat, every, days, enabled, next_at,
        last_fired_at) VALUES (?,?,?,?,?,?,?,?,?)`);
      for (const t of list) {
        const prev = keep.find((k) => k.type === t.type && k.start_at === t.start_at);
        ins.run(runnableId, t.type, t.start_at, t.repeat, t.every, t.days, t.enabled ? 1 : 0, t.next_at,
          prev?.last_fired_at ?? null);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  markFired(triggerId: number, firedAt: string, nextAt: string | null): void {
    this.db.prepare("UPDATE triggers SET last_fired_at = ?, next_at = ? WHERE id = ?").run(firedAt, nextAt, triggerId);
  }

  setNext(triggerId: number, nextAt: string | null): void {
    this.db.prepare("UPDATE triggers SET next_at = ? WHERE id = ?").run(nextAt, triggerId);
  }

  // --- runs ---

  startRun(runnableId: number, trigger: string, logPath: string): number {
    const r = this.db.prepare(`INSERT INTO runs (runnable_id, trigger, started_at, outcome, log_path) VALUES (?,?,?,'running',?)`)
      .run(runnableId, trigger, now(), logPath);
    return Number(r.lastInsertRowid);
  }

  setPid(runId: number, pid: number): void {
    this.db.prepare("UPDATE runs SET pid = ? WHERE id = ?").run(pid, runId);
  }

  endRun(runId: number, outcome: Outcome, exitCode: number | null, logBytes: number, note?: string): void {
    const s = this.db.prepare("SELECT max(cpu_ms) cpu, max(mem) mem FROM samples WHERE run_id = ?").get(runId) as any;
    this.db.prepare(`UPDATE runs SET ended_at = ?, outcome = ?, exit_code = ?, log_bytes = ?, cpu_ms = coalesce(?, cpu_ms),
      peak_mem = coalesce(?, peak_mem), note = coalesce(?, note) WHERE id = ?`)
      .run(now(), outcome, exitCode, logBytes, s?.cpu ?? null, s?.mem ?? null, note ?? null, runId);
  }

  // runs the runner did not see end (it was stopped or crashed): their processes died with it. Returns their runnables.
  closeOrphans(): number[] {
    const ids = (this.db.prepare("SELECT DISTINCT runnable_id FROM runs WHERE outcome = 'running'").all() as any[]).map((r) => r.runnable_id as number);
    this.db.prepare(`UPDATE runs SET outcome = 'killed', ended_at = coalesce(ended_at, ?),
      note = 'runner stopped while it ran' WHERE outcome = 'running'`).run(now());
    return ids;
  }

  run(id: number): Run | null {
    return (this.db.prepare("SELECT * FROM runs WHERE id = ?").get(id) as unknown as Run) ?? null;
  }

  runs(opts: { runnableId?: number; limit?: number; before?: number } = {}): Run[] {
    const where: string[] = [];
    const args: any[] = [];
    if (opts.runnableId) { where.push("runnable_id = ?"); args.push(opts.runnableId); }
    if (opts.before) { where.push("id < ?"); args.push(opts.before); }
    const sql = `SELECT * FROM runs ${where.length ? "WHERE " + where.join(" AND ") : ""} ORDER BY id DESC LIMIT ?`;
    return this.db.prepare(sql).all(...args, opts.limit ?? 100) as unknown as Run[];
  }

  lastRuns(): Map<number, Run> {
    const rows = this.db.prepare(`SELECT r.* FROM runs r JOIN (SELECT runnable_id, max(id) id FROM runs GROUP BY runnable_id) l
      ON l.id = r.id`).all() as unknown as Run[];
    return new Map(rows.map((r) => [r.runnable_id, r]));
  }

  /** One reading of every live run, and each run's day in usage_days, together. */
  addSamples(list: Sample[], ts = now()): void {
    if (!list.length) return;
    const add = this.db.prepare("INSERT INTO samples (run_id, ts, cpu_ms, cpu_pct, mem, procs, gpu_mem) VALUES (?,?,?,?,?,?,?)");
    const day = this.db.prepare(`INSERT INTO usage_days (run_id, day, cpu_n, cpu_sum, mem, gpu_mem) VALUES (?,?,?,?,?,?)
      ON CONFLICT (run_id, day) DO UPDATE SET cpu_n = cpu_n + excluded.cpu_n, cpu_sum = cpu_sum + excluded.cpu_sum,
      mem = max(coalesce(mem, 0), excluded.mem), gpu_mem = coalesce(max(gpu_mem, excluded.gpu_mem), gpu_mem, excluded.gpu_mem)`);
    this.db.exec("BEGIN");
    try {
      for (const s of list) {
        add.run(s.runId, ts, s.cpuMs, s.cpuPct, s.mem, s.procs, s.gpuMem);
        day.run(s.runId, ts.slice(0, 10), s.cpuPct === null ? 0 : 1, s.cpuPct ?? 0, s.mem, s.gpuMem);
      }
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
  }

  /**
   * usage_days for the runs from before it existed (10 million samples: the statistics averaged them all at each look).
   * One day of one run a step, so the caller can leave room between steps; false when there is nothing left. A runner
   * stopped half-way goes on from the same run: a day is counted from its samples again, never added twice.
   */
  fillUsage(): boolean {
    const last = this.meta("usage_fill_to") ?? this.meta("usage_fill_to", String((this.db.prepare("SELECT max(id) id FROM runs").get() as any)?.id ?? 0));
    const from = Number(this.meta("usage_fill_run") ?? 0);
    const after = this.meta("usage_fill_day") ?? "";           // the day done last in that run
    const next = this.db.prepare("SELECT min(ts) ts FROM samples WHERE run_id = ? AND ts > ?").get(from, after && `${after}~`) as any;
    if (!next?.ts) {
      const run = this.db.prepare("SELECT min(id) id FROM runs WHERE id > ? AND id <= ?").get(from, Number(last)) as any;
      if (!run?.id) return false;
      this.meta("usage_fill_run", String(run.id));
      this.meta("usage_fill_day", "");
      return true;
    }
    const day = String(next.ts).slice(0, 10);
    this.db.prepare(`INSERT OR REPLACE INTO usage_days (run_id, day, cpu_n, cpu_sum, mem, gpu_mem)
      SELECT run_id, ?, count(cpu_pct), total(cpu_pct), max(mem), max(gpu_mem) FROM samples WHERE run_id = ? AND ts >= ? AND ts < ? GROUP BY run_id`)
      .run(day, from, day, `${day}~`);
    this.meta("usage_fill_day", day);
    return true;
  }

  /** Average CPU, peak memory and peak GPU memory of each runnable over the last days. */
  usage(days: number): Array<{ runnable_id: number; cpu: number | null; mem: number | null; gpu: number | null }> {
    return this.db.prepare(`SELECT r.runnable_id, sum(u.cpu_sum) / nullif(sum(u.cpu_n), 0) cpu, max(u.mem) mem, max(u.gpu_mem) gpu
      FROM usage_days u JOIN runs r ON r.id = u.run_id WHERE u.day >= date('now', ?) GROUP BY r.runnable_id`).all(`-${days} days`) as any[];
  }

  samples(runId: number): any[] {
    return this.db.prepare("SELECT ts, cpu_ms, cpu_pct, mem, procs, gpu_mem FROM samples WHERE run_id = ? ORDER BY ts").all(runId);
  }

  // --- events (crash loops, missed schedules, imports, ...) ---

  event(kind: string, message: string, runnableId: number | null = null): void {
    this.db.prepare("INSERT INTO events (ts, runnable_id, kind, message) VALUES (?,?,?,?)").run(now(), runnableId, kind, message);
  }

  events(limit = 200): any[] {
    return this.db.prepare("SELECT * FROM events ORDER BY id DESC LIMIT ?").all(limit);
  }

  meta(key: string, value?: string): string | null {
    if (value !== undefined) {
      this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value")
        .run(key, value);
      return value;
    }
    return ((this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as any)?.value as string) ?? null;
  }
}
