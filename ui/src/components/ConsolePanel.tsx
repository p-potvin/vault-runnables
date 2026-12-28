// The console: the selected runnable's log, live while it runs. Resizable, collapsible, a run picker for earlier
// runs, search, follow (auto-scroll that pauses when you scroll up), copy, open the log file. For a server that writes
// its own log files, a switch shows those instead of what the runner captured.
import { useCallback, useEffect, useRef, useState } from "react";

import { Led } from "@vwsq/react";
import { IconChevronDown, IconChevronUp, IconCopy, IconFileText, IconPlay, IconSearch, IconStop } from "@vwsq/react";

import { api, bridge, fmtShort, LogLine, OUTCOME_SIGNAL, Run, Runnable, ServerLog } from "../api";

const H_KEY = "rn.console.h";
const SOURCE_KEY = "rn.console.source";
const SERVER_LOG_MS = 2000;
const fileName = (p: string) => p.split(/[\\/]/).pop() ?? p;
const localTime = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toTimeString().slice(0, 8); };
const MAX_LINES = 20_000;
type Line = { ts: string; stream: string; text: string };

/** A server's own log, read again every two seconds while it is on screen. `pick` null follows the newest file. */
function useServerLog(id: number | null, pick: string | null) {
  const [log, setLog] = useState<{ files: ServerLog["files"]; path: string | null; lines: Line[]; partial: string; error: string | null }>(
    { files: [], path: null, lines: [], partial: "", error: null });
  useEffect(() => {
    setLog({ files: [], path: null, lines: [], partial: "", error: null });
    if (id === null) return;
    let gone = false;
    let timer = 0;
    let at = "";
    let from = 0;
    const read = async () => {
      try {
        const q = new URLSearchParams({ file: pick ?? "", at, from: String(from) });
        const r = await api.get<ServerLog>(`/runnables/${id}/server-log?${q}`);
        if (gone) return;
        at = r.path ?? "";
        from = r.next;
        const fresh = r.lines.map((text) => ({ ts: "", stream: "O", text }));
        setLog((was) => {
          const lines = r.reset ? fresh : fresh.length ? [...was.lines, ...fresh] : was.lines;
          return { files: r.files, path: r.path, lines: lines.length > MAX_LINES ? lines.slice(-MAX_LINES / 2) : lines, partial: r.partial, error: null };
        });
      } catch (e: any) {
        if (!gone) setLog((was) => ({ ...was, error: e.message }));
      }
      if (!gone) timer = window.setTimeout(read, SERVER_LOG_MS);
    };
    void read();
    return () => { gone = true; window.clearTimeout(timer); };
  }, [id, pick]);
  return log;
}

/** `run`: the run picked in Recent; none: the live run, or the latest. */
export function ConsolePanel({ runnable, run: picked = null, onAct }: { runnable: Runnable | null; run?: number | null; onAct: (id: number, a: "start" | "stop") => void }) {
  const [height, setHeight] = useState(() => Number(localStorage.getItem(H_KEY)) || 280);
  const [collapsed, setCollapsed] = useState(false);
  const [runs, setRuns] = useState<Run[]>([]);
  const [runId, setRunId] = useState<number | null>(null);
  const [runLines, setLines] = useState<Line[]>([]);
  const [source, setSource] = useState<"console" | "server">(() => (localStorage.getItem(SOURCE_KEY) === "console" ? "console" : "server"));
  const [file, setFile] = useState<string | null>(null);
  const [follow, setFollow] = useState(true);
  const [q, setQ] = useState("");
  const body = useRef<HTMLPreElement>(null);
  const liveRunId = runnable?.live?.runId ?? null;
  const viewingLive = runId !== null && runId === liveRunId;
  const hasServerLog = runnable?.kind === "server" && runnable.log_files.length > 0;
  const onServerLog = hasServerLog && source === "server";
  const server = useServerLog(onServerLog && !collapsed ? runnable.id : null, file);
  const lines = onServerLog ? server.partial ? [...server.lines, { ts: "", stream: "O", text: server.partial }] : server.lines : runLines;
  const show = (s: "console" | "server") => { setSource(s); setFollow(true); localStorage.setItem(SOURCE_KEY, s); };

  useEffect(() => { setFile(null); }, [runnable?.id]);
  // one run was asked for: what it printed, not the log file its runs share
  useEffect(() => { setSource(picked === null && localStorage.getItem(SOURCE_KEY) !== "console" ? "server" : "console"); }, [picked]);

  // the runnable's runs; jump to the live run (or the latest) when the selection or the live run changes
  useEffect(() => {
    if (!runnable) { setRuns([]); setRunId(null); setLines([]); return; }
    let gone = false;
    api.get<Run[]>(`/runs?runnable=${runnable.id}&limit=${picked === null ? 50 : 300}`).then((rs) => {
      if (gone) return;
      setRuns(rs);
      setRunId(picked ?? liveRunId ?? rs[0]?.id ?? null);
    }).catch(() => undefined);
    return () => { gone = true; };
  }, [runnable?.id, liveRunId, picked]);

  useEffect(() => {
    if (runId === null) { setLines([]); return; }
    let gone = false;
    api.get<{ lines: Line[] }>(`/runs/${runId}/log?tail=5000`).then((r) => { if (!gone) setLines(r.lines); }).catch(() => setLines([]));
    return () => { gone = true; };
  }, [runId]);

  useEffect(() => bridge.on("log", (l: LogLine) => {
    if (l.runId !== runId) return;
    setLines((prev) => {
      const next = prev.length >= MAX_LINES ? prev.slice(-MAX_LINES / 2) : prev.slice();
      next.push({ ts: l.ts, stream: l.stream, text: l.text });
      return next;
    });
  }), [runId]);

  useEffect(() => {
    if (follow && body.current) body.current.scrollTop = body.current.scrollHeight;
  }, [lines, follow]);

  const onScroll = () => {
    const el = body.current;
    if (!el) return;
    const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 24;
    if (atEnd !== follow) setFollow(atEnd);
  };

  const drag = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    const y0 = e.clientY;
    const h0 = height;
    const move = (m: MouseEvent) => setHeight(Math.min(Math.max(h0 + (y0 - m.clientY), 120), window.innerHeight - 160));
    const up = () => {
      window.removeEventListener("mousemove", move);
      window.removeEventListener("mouseup", up);
      setHeight((h) => { localStorage.setItem(H_KEY, String(h)); return h; });
    };
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }, [height]);

  const shown = q ? lines.filter((l) => l.text.toLowerCase().includes(q.toLowerCase())) : lines;
  const run = runs.find((r) => r.id === runId);
  const logPath = onServerLog ? server.path : run?.log_path;

  return (
    <section className={`rn-console vwsq-console-shell ${collapsed ? "rn-console--collapsed" : ""}`} style={{ height: collapsed ? 36 : height }}>
      {!collapsed && <div className="rn-console__grip" onMouseDown={drag} title="Drag to resize" />}
      <div className="rn-console__head">
        {runnable ? <>
          <Led signal={viewingLive ? "sync" : run ? OUTCOME_SIGNAL[run.outcome] : "idle"} live={viewingLive} />
          <span className="rn-console__name">{runnable.name}</span>
          {runnable.kind === "server" && (
            <span className="rn-console__switch" role="group" aria-label="Which log">
              <button className={`rn-console__btn ${onServerLog ? "" : "rn-console__btn--on"}`} aria-pressed={!onServerLog}
                title="What the runner captured, run by run" onClick={() => show("console")}>console</button>
              <button className={`rn-console__btn ${onServerLog ? "rn-console__btn--on" : ""}`} aria-pressed={onServerLog} disabled={!hasServerLog}
                title={hasServerLog ? "The log the server writes itself" : "No log file set for this server: add one under Edit, Server log files"}
                onClick={() => show("server")}>server log</button>
            </span>
          )}
          {onServerLog ? (
            <select className="rn-console__runs" value={file ?? ""} title={server.path ?? undefined} onChange={(e) => setFile(e.target.value || null)}>
              <option value="">{server.path ? `newest · ${fileName(file ? server.files[0]?.path ?? "" : server.path)}` : "newest"}</option>
              {server.files.map((f) => <option key={f.path} value={f.path}>{fileName(f.path)} · {fmtShort(f.modified)}</option>)}
            </select>
          ) : <select className="rn-console__runs" value={runId ?? ""} onChange={(e) => setRunId(Number(e.target.value))}>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>#{r.id} · {r.id === liveRunId ? "live" : r.outcome} · {fmtShort(r.started_at)} · {r.trigger}</option>
            ))}
          </select>}
          {runnable.status === "running"
            ? <button className="rn-console__btn" onClick={() => onAct(runnable.id, "stop")}><IconStop size={13} />Stop</button>
            : <button className="rn-console__btn" onClick={() => onAct(runnable.id, "start")}><IconPlay size={13} />Start</button>}
        </> : <span className="rn-console__name rn-console__name--dim">Select a runnable to see its log</span>}
        <span className="rn-console__spacer" />
        <label className="rn-console__search"><IconSearch size={13} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search log" /></label>
        <button className={`rn-console__btn ${follow ? "rn-console__btn--on" : ""}`} onClick={() => setFollow(!follow)}
          title="Scroll with new lines">follow</button>
        <button className="rn-console__btn" disabled={!lines.length} title="Copy the shown lines"
          onClick={() => void navigator.clipboard.writeText(shown.map((l) => l.text).join("\n"))}><IconCopy size={13} /></button>
        <button className="rn-console__btn" disabled={!logPath} title="Open the log file"
          onClick={() => logPath && void bridge.openPath(logPath)}><IconFileText size={13} /></button>
        <button className="rn-console__btn" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <IconChevronUp size={13} /> : <IconChevronDown size={13} />}</button>
      </div>
      {!collapsed && (
        <pre className="rn-console__body" ref={body} onScroll={onScroll}>
          {shown.map((l, i) => (
            <div key={i} className={`rn-log rn-log--${l.stream}`}>
              {l.ts && <span className="rn-log__ts">{localTime(l.ts)}</span>}{l.text || " "}
            </div>
          ))}
          {onServerLog && server.error && <div className="rn-log rn-log--E">{server.error}</div>}
          {onServerLog && !server.error && server.path && !lines.length && <div className="rn-log rn-log--S">This log is empty.</div>}
          {onServerLog && !server.error && !server.path && <div className="rn-log rn-log--S">
            No file yet at {runnable?.log_files.join(", ")}</div>}
          {!onServerLog && run?.note && <div className="rn-log rn-log--S"><span className="rn-log__ts">note</span>{run.note}</div>}
        </pre>
      )}
    </section>
  );
}
