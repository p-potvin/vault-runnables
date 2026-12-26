// The runner's API: 127.0.0.1 only, every request carries the token (paths.ts). The tray app is its only client.
import { createReadStream, existsSync, statSync } from "node:fs";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { createServer, IncomingMessage, ServerResponse } from "node:http";

import { Alert, bus, LogLine } from "./bus";
import type { Runnable, Store, Trigger } from "./db";
import { apply, Candidate, scan } from "./importer";
import { commandLines, isNoise, listening } from "./ports";
import { HELPER, noteProblem } from "./paths";
import { describe } from "./schedule";
import { refreshNext } from "./scheduler";
import { readServerLog } from "./server-log";
import { Supervisor } from "./supervisor";

type Handler = (m: RegExpMatchArray, q: URLSearchParams, body: any) => Promise<unknown> | unknown;

class HttpError extends Error { constructor(public status: number, msg: string) { super(msg); } }

function readBody(req: IncomingMessage): Promise<any> {
  return new Promise((res, rej) => {
    let s = "";
    req.on("data", (c) => { s += c; if (s.length > 2_000_000) rej(new HttpError(413, "body too large")); });
    req.on("end", () => { try { res(s ? JSON.parse(s) : {}); } catch { rej(new HttpError(400, "invalid JSON")); } });
    req.on("error", rej);
  });
}

async function readLog(path: string, tail: number): Promise<Array<{ ts: string; stream: string; text: string }>> {
  if (!path || !existsSync(path)) return [];
  const size = statSync(path).size;
  const start = Math.max(0, size - tail * 400);         // ~400 bytes a line is generous
  const text: string = await new Promise((res, rej) => {
    let s = "";
    createReadStream(path, { start, encoding: "utf8" }).on("data", (c) => (s += c)).on("end", () => res(s)).on("error", rej);
  });
  const lines = text.split("\n");
  if (start > 0) lines.shift();                          // a partial first line
  return lines.filter(Boolean).slice(-tail).map((l) => {
    const [ts, stream, ...rest] = l.split("\t");
    return { ts, stream, text: rest.join("\t") };
  });
}

function validate(b: any): Partial<Runnable> & { name: string; script: string } {
  const name = String(b.name ?? "").trim();
  const script = String(b.script ?? "").trim();
  if (!name) throw new HttpError(400, "a name is required");
  if (!script) throw new HttpError(400, "a script is required");
  const port = b.port === null || b.port === "" || b.port === undefined ? null : Number(b.port);
  if (port !== null && (!Number.isInteger(port) || port < 1 || port > 65535)) throw new HttpError(400, "port must be 1-65535");
  if (b.kind && !["server", "job"].includes(b.kind)) throw new HttpError(400, "kind is server or job");
  if (b.log_files !== undefined && !(Array.isArray(b.log_files) && b.log_files.every((x: unknown) => typeof x === "string"))) {
    throw new HttpError(400, "log_files is a list of paths");
  }
  return { ...b, name, script, port, log_files: b.log_files?.map((x: string) => x.trim()).filter(Boolean) };
}

function triggerInput(list: any[]): Array<Omit<Trigger, "id" | "runnable_id" | "last_fired_at">> {
  return (list ?? []).map((t) => {
    if (!["manual", "login", "datetime"].includes(t.type)) throw new HttpError(400, `unknown trigger ${t.type}`);
    if (t.type === "datetime" && !t.start_at) throw new HttpError(400, "a date-time trigger needs a start");
    return { type: t.type, start_at: t.type === "datetime" ? new Date(t.start_at).toISOString() : null,
      repeat: t.repeat ?? "none", every: Math.max(1, Number(t.every ?? 1)), days: Number(t.days ?? 0),
      enabled: t.enabled !== false, next_at: null };
  });
}

export function startApi(store: Store, sup: Supervisor, token: string, host: string, port: number) {
  const state = async () => {
    const last = store.lastRuns();
    const ports = await listening();
    const trigs = store.triggers();
    return store.runnables().map((r) => {
      const live = sup.liveInfo(r.id);
      const t = trigs.filter((x) => x.runnable_id === r.id);
      const next = t.map((x) => x.next_at).filter(Boolean).sort()[0] ?? null;
      return {
        ...r, status: sup.status(r.id), live, last_run: last.get(r.id) ?? null,
        triggers: t.map((x) => ({ ...x, label: describe(x) })), next_at: next,
        port_listening: r.port ? ports.some((p) => p.port === r.port) : null,
      };
    });
  };

  const jobOwners = async (): Promise<Map<number, string>> => {
    const lives = [...sup.live.entries()];
    const owners = new Map<number, string>([[process.pid, "Runnables (this runner)"]]);
    if (!lives.length) return owners;
    try {
      const out = await promisify(execFile)(HELPER, ["stats", ...lives.map(([, l]) => l.job)], { windowsHide: true });
      for (const j of JSON.parse(out.stdout.trim() || "[]")) {
        const id = lives.find(([, l]) => l.job === j.job)?.[0];
        const name = id === undefined ? undefined : store.runnable(id)?.name;
        if (name) for (const pid of j.pids ?? []) owners.set(pid, name);
      }
    } catch { /* the helper is busy or gone: fall back to declared ports */ }
    return owners;
  };

  const portConflicts = async (port: number, exceptId?: number) => {
    const declared = store.runnables().filter((r) => r.port === port && r.id !== exceptId)
      .map((r) => ({ kind: "runnable", name: r.name, id: r.id }));
    const live = (await listening(0)).filter((p) => p.port === port)
      .map((p) => ({ kind: "listening", name: p.process, pid: p.pid, address: p.address, proto: p.proto }));
    return { port, free: !declared.length && !live.length, declared, live };
  };

  const routes: Array<[string, RegExp, Handler]> = [
    ["GET", /^\/api\/health$/, () => ({ ok: true, pid: process.pid, running: sup.live.size })],
    ["GET", /^\/api\/state$/, () => state()],
    ["POST", /^\/api\/runnables$/, async (_m, _q, b) => {
      const v = validate(b);
      if (store.runnables(true).some((r) => r.name.toLowerCase() === v.name.toLowerCase())) throw new HttpError(409, "that name exists");
      const id = store.saveRunnable(v);
      store.setTriggers(id, triggerInput(b.triggers ?? [{ type: "manual" }]));
      refreshNext(store, id);
      bus.state();
      return { id };
    }],
    ["PUT", /^\/api\/runnables\/(\d+)$/, async (m, _q, b) => {
      const id = Number(m[1]);
      if (!store.runnable(id)) throw new HttpError(404, "no such runnable");
      const v = validate(b);
      if (store.runnables(true).some((r) => r.id !== id && r.name.toLowerCase() === v.name.toLowerCase())) throw new HttpError(409, "that name exists");
      store.saveRunnable(v, id);
      sup.reset(id);
      if (b.triggers) { store.setTriggers(id, triggerInput(b.triggers)); refreshNext(store, id); }
      bus.state();
      return { id };
    }],
    ["PUT", /^\/api\/runnables\/(\d+)\/triggers$/, async (m, _q, b) => {
      const id = Number(m[1]);
      store.setTriggers(id, triggerInput(b.triggers));
      refreshNext(store, id);
      bus.state();
      return { id };
    }],
    ["POST", /^\/api\/runnables\/(\d+)\/archive$/, async (m, _q, b) => {
      const id = Number(m[1]);
      const r = store.runnable(id);
      if (!r) throw new HttpError(404, "no such runnable");
      const archived = b.archived !== false;
      await sup.stop(id);
      store.archive(id, archived);
      if (!archived) {
        // its schedule moved on while it was archived: no "missed" start for the time it spent there
        refreshNext(store, id);
        store.event("restored", `${r.name} restored from the archive`, id);
      }
      bus.state();
      return { id, archived };
    }],
    // the archive: runnables set aside with their runs and logs kept, for the Archived view to restore
    ["GET", /^\/api\/archived$/, () => {
      const last = store.lastRuns();
      return store.runnables(true).filter((r) => r.archived)
        .map((r) => ({ ...r, last_run: last.get(r.id) ?? null }));
    }],
    ["POST", /^\/api\/runnables\/(\d+)\/enabled$/, async (m, _q, b) => {
      const id = Number(m[1]);
      if (!store.runnable(id)) throw new HttpError(404, "no such runnable");
      await sup.setEnabled(id, b.enabled !== false);
      store.event(b.enabled !== false ? "enabled" : "disabled", `${store.runnable(id)!.name} ${b.enabled !== false ? "enabled" : "disabled"}`, id);
      bus.state();
      return { id, enabled: b.enabled !== false };
    }],
    ["DELETE", /^\/api\/runnables\/(\d+)$/, async (m) => {
      const id = Number(m[1]);
      const r = store.runnable(id);
      if (!r) throw new HttpError(404, "no such runnable");
      await sup.stop(id);
      for (const other of store.runnables(true)) {           // nothing may keep depending on it
        if (other.depends_on.includes(id)) store.saveRunnable({ ...other, depends_on: other.depends_on.filter((x) => x !== id) }, other.id);
      }
      store.deleteRunnable(id);
      store.event("deleted", `${r.name} deleted (its log files stay on disk)`);
      bus.state();
      return { id, deleted: true };
    }],
    ["POST", /^\/api\/runnables\/bulk$/, async (_m, _q, b) => {
      const ids: number[] = (b.ids ?? []).map(Number).filter((x: number) => store.runnable(x));
      for (const id of ids) {
        if (typeof b.category === "string") store.setCategory(id, b.category);
        if (typeof b.enabled === "boolean") await sup.setEnabled(id, b.enabled);
      }
      bus.state();
      return { updated: ids.length };
    }],
    ["POST", /^\/api\/runnables\/(\d+)\/start$/, (m) => sup.start(Number(m[1]), "manual")],
    ["POST", /^\/api\/runnables\/(\d+)\/stop$/, async (m) => ({ ok: await sup.stop(Number(m[1])) })],
    ["POST", /^\/api\/runnables\/(\d+)\/restart$/, async (m) => { await sup.stop(Number(m[1])); return sup.start(Number(m[1]), "manual"); }],
    ["GET", /^\/api\/runs$/, (_m, q) => store.runs({ runnableId: Number(q.get("runnable")) || undefined,
      limit: Math.min(Number(q.get("limit")) || 100, 1000), before: Number(q.get("before")) || undefined })],
    ["GET", /^\/api\/runs\/(\d+)\/log$/, async (m, q) => {
      const run = store.run(Number(m[1]));
      if (!run) throw new HttpError(404, "no such run");
      return { run, lines: await readLog(run.log_path, Math.min(Number(q.get("tail")) || 2000, 50_000)) };
    }],
    // a server's own log files: ?file= one of them (none: the newest), ?at= and ?from= what is already shown
    ["GET", /^\/api\/runnables\/(\d+)\/server-log$/, (m, q) => {
      const r = store.runnable(Number(m[1]));
      if (!r) throw new HttpError(404, "no such runnable");
      return readServerLog(r.log_files, { pick: q.get("file") || undefined, at: q.get("at") || undefined,
        from: Number(q.get("from")) || 0, tail: Math.min(Number(q.get("tail")) || 5000, 50_000) });
    }],
    ["GET", /^\/api\/runs\/(\d+)\/samples$/, (m) => store.samples(Number(m[1]))],
    ["GET", /^\/api\/ports$/, async (_m, q) => {
      // a listener belongs to a runnable when its process is in that run's job (servers rarely declare their port)
      const rows = await listening(0);
      const rs = store.runnables();
      const owners = await jobOwners();
      const all = q.get("all") === "1";
      const named = rows.map((p) => ({ ...p, runnable: owners.get(p.pid) ?? rs.find((r) => r.port === p.port)?.name ?? null }));
      const shown = named.filter((p) => all || !isNoise(p, !!p.runnable));
      const cmds = await commandLines(shown.map((p) => p.pid));
      return {
        listening: shown.map((p) => ({ ...p, command: cmds.get(p.pid) ?? "" })),
        hidden: named.length - shown.length,
        declared_idle: rs.filter((r) => r.port && !rows.some((p) => p.port === r.port)).map((r) => ({ port: r.port, runnable: r.name })),
      };
    }],
    ["GET", /^\/api\/ports\/check$/, (_m, q) => portConflicts(Number(q.get("port")), Number(q.get("except")) || undefined)],
    ["GET", /^\/api\/schedule$/, () => store.triggers().filter((t) => t.next_at)
      .map((t) => {
        const r = store.runnable(t.runnable_id);
        return { ...t, label: describe(t), runnable: r?.name, enabled: !!r?.enabled && !!t.enabled };
      })
      .filter((t) => t.runnable).sort((a, b) => a.next_at!.localeCompare(b.next_at!))],
    ["GET", /^\/api\/events$/, (_m, q) => store.events(Number(q.get("limit")) || 200)],
    ["GET", /^\/api\/stats\/outcomes$/, (_m, q) => {
      const days = Number(q.get("days")) || 30;
      const id = Number(q.get("runnable")) || null;
      return store.db.prepare(`SELECT substr(started_at, 1, 10) day, outcome, count(*) n FROM runs
        WHERE started_at >= date('now', ?) ${id ? "AND runnable_id = ?" : ""} GROUP BY day, outcome ORDER BY day`)
        .all(`-${days} days`, ...(id ? [id] : []));
    }],
    ["GET", /^\/api\/stats\/runnables$/, (_m, q) => {
      const days = Number(q.get("days")) || 30;
      const rows = store.db.prepare(`SELECT runnable_id, outcome, (julianday(coalesce(ended_at, ?)) - julianday(started_at)) * 86400 dur,
        cpu_ms, peak_mem FROM runs WHERE started_at >= date('now', ?) AND outcome != 'skipped'`).all(new Date().toISOString(), `-${days} days`) as any[];
      const samples = store.db.prepare(`SELECT r.runnable_id, avg(s.cpu_pct) cpu, max(s.mem) mem, max(s.gpu_mem) gpu FROM samples s
        JOIN runs r ON r.id = s.run_id WHERE s.ts >= date('now', ?) GROUP BY r.runnable_id`).all(`-${days} days`) as any[];
      const lastOk = store.db.prepare(`SELECT runnable_id, max(ended_at) t FROM runs WHERE outcome = 'ok' GROUP BY runnable_id`).all() as any[];
      return store.runnables().map((r) => {
        const mine = rows.filter((x) => x.runnable_id === r.id);
        const d = mine.map((x) => x.dur).sort((a, b) => a - b);
        const pick = (p: number) => (d.length ? d[Math.min(d.length - 1, Math.floor(p * d.length))] : null);
        const s = samples.find((x) => x.runnable_id === r.id);
        const by = (o: string) => mine.filter((x) => x.outcome === o).length;
        return {
          id: r.id, name: r.name, project: r.project, category: r.category, kind: r.kind, runs: mine.length,
          ok: by("ok"), failed: by("failed"), crashed: by("crashed"), killed: by("killed"), timeout: by("timeout"),
          success_rate: mine.length ? by("ok") / mine.filter((x) => x.outcome !== "running").length || 0 : null,
          median_s: pick(0.5), p95_s: pick(0.95), uptime_s: r.kind === "server" ? d.reduce((a, b) => a + b, 0) : null,
          restarts: (store.db.prepare(`SELECT count(*) n FROM runs WHERE runnable_id = ? AND trigger = 'restart' AND started_at >= date('now', ?)`)
            .get(r.id, `-${days} days`) as any).n as number,
          avg_cpu_pct: s?.cpu ?? null, peak_mem: s?.mem ?? null, peak_gpu_mem: s?.gpu ?? null,
          last_ok: lastOk.find((x) => x.runnable_id === r.id)?.t ?? null,
        };
      });
    }],
    ["GET", /^\/api\/stats\/failures$/, async (_m, q) => {
      // one timeline, newest first, a page at a time (operator, Thu 03 Dec 2026: 30, then 30 more on scroll)
      const limit = Math.min(200, Number(q.get("limit")) || 30);
      const offset = Math.max(0, Number(q.get("offset")) || 0);
      const page = store.db.prepare(`SELECT * FROM (
          SELECT 'run' type, id, started_at ts FROM runs WHERE outcome IN ('failed','crashed','timeout')
          UNION ALL SELECT 'event' type, id, ts FROM events WHERE kind IN ('crash-loop','missed'))
        ORDER BY ts DESC, id DESC LIMIT ? OFFSET ?`).all(limit + 1, offset) as Array<{ type: string; id: number }>;
      const more = page.length > limit;
      const items: any[] = [];
      for (const p of page.slice(0, limit)) {
        if (p.type === "run") {
          const r = store.db.prepare(`SELECT r.*, n.name FROM runs r JOIN runnables n ON n.id = r.runnable_id WHERE r.id = ?`).get(p.id) as any;
          if (!r) continue;
          r.tail = (await readLog(r.log_path, 8)).map((l) => l.text);
          items.push({ type: "run", ...r });
        } else {
          const e = store.db.prepare(`SELECT e.*, n.name FROM events e LEFT JOIN runnables n ON n.id = e.runnable_id WHERE e.id = ?`).get(p.id) as any;
          if (e) items.push({ type: "event", ...e });
        }
      }
      return { items, more };
    }],
    ["GET", /^\/api\/import$/, () => scan(store)],
    ["POST", /^\/api\/import$/, async (_m, _q, b) => {
      const all = await scan(store);
      const picked = all.filter((c: Candidate) => (b.paths ?? []).includes(c.path) && !c.exists);
      const res = await apply(store, picked);
      store.meta("imported_at", new Date().toISOString());
      bus.state();
      return res;
    }],
  ];

  const server = createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json; charset=utf-8" });
      res.end(JSON.stringify(body));
    };
    try {
      if (req.headers["x-runnables-token"] !== token) throw new HttpError(401, "token required");
      const url = new URL(req.url ?? "/", `http://${host}`);
      if (req.method === "GET" && url.pathname === "/api/stream") return stream(res);
      for (const [method, re, h] of routes) {
        const m = url.pathname.match(re);
        if (m && method === req.method) {
          const body = method === "GET" ? {} : await readBody(req);
          return send(200, await h(m, url.searchParams, body));
        }
      }
      throw new HttpError(404, "no such route");
    } catch (e: any) {
      send(e instanceof HttpError ? e.status : 500, { error: String(e?.message ?? e) });
    }
  });

  // one server-sent-events stream: state changes (debounced), log lines, alerts
  function stream(res: ServerResponse) {
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
    let pending: NodeJS.Timeout | null = null;
    const onState = () => {
      if (pending) return;
      pending = setTimeout(async () => { pending = null; res.write(`event: state\ndata: ${JSON.stringify(await state())}\n\n`); }, 150);
    };
    const onLog = (l: LogLine) => res.write(`event: log\ndata: ${JSON.stringify(l)}\n\n`);
    const onAlert = (a: Alert) => res.write(`event: alert\ndata: ${JSON.stringify(a)}\n\n`);
    const ping = setInterval(() => res.write(": ping\n\n"), 15_000);
    bus.on("state", onState); bus.on("log", onLog); bus.on("alert", onAlert);
    onState();
    res.on("close", () => { clearInterval(ping); bus.off("state", onState); bus.off("log", onLog); bus.off("alert", onAlert); });
  }

  // a server's uptime and the port dots change without events: refresh listeners every 10 s
  setInterval(() => { try { bus.state(); } catch (e) { noteProblem("state broadcast", e); } }, 10_000);
  // Keep idle sockets open longer than the app's fetch pool keeps them (undici: 4 s), so the runner is never the one
  // closing a socket the app is about to reuse (the ECONNRESET of THOUGHTS 14-Dec).
  server.keepAliveTimeout = 65_000;
  server.headersTimeout = 66_000;
  server.listen(port, host);
  return server;
}
