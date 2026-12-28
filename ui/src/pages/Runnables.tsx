// Home: runnables in collapsible groups, by category, kind or status (the choice, and what is folded in each, are
// remembered); two-line rows so nothing scrolls sideways (operator, Sat 28 Nov 2026). The filter is the title bar's. Right-click a row (or its "more" button) for every action.
import { useMemo, useState } from "react";

import { IconButton, Led, Menu, MenuEntry } from "@vwsq/react";
import {
  IconArchive, IconCalendar, IconChevronRight, IconDownload, IconEdit, IconFolder, IconMoreV, IconPlay, IconPower,
  IconRefresh, IconStop, IconTrash,
} from "@vwsq/react";

import { Action, categoryHues, fmtDuration, fmtShort, hueStyle, OUTCOME_SIGNAL, Runnable, sinceS } from "../api";

type By = "category" | "kind" | "status";
const BY: Array<{ id: By; label: string }> = [{ id: "category", label: "Category" }, { id: "kind", label: "Kind" }, { id: "status", label: "Status" }];
const BY_KEY = "rn.group";
const collapsedKey = (by: By) => (by === "category" ? "rn.collapsed" : `rn.collapsed.${by}`);

function loadBy(): By {
  try { const b = localStorage.getItem(BY_KEY); return BY.some((x) => x.id === b) ? (b as By) : "category"; } catch { return "category"; }
}
function loadCollapsed(by: By): Set<string> {
  try { return new Set(JSON.parse(localStorage.getItem(collapsedKey(by)) ?? "[]")); } catch { return new Set(); }
}
const save = (key: string, value: string) => { try { localStorage.setItem(key, value); } catch { /* private mode */ } };

type Signal = "online" | "alert" | "warning" | "idle" | "sync" | "relay";
export function statusSignal(r: Runnable): { signal: Signal; live: boolean; label: string } {
  if (r.status === "running") return { signal: r.kind === "server" ? "online" : "sync", live: true, label: "running" };
  if (r.status === "stopping") return { signal: "warning", live: true, label: "stopping" };
  if (r.status === "restarting") return { signal: "warning", live: true, label: "restarting" };
  if (r.status === "blocked") return { signal: "alert", live: false, label: "crash loop: held" };
  if (!r.enabled) return { signal: "idle", live: false, label: "disabled" };
  const o = r.last_run?.outcome;
  if (!o) return { signal: "idle", live: false, label: "never run" };
  return { signal: OUTCOME_SIGNAL[o], live: false, label: o };
}

export type RowCommand = Action | "schedule" | "edit" | "move" | "archive" | "delete";

/** Every action on a runnable, for its right-click menu (Runnables rows, Recent rows). `run(c)` makes the
 *  handler for command `c`. */
export function runnableMenuEntries(r: Runnable, run: (c: RowCommand) => () => void): MenuEntry[] {
  const running = r.status === "running" || r.status === "stopping";
  return [
    { heading: r.name },
    { label: "Run now", icon: <IconPlay size={14} />, onSelect: run("start") },
    ...(running ? [{ label: "Stop this run", icon: <IconStop size={14} />, onSelect: run("stop") }] : []),
    ...(running && r.kind === "server" ? [{ label: "Restart", icon: <IconRefresh size={14} />, onSelect: run("restart") }] : []),
    r.enabled
      ? { label: "Disable", icon: <IconPower size={14} />, onSelect: run("disable") }
      : { label: "Enable", icon: <IconPower size={14} />, onSelect: run("enable") },
    "separator",
    { label: "Schedule…", icon: <IconCalendar size={14} />, onSelect: run("schedule") },
    { label: "Edit…", icon: <IconEdit size={14} />, onSelect: run("edit") },
    { label: "Move to category…", icon: <IconFolder size={14} />, onSelect: run("move") },
    "separator",
    { label: "Archive", icon: <IconArchive size={14} />, onSelect: run("archive") },
    { label: "Delete…", icon: <IconTrash size={14} />, danger: true, onSelect: run("delete") },
  ];
}

const KINDS = { server: "Servers", job: "Jobs" };
/** Status groups, what needs a look first. */
const STATUS_ORDER = ["crash loop: held", "crashed", "failed", "timeout", "stopping", "restarting", "running", "killed", "skipped", "ok", "never run", "disabled"];
const groupOf = (r: Runnable, by: By) => (by === "category" ? r.category : by === "kind" ? KINDS[r.kind] : statusSignal(r).label);

export function Runnables({ state, q, selected, onSelect, onCommand, onImport, onArchived, up }: {
  state: Runnable[]; q: string; selected: number | null; onSelect: (id: number) => void;
  onCommand: (r: Runnable, c: RowCommand) => void; onImport: () => void; onArchived: () => void; up: boolean | null;
}) {
  const [by, setBy] = useState(loadBy);
  const [collapsed, setCollapsed] = useState(() => loadCollapsed(by));
  const [menu, setMenu] = useState<{ r: Runnable; x: number; y: number } | null>(null);
  const groups = useMemo(() => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const hit = (r: Runnable) => words.every((w) => `${r.name} ${r.description} ${r.project} ${r.category} ${r.port ?? ""}`.toLowerCase().includes(w));
    const m = new Map<string, Runnable[]>();
    for (const r of state.filter(hit)) { const g = groupOf(r, by); m.set(g, [...(m.get(g) ?? []), r]); }
    const at = (g: string) => (by === "status" ? STATUS_ORDER.indexOf(g) : by === "kind" ? Object.values(KINDS).indexOf(g) : 0);
    return [...m.entries()].sort(([a], [b]) => at(a) - at(b) || a.localeCompare(b));
  }, [state, q, by]);

  const hues = useMemo(() => categoryHues(state), [state]);
  const toggle = (c: string) => {
    const n = new Set(collapsed);
    n.has(c) ? n.delete(c) : n.add(c);
    setCollapsed(n);
    save(collapsedKey(by), JSON.stringify([...n]));
  };
  const groupBy = (b: By) => { setBy(b); setCollapsed(loadCollapsed(b)); save(BY_KEY, b); };
  const allOpen = groups.every(([c]) => !collapsed.has(c));
  const setAll = (open: boolean) => {
    const n = open ? new Set<string>() : new Set(groups.map(([c]) => c));
    setCollapsed(n);
    save(collapsedKey(by), JSON.stringify([...n]));
  };

  if (!state.length) {
    return (
      <div className="rn-empty">
        <div className="rn-empty__title">{up === false ? "The runner is not running" : "No runnables yet"}</div>
        <p>{up === false
          ? "Start it with scripts\\Register-Runnables.ps1 (once), or run the Windows task \\VaultWares\\Runnables."
          : "Import your Windows scheduled tasks, or create a runnable with New runnable."}</p>
        {up !== false && <div className="rn-inline">
          <button className="rn-btn" onClick={onImport}><IconDownload size={14} />Import Windows tasks</button>
          <button className="rn-btn rn-btn--quiet" onClick={onArchived}><IconArchive size={14} />Archived</button>
        </div>}
      </div>
    );
  }

  const openMenu = (r: Runnable, x: number, y: number) => { onSelect(r.id); setMenu({ r, x, y }); };
  const entries = (r: Runnable): MenuEntry[] =>
    runnableMenuEntries(r, (c) => () => { setMenu(null); onCommand(r, c); });

  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <span className="rn-dim">Group by</span>
        <div className="rn-seg">{BY.map((b) => <button key={b.id} aria-pressed={by === b.id} className={by === b.id ? "rn-seg--on" : ""}
          onClick={() => groupBy(b.id)}>{b.label}</button>)}</div>
        <span className="rn-toolbar__meta">{state.length} runnables · {state.filter((r) => r.status === "running").length} running
          {state.some((r) => !r.enabled) ? ` · ${state.filter((r) => !r.enabled).length} disabled` : ""}</span>
        <button className="rn-btn rn-btn--quiet" onClick={() => setAll(!allOpen)}>{allOpen ? "Collapse all" : "Expand all"}</button>
        <button className="rn-btn rn-btn--quiet" onClick={onImport}><IconDownload size={14} />Import Windows tasks</button>
        <button className="rn-btn rn-btn--quiet" onClick={onArchived}><IconArchive size={14} />Archived</button>
      </div>
      {groups.map(([cat, rows]) => {
        const open = !collapsed.has(cat) || !!q;
        const running = rows.filter((r) => r.status === "running").length;
        const bad = rows.filter((r) => r.enabled && ["alert", "warning"].includes(statusSignal(r).signal)).length;
        return (
          <section key={cat} className="rn-group">
            <button className="rn-group__head" aria-expanded={open} onClick={() => toggle(cat)}>
              <IconChevronRight size={14} className={`rn-chevron ${open ? "rn-chevron--open" : ""}`} />
              {by === "category" ? <span className="rn-swatch" style={hueStyle(hues.get(cat))} aria-hidden />
                : by === "status" && <Led signal={statusSignal(rows[0]).signal} live={statusSignal(rows[0]).live} />}
              <span className="rn-group__name">{cat}</span>
              <span className="rn-group__count">{rows.length}</span>
              {/* visible open or collapsed: what needs attention (failed, crashed, timed out, held) and what runs */}
              {by !== "status" && bad > 0 && <span className="rn-state rn-state--alert rn-group__alert"
                title={rows.filter((r) => r.enabled && ["alert", "warning"].includes(statusSignal(r).signal))
                  .map((r) => `${r.name}: ${statusSignal(r).label}`).join("\n")}>
                <Led signal="alert" />{bad} need{bad === 1 ? "s" : ""} attention</span>}
              <span className="rn-group__meta">{by !== "status" && running ? <><Led signal="online" live />{running} running</> : ""}</span>
            </button>
            {open && rows.map((r) => <Row key={r.id} r={r} category={by !== "category"} selected={selected === r.id} onSelect={onSelect}
              onCommand={onCommand} onMenu={openMenu} />)}
          </section>
        );
      })}
      {!groups.length && <div className="rn-dim">Nothing here matches the filter.</div>}
      {menu && <Menu items={entries(menu.r)} x={Math.min(menu.x, window.innerWidth - 240)}
        y={Math.min(menu.y, window.innerHeight - 380)} onClose={() => setMenu(null)} />}
    </div>
  );
}

function Row({ r, category, selected, onSelect, onCommand, onMenu }: {
  r: Runnable; category: boolean; selected: boolean; onSelect: (id: number) => void;
  onCommand: (r: Runnable, c: RowCommand) => void; onMenu: (r: Runnable, x: number, y: number) => void;
}) {
  const s = statusSignal(r);
  const running = r.status === "running" || r.status === "stopping";
  const sched = r.triggers.filter((t) => t.type !== "manual" && t.enabled).map((t) => t.label).join(", ") || "manual";
  const last = r.last_run;
  return (
    <div className={`rn-row ${selected ? "rn-row--selected" : ""} ${r.enabled ? "" : "rn-row--disabled"}`}
      onClick={() => onSelect(r.id)} onDoubleClick={() => onCommand(r, "edit")}
      onContextMenu={(e) => { e.preventDefault(); onMenu(r, e.clientX, e.clientY); }}
      role="button" tabIndex={0} onKeyDown={(e) => {
        if (e.key === "Enter") onSelect(r.id);
        if (e.key === "ContextMenu" || (e.shiftKey && e.key === "F10")) {
          e.preventDefault();
          const b = (e.currentTarget as HTMLElement).getBoundingClientRect();
          onMenu(r, b.right - 260, b.bottom);
        }
      }}>
      <div className="rn-row__main">
        <div className="rn-row__line1">
          <Led signal={s.signal} live={s.live} />
          <span className="rn-row__name">{r.name}</span>
          {/* the port it listens on, shown whether it runs or not (operator, Mon 07 Dec 2026) */}
          {r.port && <span className={`rn-portpill ${r.port_listening ? "rn-portpill--on" : ""}`}
            title={r.port_listening ? `listening on ${r.port}` : `port ${r.port}, nothing listening now`}>:{r.port}</span>}
          <span className={`rn-state rn-state--${s.signal}`}>{s.label}</span>
          {r.description && <span className="rn-row__desc">{r.description}</span>}
        </div>
        <div className="rn-row__line2">
          {category && <span>{r.category}</span>}
          <span>{r.kind}</span>
          {r.project && <span>{r.project}</span>}
          <span>{r.enabled ? sched : `${sched} (held)`}</span>
          {running && r.live
            ? <span>up {fmtDuration((Date.now() - r.live.started) / 1000)}</span>
            : last && <span>last {last.outcome} {fmtShort(last.started_at)}{last.ended_at ? ` · ${fmtDuration(sinceS(last.started_at, last.ended_at))}` : ""}</span>}
          {r.next_at && !running && r.enabled && <span>next {fmtShort(r.next_at)}</span>}
        </div>
      </div>
      <div className="rn-row__actions" onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
        <IconButton icon={<IconPlay size={16} />} label={running ? "Running" : "Run now"} disabled={running}
          onClick={() => onCommand(r, "start")} />
        {r.enabled
          ? <IconButton icon={<IconStop size={16} />} label={running ? "Disable (stops this run)" : "Disable"} onClick={() => onCommand(r, "disable")} />
          : <IconButton icon={<IconPower size={16} />} label="Enable" active onClick={() => onCommand(r, "enable")} />}
        <IconButton icon={<IconCalendar size={16} />} label="Schedule" onClick={() => onCommand(r, "schedule")} />
        <IconButton icon={<IconMoreV size={16} />} label="More actions"
          onClick={(e) => { const b = (e.currentTarget as HTMLElement).getBoundingClientRect(); onMenu(r, b.right - 220, b.bottom + 4); }} />
      </div>
    </div>
  );
}
