// Home: runnables in collapsible categories; two-line rows so nothing scrolls sideways (operator, Sat 28 Nov 2026).
import { useMemo, useState } from "react";

import { IconButton, Led } from "@vwsq/react";
import { IconCalendar, IconChevronRight, IconDownload, IconEdit, IconPlay, IconRefresh, IconSearch, IconStop } from "@vwsq/react";

import { fmtDuration, fmtShort, OUTCOME_SIGNAL, Runnable, sinceS } from "../api";

const COLLAPSED_KEY = "rn.collapsed";

function loadCollapsed(): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? "[]")); } catch { return new Set(); }
}

export function statusSignal(r: Runnable): { signal: "online" | "alert" | "warning" | "idle" | "sync" | "relay"; live: boolean; label: string } {
  if (r.status === "running") return { signal: r.kind === "server" ? "online" : "sync", live: true, label: "running" };
  if (r.status === "stopping") return { signal: "warning", live: true, label: "stopping" };
  if (r.status === "restarting") return { signal: "warning", live: true, label: "restarting" };
  if (r.status === "blocked") return { signal: "alert", live: false, label: "crash loop: held" };
  const o = r.last_run?.outcome;
  if (!o) return { signal: "idle", live: false, label: "never run" };
  return { signal: OUTCOME_SIGNAL[o], live: false, label: o };
}

export function Runnables({ state, selected, onSelect, onAct, onEdit, onImport, up }: {
  state: Runnable[]; selected: number | null; onSelect: (id: number) => void;
  onAct: (id: number, a: "start" | "stop" | "restart") => void; onEdit: (r: Runnable, focus?: "schedule") => void;
  onImport: () => void; up: boolean | null;
}) {
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState(loadCollapsed);
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (r: Runnable) => words.every((w) => `${r.name} ${r.description} ${r.project} ${r.category} ${r.port ?? ""}`.toLowerCase().includes(w));
    const m = new Map<string, Runnable[]>();
    for (const r of state.filter(hit)) m.set(r.category, [...(m.get(r.category) ?? []), r]);
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b));
  }, [state, q]);

  const toggle = (c: string) => {
    const n = new Set(collapsed);
    n.has(c) ? n.delete(c) : n.add(c);
    setCollapsed(n);
    try { localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...n])); } catch { /* private mode */ }
  };

  if (!state.length) {
    return (
      <div className="rn-empty">
        <div className="rn-empty__title">{up === false ? "The runner is not running" : "No runnables yet"}</div>
        <p>{up === false
          ? "Start it with scripts\\Register-Runnables.ps1 (once), or run the Windows task \\VaultWares\\Runnables."
          : "Import your Windows scheduled tasks, or create a runnable with New runnable."}</p>
        {up !== false && <button className="rn-btn" onClick={onImport}><IconDownload size={14} />Import Windows tasks</button>}
      </div>
    );
  }

  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <label className="rn-search"><IconSearch size={14} />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by name, project, category, port" /></label>
        <span className="rn-toolbar__meta">{state.length} runnables · {state.filter((r) => r.status === "running").length} running</span>
        <button className="rn-btn rn-btn--quiet" onClick={onImport}><IconDownload size={14} />Import Windows tasks</button>
      </div>
      {groups.map(([cat, rows]) => {
        const open = !collapsed.has(cat) || !!q;
        const running = rows.filter((r) => r.status === "running").length;
        const bad = rows.filter((r) => ["alert", "warning"].includes(statusSignal(r).signal)).length;
        return (
          <section key={cat} className="rn-group">
            <button className="rn-group__head" aria-expanded={open} onClick={() => toggle(cat)}>
              <IconChevronRight size={14} className={`rn-chevron ${open ? "rn-chevron--open" : ""}`} />
              <span className="rn-group__name">{cat}</span>
              <span className="rn-group__count">{rows.length}</span>
              <span className="rn-group__meta">{running ? `${running} running` : ""}{bad ? `${running ? " · " : ""}${bad} need attention` : ""}</span>
            </button>
            {open && rows.map((r) => <Row key={r.id} r={r} selected={selected === r.id} onSelect={onSelect} onAct={onAct} onEdit={onEdit} />)}
          </section>
        );
      })}
    </div>
  );
}

function Row({ r, selected, onSelect, onAct, onEdit }: {
  r: Runnable; selected: boolean; onSelect: (id: number) => void;
  onAct: (id: number, a: "start" | "stop" | "restart") => void; onEdit: (r: Runnable, focus?: "schedule") => void;
}) {
  const s = statusSignal(r);
  const running = r.status === "running" || r.status === "stopping";
  const sched = r.triggers.filter((t) => t.type !== "manual" && t.enabled).map((t) => t.label).join(", ") || "manual";
  const last = r.last_run;
  return (
    <div className={`rn-row ${selected ? "rn-row--selected" : ""}`} onClick={() => onSelect(r.id)}
      onDoubleClick={() => onEdit(r)} role="button" tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onSelect(r.id)}>
      <div className="rn-row__main">
        <div className="rn-row__line1">
          <Led signal={s.signal} live={s.live} />
          <span className="rn-row__name">{r.name}</span>
          <span className="rn-row__status">{s.label}</span>
          {r.description && <span className="rn-row__desc">{r.description}</span>}
        </div>
        <div className="rn-row__line2">
          <span>{r.kind}</span>
          {r.project && <span>{r.project}</span>}
          {r.port && <span className={r.port_listening ? "rn-port rn-port--on" : "rn-port"}>:{r.port}</span>}
          <span>{sched}</span>
          {running && r.live
            ? <span>up {fmtDuration((Date.now() - r.live.started) / 1000)}</span>
            : last && <span>last {last.outcome} {fmtShort(last.started_at)}{last.ended_at ? ` · ${fmtDuration(sinceS(last.started_at, last.ended_at))}` : ""}</span>}
          {r.next_at && !running && <span>next {fmtShort(r.next_at)}</span>}
        </div>
      </div>
      <div className="rn-row__actions" onClick={(e) => e.stopPropagation()}>
        {running
          ? <IconButton icon={<IconStop size={16} />} label="Stop" onClick={() => onAct(r.id, "stop")} />
          : <IconButton icon={<IconPlay size={16} />} label="Start" onClick={() => onAct(r.id, "start")} />}
        {running && r.kind === "server" && <IconButton icon={<IconRefresh size={16} />} label="Restart" onClick={() => onAct(r.id, "restart")} />}
        <IconButton icon={<IconCalendar size={16} />} label="Schedule" onClick={() => onEdit(r, "schedule")} />
        <IconButton icon={<IconEdit size={16} />} label="Edit" onClick={() => onEdit(r)} />
      </div>
    </div>
  );
}
