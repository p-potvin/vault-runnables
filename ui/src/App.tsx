// The main window (operator's contract, Sat 28 Nov 2026): title bar with tabs, no sidebar; warm main surface; the
// console (obsidian) docked at the bottom, resizable, following the selected runnable.
import { useCallback, useEffect, useMemo, useState } from "react";

import { Button, Toasts, useToasts } from "@vwsq/react";
import { IconBarChart, IconCalendar, IconClose, IconHistory, IconList, IconMaximize, IconMinimize, IconNetwork, IconPlus, IconRestore } from "@vwsq/react";

import { api, bridge, Runnable } from "./api";
import { ConsolePanel } from "./components/ConsolePanel";
import { ImportDialog } from "./components/ImportDialog";
import { RunnableModal } from "./components/RunnableModal";
import { Ports } from "./pages/Ports";
import { Recent } from "./pages/Recent";
import { Runnables } from "./pages/Runnables";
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

export interface Editing { runnable: Runnable | null; focus?: "schedule" }

export function App() {
  const initialTab = (location.hash.replace(/^#\/?/, "") as Tab) || "runnables";
  const [tab, setTab] = useState<Tab>(TABS.some((t) => t.id === initialTab) ? initialTab : "runnables");
  const [state, setState] = useState<Runnable[]>([]);
  const [loaded, setLoaded] = useState(false);          // a first state has arrived from the runner
  const [up, setUp] = useState<boolean | null>(null);
  const [maximized, setMaximized] = useState(true);
  const [selected, setSelected] = useState<number | null>(null);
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
      bridge.on("select", (id: number) => { setTab("runnables"); setSelected(id); }),
      bridge.on("alert", (a) => push(a.message, a.kind === "missed" ? "warning" : "error")),
    ];
    return () => offs.forEach((f) => f());
  }, [push]);

  // first run: offer the Windows-task import once, when the runner says nothing exists yet
  useEffect(() => {
    if (up && loaded && state.length === 0) {
      api.get("/health").then(() => api.get<any[]>("/events?limit=500")).then((ev) => {
        if (!ev.some((e) => e.kind === "import")) setImporting(true);
      }).catch(() => undefined);
    }
  }, [up, loaded, state.length]);

  const act = useCallback(async (id: number, action: "start" | "stop" | "restart") => {
    try {
      const r = await api.post(`/runnables/${id}/${action}`);
      if (r && r.ok === false && r.reason) push(r.reason, "warning");
    } catch (e: any) {
      push(e.message, "error");
    }
  }, [push]);

  const selectedRunnable = useMemo(() => state.find((r) => r.id === selected) ?? null, [state, selected]);

  return (
    <div className="rn-app">
      <header className="rn-titlebar">
        <span className="rn-titlebar__mark">runnables</span>
        <nav className="rn-tabs" role="tablist">
          {TABS.map((t) => (
            <button key={t.id} role="tab" aria-selected={tab === t.id} className={`rn-tab ${tab === t.id ? "rn-tab--active" : ""}`}
              onClick={() => setTab(t.id)}>{t.icon}{t.label}</button>
          ))}
        </nav>
        <span className="rn-titlebar__spacer" />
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
        {tab === "runnables" && <Runnables state={state} selected={selected} onSelect={setSelected} onAct={act}
          onEdit={(r, focus) => setEditing({ runnable: r, focus })} onImport={() => setImporting(true)} up={up} />}
        {tab === "recent" && <Recent state={state} onSelect={(id) => setSelected(id)} />}
        {tab === "scheduled" && <Scheduled state={state} onSelect={(id) => setSelected(id)} />}
        {tab === "ports" && <Ports />}
        {tab === "statistics" && <Statistics />}
      </main>

      <ConsolePanel runnable={selectedRunnable} onAct={act} />

      {editing && <RunnableModal editing={editing} all={state} onClose={() => setEditing(null)}
        onSaved={(id, msg) => { setEditing(null); setSelected(id); push(msg, "success"); }} />}
      {importing && <ImportDialog onClose={() => setImporting(false)}
        onDone={(n) => { setImporting(false); push(`${n} runnable(s) imported; their Windows tasks are disabled`, "success"); }} />}
      <Toasts items={toasts} onDismiss={dismiss} />
    </div>
  );
}
