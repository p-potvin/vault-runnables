// The main window (operator's contract, Sat 28 Nov 2026): title bar with tabs, no sidebar; warm main surface; the
// console (obsidian) docked at the bottom, resizable, following the selected runnable.
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, Modal, Toasts, useToasts } from "@vwsq/react";
import { IconBarChart, IconCalendar, IconClose, IconHistory, IconList, IconMaximize, IconMinimize, IconNetwork, IconPlus, IconRestore, IconSearch } from "@vwsq/react";

import { Action, api, bridge, Runnable } from "./api";
import { ArchivedDialog } from "./components/ArchivedDialog";
import { ConsolePanel } from "./components/ConsolePanel";
import { ImportDialog } from "./components/ImportDialog";
import { Wordmark } from "./components/Logo";
import { MoveDialog } from "./components/MoveDialog";
import { RunnableModal } from "./components/RunnableModal";
import { Ports } from "./pages/Ports";
import { Recent } from "./pages/Recent";
import { RowCommand, Runnables } from "./pages/Runnables";
import { Scheduled } from "./pages/Scheduled";
import { Statistics } from "./pages/Statistics";

export type Tab = "runnables" | "recent" | "scheduled" | "ports" | "statistics";
const TABS: Array<{ id: Tab; label: string; icon: JSX.Element }> = [
  { id: "runnables", label: "Runnables", icon: <IconList size={14} /> },
  { id: "recent", label: "Recent", icon: <IconHistory size={14} /> },
  { id: "scheduled", label: "Scheduled", icon: <IconCalendar size={14} /> },
  { id: "ports", label: "Ports", icon: <IconNetwork size={14} /> },
  { id: "statistics", label: "Statistics", icon: <IconBarChart size={14} /> },
];

/** The title bar's filter box, for the tabs that have a list; each keeps its own words. */
const FILTERS: Partial<Record<Tab, string>> = {
  runnables: "Filter by name, project, category, port",
  recent: "Filter by runnable, result, trigger, note, exit code",
  scheduled: "Filter by runnable or schedule",
  ports: "Filter by port, process, runnable, command",
};

export interface Editing { runnable: Runnable | null; focus?: "schedule" }

export function App() {
  const initialTab = (location.hash.replace(/^#\/?/, "") as Tab) || "runnables";
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === initialTab) ? initialTab : "runnables");
  const [state, setState] = useState<Runnable[]>([]);
  const [loaded, setLoaded] = useState(false);          // a first state has arrived from the runner
  const [up, setUp] = useState<boolean | null>(null);
  const [maximized, setMaximized] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
  const [run, setRun] = useState<number | null>(null);  // the run clicked in Recent: its row and its log
  const pick = useCallback((id: number, runId: number | null = null) => { setSelected(id); setRun(runId); }, []);
  const [filters, setFilters] = useState<Partial<Record<Tab, string>>>({});
  const q = filters[tab] ?? "";
  const [editing, setEditing] = useState<Editing | null>(null);
  const [importing, setImporting] = useState(false);
  const { toasts, push, dismiss } = useToasts();

  useEffect(() => {
    void bridge.state().then((s) => { if (s.length) { setState(s); setLoaded(true); } });
    const offs = [
      bridge.on("state", (s: Runnable[]) => { setState(s); setLoaded(true); setUp(true); }),
      bridge.on("runner", (p) => setUp(p.up)),
      bridge.on("window", (p) => setMaximized(p.maximized)),
      bridge.on("navigate", (t: Tab) => setTab(t)),
      bridge.on("create", () => setEditing({ runnable: null })),
      bridge.on("select", (id: number) => { setTab("runnables"); pick(id); }),
      bridge.on("alert", (a) => push(a.message, a.kind === "missed" ? "warning" : "error")),
    ];
    return () => offs.forEach((f) => f());
  }, [push, pick]);

  // first run: offer the Windows-task import once, when the runner says nothing exists yet
  useEffect(() => {
    if (up && loaded && state.length === 0) {
      api.get("/health").then(() => api.get<any[]>("/events?limit=500")).then((ev) => {
        if (!ev.some((e) => e.kind === "import")) setImporting(true);
      }).catch(() => undefined);
    }
  }, [up, loaded, state.length]);

  const act = useCallback(async (id: number, action: Action) => {
    try {
      if (action === "enable" || action === "disable") {
        await api.post(`/runnables/${id}/enabled`, { enabled: action === "enable" });
        return;
      }
      const r = await api.post(`/runnables/${id}/${action}`);
      if (r && r.ok === false && r.reason) push(r.reason, "warning");
    } catch (e: any) {
      push(e.message, "error");
    }
  }, [push]);

  const [moving, setMoving] = useState<Runnable | null>(null);
  // from a row, or from the Archived view (which opens again once the delete is answered)
  const [deleting, setDeleting] = useState<{ id: number; name: string; fromArchive?: boolean } | null>(null);
  const [archived, setArchived] = useState(false);
  const command = useCallback((r: Runnable, c: RowCommand) => {
    if (c === "schedule") return setEditing({ runnable: r, focus: "schedule" });
    if (c === "edit") return setEditing({ runnable: r });
    if (c === "move") return setMoving(r);
    if (c === "delete") return setDeleting(r);
    if (c === "archive") {
      return void api.post(`/runnables/${r.id}/archive`, { archived: true })
        .then(() => push(`${r.name} archived (runs and logs kept)`, "success")).catch((e) => push(e.message, "error"));
    }
    void act(r.id, c);
  }, [act, push]);

  const selectedRunnable = useMemo(() => state.find((r) => r.id === selected) ?? null, [state, selected]);

  return (
    <div className="rn-app">
      <header className="rn-titlebar">
        <Wordmark />
        <nav className="rn-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`rn-tab ${tab === t.id ? "rn-tab--active" : ""}`}
              onClick={() => setTab(t.id)}>{t.icon}{t.label}</button>
          ))}
        </nav>
        <span className="rn-titlebar__spacer" />
        {FILTERS[tab] && (
          <label className="rn-search rn-search--bar"><IconSearch size={14} />
            <input value={q} aria-label="Filter this tab" placeholder={FILTERS[tab]}
              onChange={(e) => setFilters((f) => ({ ...f, [tab]: e.target.value }))}
              onKeyDown={(e) => { if (e.key === "Escape") setFilters((f) => ({ ...f, [tab]: "" })); }} />
            {q && <button aria-label="Clear the filter" onClick={() => setFilters((f) => ({ ...f, [tab]: "" }))}><IconClose size={12} /></button>}</label>
        )}
        {up === false && <span className="rn-pill rn-pill--alert">runner not reachable</span>}
        <Button size="sm" variant="primary" icon={<IconPlus size={14} />} onClick={() => setEditing({ runnable: null })}>New runnable</Button>
        <div className="rn-winbtns">
          <button aria-label="Minimize" onClick={() => bridge.win("minimize")}><IconMinimize size={14} /></button>
          <button aria-label={maximized ? "Restore" : "Maximize"} onClick={() => bridge.win("maximize")}>
            {maximized ? <IconRestore size={14} /> : <IconMaximize size={14} />}</button>
          <button aria-label="Close" className="rn-winbtns__close" onClick={() => bridge.win("close")}><IconClose size={14} /></button>
        </div>
      </header>

      <main className="rn-main">
        {tab === "runnables" && <Runnables state={state} q={q} selected={selected} onSelect={pick} onCommand={command}
          onImport={() => setImporting(true)} onArchived={() => setArchived(true)} up={up} />}
        {tab === "recent" && <Recent state={state} q={q} selectedRun={run} onSelect={pick} onCommand={command} />}
        {tab === "scheduled" && <Scheduled state={state} q={q} selected={selected} onSelect={pick} />}
        {tab === "ports" && <Ports q={q} />}
        {tab === "statistics" && <Statistics />}
      </main>

      <ConsolePanel runnable={selectedRunnable} run={run} onAct={act} />

      {editing && <RunnableModal editing={editing} all={state} onClose={() => setEditing(null)}
        onSaved={(id, msg) => { setEditing(null); setSelected(id); push(msg, "success"); }} />}
      {importing && <ImportDialog onClose={() => setImporting(false)}
        onDone={(n) => { setImporting(false); push(`${n} runnable(s) imported; their Windows tasks are disabled`, "success"); }} />}
      {moving && <MoveDialog r={moving} all={state} onClose={() => setMoving(null)}
        onDone={(cat) => { setMoving(null); push(`${moving.name} moved to ${cat}`, "success"); }} />}
      {archived && <ArchivedDialog onClose={() => setArchived(false)}
        onRestored={(r) => { setSelected(r.id); push(`${r.name} restored to ${r.category}`, "success"); }}
        onDelete={(r) => { setArchived(false); setDeleting({ id: r.id, name: r.name, fromArchive: true }); }} />}
      {deleting && (
        <Modal open size="sm" title={`Delete ${deleting.name}?`}
          onClose={() => { setDeleting(null); if (deleting.fromArchive) setArchived(true); }} footer={<>
          <Button onClick={() => { setDeleting(null); if (deleting.fromArchive) setArchived(true); }}>Cancel</Button>
          <Button variant="danger" onClick={() => {
            const r = deleting;
            setDeleting(null);
            if (selected === r.id) setSelected(null);
            api.del(`/runnables/${r.id}`).then(() => push(`${r.name} deleted`, "success")).catch((e) => push(e.message, "error"))
              .finally(() => { if (r.fromArchive) setArchived(true); });
          }}>Delete permanently</Button>
        </>}>
          <p>This removes the runnable, its schedule, and its run history and statistics. It cannot be undone. Its log
            files stay on disk under G:\Catalogs\runnables\logs.</p>
          <p className="rn-dim">To keep the history, use Archive instead (or Disable to only hold its schedule).</p>
        </Modal>
      )}
      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  );
}
