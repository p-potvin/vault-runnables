// Recently ran, with their results. Wed 16 Dec 2026 (THOUGHTS 14-Dec): a filter box, the header sorts (click, the
// choice is remembered), and a row's right-click menu has the Runnables actions plus its log and "only this runnable".
import { useEffect, useMemo, useState } from "react";

import { IconClose, IconFileText, IconFolder, IconSearch, Led, Menu, MenuEntry } from "@vwsq/react";

import { api, bridge, fmtBytes, fmtDuration, fmtWhen, OUTCOME_SIGNAL, Run, Runnable, sinceS } from "../api";
import { RowCommand, runnableMenuEntries } from "./Runnables";

type Key = "name" | "outcome" | "started" | "duration" | "trigger" | "exit" | "peak" | "log";
const COLS: Array<{ key: Key; label: string }> = [
  { key: "name", label: "Runnable" }, { key: "outcome", label: "Result" }, { key: "started", label: "Started" },
  { key: "duration", label: "Duration" }, { key: "trigger", label: "Trigger" }, { key: "exit", label: "Exit" },
  { key: "peak", label: "Peak memory" }, { key: "log", label: "Log" },
];
const NUMERIC = new Set<Key>(["started", "duration", "exit", "peak", "log"]);
const SORT_KEY = "rn.recent.sort";
const PROBLEMS = ["failed", "crashed", "timeout"];

function loadSort(): { key: Key; dir: 1 | -1 } {
  try {
    const s = JSON.parse(localStorage.getItem(SORT_KEY) ?? "null");
    if (s && COLS.some((c) => c.key === s.key) && (s.dir === 1 || s.dir === -1)) return s;
  } catch { /* private mode or a bad value */ }
  return { key: "started", dir: -1 };
}

/** The value a column sorts by: numbers for times, sizes and codes, text otherwise. */
function sortValue(r: Run, key: Key, name: (id: number) => string): number | string {
  switch (key) {
    case "name": return name(r.runnable_id);
    case "outcome": return r.outcome;
    case "started": return Date.parse(r.started_at) || 0;
    case "duration": return sinceS(r.started_at, r.ended_at);
    case "trigger": return r.trigger;
    case "exit": return r.exit_code ?? Number.NEGATIVE_INFINITY;
    case "peak": return r.peak_mem ?? -1;
    case "log": return r.log_bytes ?? -1;
  }
}

export function Recent({ state, onSelect, onCommand }: {
  state: Runnable[]; onSelect: (id: number) => void; onCommand: (r: Runnable, c: RowCommand) => void;
}) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [only, setOnly] = useState<"all" | "problems">("all");
  const [q, setQ] = useState("");
  const [onlyRunnable, setOnlyRunnable] = useState<number | null>(null);
  const [sort, setSort] = useState(loadSort);
  const [menu, setMenu] = useState<{ run: Run; x: number; y: number } | null>(null);
  const name = (id: number) => state.find((r) => r.id === id)?.name ?? `#${id}`;
  useEffect(() => {
    const load = () => api.get<Run[]>("/runs?limit=300").then(setRuns).catch(() => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);

  // name() reads state, so a renamed runnable filters and sorts by its new name
  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    const f = runs.filter((r) => (only === "all" || PROBLEMS.includes(r.outcome))
      && (onlyRunnable === null || r.runnable_id === onlyRunnable)
      && (!needle || `${name(r.runnable_id)} ${r.outcome} ${r.trigger} ${r.note ?? ""} ${r.exit_code ?? ""}`
        .toLowerCase().includes(needle)));
    return [...f].sort((a, b) => {
      const va = sortValue(a, sort.key, name), vb = sortValue(b, sort.key, name);
      const c = typeof va === "number" && typeof vb === "number" ? va - vb
        : String(va).localeCompare(String(vb), undefined, { numeric: true, sensitivity: "base" });
      return c * sort.dir || b.id - a.id;
    });
  }, [runs, only, q, onlyRunnable, sort, state]);

  const sortBy = (key: Key) => {
    // a new column starts with what is most useful first: latest / longest / biggest for numbers, A-Z for text
    const n = { key, dir: (sort.key === key ? -sort.dir : NUMERIC.has(key) ? -1 : 1) as 1 | -1 };
    setSort(n);
    try { localStorage.setItem(SORT_KEY, JSON.stringify(n)); } catch { /* private mode */ }
  };

  const entries = (run: Run): MenuEntry[] => {
    const close = (fn: () => void) => () => { setMenu(null); fn(); };
    const r = state.find((x) => x.id === run.runnable_id);
    const logEntries: MenuEntry[] = [
      { label: "Open log file", icon: <IconFileText size={14} />, onSelect: close(() => void bridge.openPath(run.log_path)) },
      { label: "Show Logs in Explorer", icon: <IconFolder size={14} />, onSelect: close(() => void bridge.showInFolder(run.log_path)) },
      { label: "Show only this runnable's runs", icon: <IconSearch size={14} />, onSelect: close(() => setOnlyRunnable(run.runnable_id)) },
    ];
    if (!r) return [{ heading: name(run.runnable_id) }, ...logEntries];     // archived or deleted: its log is still there
    const actions = runnableMenuEntries(r, (c) => close(() => onCommand(r, c)));
    return [actions[0], ...logEntries, "separator", ...actions.slice(1)];
  };

  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <div className="rn-seg">
          <button className={only === "all" ? "rn-seg--on" : ""} onClick={() => setOnly("all")}>All runs</button>
          <button className={only === "problems" ? "rn-seg--on" : ""} onClick={() => setOnly("problems")}>Failures only</button>
        </div>
        <label className="rn-search"><IconSearch size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by runnable, result, trigger, note, exit code" /></label>
        {onlyRunnable !== null && (
          <button className="rn-btn rn-btn--quiet" onClick={() => setOnlyRunnable(null)} title="Show every runnable again">
            Only {name(onlyRunnable)}<IconClose size={12} /></button>
        )}
        <span className="rn-toolbar__meta">{shown.length} runs</span>
      </div>
      <table className="rn-table rn-table--sortable">
        <thead><tr>{COLS.map((c) => (
          <th key={c.key} aria-sort={sort.key === c.key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
            onClick={() => sortBy(c.key)} title={`Sort by ${c.label.toLowerCase()}`}>
            <span className="rn-th">{c.label}{sort.key === c.key && <span className="rn-th__dir">{sort.dir === 1 ? "▲" : "▼"}</span>}</span>
          </th>))}</tr></thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} onClick={() => onSelect(r.runnable_id)}
              onContextMenu={(e) => { e.preventDefault(); onSelect(r.runnable_id); setMenu({ run: r, x: e.clientX, y: e.clientY }); }}>
              <td>{name(r.runnable_id)}</td>
              <td><span className="rn-cell-led"><Led signal={OUTCOME_SIGNAL[r.outcome]} live={r.outcome === "running"} />{r.outcome}</span>
                {r.note && <div className="rn-dim">{r.note}</div>}</td>
              <td className="rn-mono">{fmtWhen(r.started_at)}</td>
              <td className="rn-mono">{fmtDuration(sinceS(r.started_at, r.ended_at))}</td>
              <td>{r.trigger}</td>
              <td className="rn-mono">{r.exit_code ?? "—"}</td>
              <td className="rn-mono">{fmtBytes(r.peak_mem)}</td>
              <td className="rn-mono">{fmtBytes(r.log_bytes)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {menu && <Menu items={entries(menu.run)} x={Math.min(menu.x, window.innerWidth - 260)}
        y={Math.min(menu.y, window.innerHeight - 460)} onClose={() => setMenu(null)} />}
    </div>
  );
}
