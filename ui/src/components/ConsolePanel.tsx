// The console: the selected runnable's log, live while it runs. Resizable, collapsible, a run picker for earlier
// runs, search, follow (auto-scroll that pauses when you scroll up), copy, open the log file.
import { useCallback, useEffect, useRef, useState } from "react";

import { Led } from "@vwsq/react";
import { IconChevronDown, IconChevronUp, IconCopy, IconFileText, IconPlay, IconSearch, IconStop } from "@vwsq/react";

import { api, bridge, fmtShort, LogLine, OUTCOME_SIGNAL, Run, Runnable } from "../api";

const H_KEY = "rn.console.h";
const localTime = (iso: string) => { const d = new Date(iso); return isNaN(d.getTime()) ? iso : d.toTimeString().slice(0, 8); };
const MAX_LINES = 20_000;
type Line = { ts: string; stream: string; text: string };

export function ConsolePanel({ runnable, onAct }: { runnable: Runnable | null; onAct: (id: number, a: "start" | "stop") => void }) {
  const [height, setHeight] = useState(() => Number(localStorage.getItem(H_KEY)) || 280);
  const [collapsed, setCollapsed] = useState(false);
  const [runs, setRuns] = useState<Run[]>([]);
  const [runId, setRunId] = useState<number | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [follow, setFollow] = useState(true);
  const [q, setQ] = useState("");
  const body = useRef<HTMLPreElement>(null);
  const liveRunId = runnable?.live?.runId ?? null;
  const viewingLive = runId !== null && runId === liveRunId;

  // the runnable's runs; jump to the live run (or the latest) when the selection or the live run changes
  useEffect(() => {
    if (!runnable) { setRuns([]); setRunId(null); setLines([]); return; }
    let gone = false;
    api.get<Run[]>(`/runs?runnable=${runnable.id}&limit=50`).then((rs) => {
      if (gone) return;
      setRuns(rs);
      setRunId(liveRunId ?? rs[0]?.id ?? null);
    }).catch(() => undefined);
    return () => { gone = true; };
  }, [runnable?.id, liveRunId]);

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

  return (
    <section className={`rn-console vwsq-console-shell ${collapsed ? "rn-console--collapsed" : ""}`} style={{ height: collapsed ? 36 : height }}>
      {!collapsed && <div className="rn-console__grip" onMouseDown={drag} title="Drag to resize" />}
      <div className="rn-console__head">
        {runnable ? <>
          <Led signal={viewingLive ? "sync" : run ? OUTCOME_SIGNAL[run.outcome] : "idle"} live={viewingLive} />
          <span className="rn-console__name">{runnable.name}</span>
          <select className="rn-console__runs" value={runId ?? ""} onChange={(e) => setRunId(Number(e.target.value))}>
            {runs.map((r) => (
              <option key={r.id} value={r.id}>#{r.id} · {r.id === liveRunId ? "live" : r.outcome} · {fmtShort(r.started_at)} · {r.trigger}</option>
            ))}
          </select>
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
        <button className="rn-console__btn" disabled={!run?.log_path} title="Open the log file"
          onClick={() => run && void bridge.openPath(run.log_path)}><IconFileText size={13} /></button>
        <button className="rn-console__btn" onClick={() => setCollapsed(!collapsed)} title={collapsed ? "Expand" : "Collapse"}>
          {collapsed ? <IconChevronUp size={13} /> : <IconChevronDown size={13} />}</button>
      </div>
      {!collapsed && (
        <pre className="rn-console__body" ref={body} onScroll={onScroll}>
          {shown.map((l, i) => (
            <div key={i} className={`rn-log rn-log--${l.stream}`}>
              <span className="rn-log__ts">{localTime(l.ts)}</span>{l.text || " "}
            </div>
          ))}
          {run?.note && <div className="rn-log rn-log--S"><span className="rn-log__ts">note</span>{run.note}</div>}
        </pre>
      )}
    </section>
  );
}
