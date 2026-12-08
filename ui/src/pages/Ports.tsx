// Ports in use on this PC, with their process, command line and the runnable whose job owns the process. OS and
// common-program listeners are hidden by default (operator, Thu 03 Dec 2026): what is left is VaultWares.
// A row is amber when its socket listens on every interface (0.0.0.0 / [::]): reachable from the LAN, not only from
// this PC or the tailnet. Mon 07 Dec 2026: one line per row, the header sorts (click) and resizes (drag an edge).
import { useEffect, useMemo, useRef, useState } from "react";

import { Button, IconCopy, IconRefresh, IconSearch, Modal } from "@vwsq/react";

import { api } from "../api";

interface Row { proto: string; address: string; port: number; pid: number; process: string; scope: string; runnable: string | null; command: string }
interface Data { listening: Row[]; hidden: number; declared_idle: Array<{ port: number; runnable: string }> }

type Key = "port" | "proto" | "address" | "scope" | "process" | "pid" | "runnable" | "command";
const COLS: Array<{ key: Key; label: string; width: number }> = [
  { key: "port", label: "Port", width: 76 }, { key: "proto", label: "Proto", width: 64 },
  { key: "address", label: "Address", width: 140 }, { key: "scope", label: "Reach", width: 130 },
  { key: "process", label: "Process", width: 160 }, { key: "pid", label: "PID", width: 76 },
  { key: "runnable", label: "Runnable", width: 210 }, { key: "command", label: "Command line", width: 0 },
];
const WIDTH_KEY = "rn.ports.widths";
const SORT_KEY = "rn.ports.sort";
const NUMERIC = new Set<Key>(["port", "pid"]);

function loadJson<T>(k: string, fallback: T): T {
  try { return { ...fallback, ...JSON.parse(localStorage.getItem(k) ?? "{}") }; } catch { return fallback; }
}

export function Ports() {
  const [data, setData] = useState<Data | null>(null);
  const [q, setQ] = useState("");
  const [tcpOnly, setTcpOnly] = useState(true);
  const [all, setAll] = useState(false);
  const [cmd, setCmd] = useState<Row | null>(null);
  const load = () => api.get<Data>(`/ports${all ? "?all=1" : ""}`).then(setData).catch(() => undefined);
  useEffect(() => { void load(); }, [all]);
  const [sort, setSort] = useState<{ key: Key; dir: 1 | -1 }>(() => loadJson(SORT_KEY, { key: "port" as Key, dir: 1 as 1 | -1 }));
  const [widths, setWidths] = useState<Record<string, number>>(() => loadJson(WIDTH_KEY, Object.fromEntries(COLS.map((c) => [c.key, c.width]))));
  const drag = useRef<{ key: Key; x: number; w: number } | null>(null);
  const rows = useMemo(() => {
    const f = (data?.listening ?? []).filter((r) => (!tcpOnly || r.proto === "TCP")
      && (!q || `${r.port} ${r.process} ${r.runnable ?? ""} ${r.address} ${r.command}`.toLowerCase().includes(q.toLowerCase())));
    const k = sort.key;
    return [...f].sort((a, b) => {
      const c = NUMERIC.has(k) ? (a[k] as number) - (b[k] as number)
        : String(a[k] ?? "").localeCompare(String(b[k] ?? ""), undefined, { numeric: true, sensitivity: "base" });
      return c * sort.dir || a.port - b.port;
    });
  }, [data, tcpOnly, q, sort]);
  const sortBy = (key: Key) => {
    const n = { key, dir: (sort.key === key ? -sort.dir : 1) as 1 | -1 };
    setSort(n);
    try { localStorage.setItem(SORT_KEY, JSON.stringify(n)); } catch { /* private mode */ }
  };
  const startResize = (e: React.PointerEvent, key: Key) => {
    e.preventDefault();
    e.stopPropagation();
    const th = (e.currentTarget as HTMLElement).parentElement!;
    drag.current = { key, x: e.clientX, w: th.getBoundingClientRect().width };
    const move = (ev: PointerEvent) => {
      const d = drag.current;
      if (d) setWidths((cur) => ({ ...cur, [d.key]: Math.max(48, Math.round(d.w + ev.clientX - d.x)) }));
    };
    const up = () => {
      drag.current = null;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setWidths((cur) => { try { localStorage.setItem(WIDTH_KEY, JSON.stringify(cur)); } catch { /* private mode */ } return cur; });
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };
  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <label className="rn-search"><IconSearch size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by port, process, runnable, command" /></label>
        <label className="rn-check"><input type="checkbox" checked={tcpOnly} onChange={(e) => setTcpOnly(e.target.checked)} />TCP only</label>
        <label className="rn-check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show system and common programs</label>
        <span className="rn-toolbar__meta">{rows.length} shown{!all && data?.hidden ? ` · ${data.hidden} system hidden` : ""}</span>
        <button className="rn-btn rn-btn--quiet" onClick={() => void load()}><IconRefresh size={14} />Refresh</button>
      </div>
      <table className="rn-table rn-table--fixed rn-table--oneline rn-table--sortable">
        <colgroup>{COLS.map((c) => <col key={c.key} style={c.width ? { width: widths[c.key] ?? c.width } : undefined} />)}</colgroup>
        <thead><tr>{COLS.map((c) => (
          <th key={c.key} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
            onClick={() => sortBy(c.key)} title={`Sort by ${c.label.toLowerCase()}`}>
            <span className="rn-th">{c.label}{sort.key === c.key && <span className="rn-th__dir">{sort.dir === 1 ? "▲" : "▼"}</span>}</span>
            {c.width > 0 && <span className="rn-th__grip" onPointerDown={(e) => startResize(e, c.key)} onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => { e.stopPropagation(); setWidths((cur) => { const n = { ...cur, [c.key]: c.width };
                try { localStorage.setItem(WIDTH_KEY, JSON.stringify(n)); } catch { /* private mode */ } return n; }); }}
              title="Drag to resize, double-click to reset" />}
          </th>))}</tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.proto}${r.address}${r.port}`} className={r.scope === "all interfaces" ? "rn-row-warn" : ""}>
              <td className="rn-mono">{r.port}</td><td className="rn-ellipsis">{r.proto}</td><td className="rn-mono rn-ellipsis" title={r.address}>{r.address}</td>
              <td className="rn-ellipsis">{r.scope}</td><td className="rn-ellipsis" title={r.process}>{r.process}</td><td className="rn-mono">{r.pid}</td>
              <td className="rn-ellipsis" title={r.runnable ?? ""}>{r.runnable ?? ""}</td>
              <td className="rn-ellipsis">{r.command
                ? <button className="rn-cmd" title="Show the whole command line" onClick={() => setCmd(r)}>{r.command}</button>
                : <span className="rn-dim">—</span>}</td>
            </tr>
          ))}
          {data?.declared_idle.map((d) => (
            <tr key={`idle${d.port}`} className="rn-row-dim">
              <td className="rn-mono">{d.port}</td><td colSpan={5} className="rn-ellipsis">declared, nothing listening</td><td className="rn-ellipsis">{d.runnable}</td><td />
            </tr>
          ))}
        </tbody>
      </table>
      {cmd && (
        <Modal open size="wide" title={`${cmd.process} · PID ${cmd.pid} · port ${cmd.port}`} onClose={() => setCmd(null)} footer={<>
          <Button onClick={() => void navigator.clipboard.writeText(cmd.command)}><IconCopy size={14} />Copy</Button>
          <Button variant="primary" onClick={() => setCmd(null)}>Close</Button>
        </>}>
          <pre className="rn-cmd__full">{cmd.command}</pre>
        </Modal>
      )}
    </div>
  );
}
