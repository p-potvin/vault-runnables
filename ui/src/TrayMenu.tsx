// The tray's right-click menu (operator, Sat 28 Nov 2026): a header line on its own background, Open, a separator,
// Create new, Statistics, Close. A small window rather than a native menu, so the header can be coloured.
import { useEffect, useState } from "react";

import { IconBarChart, IconClose, IconExternalLink, IconPlus } from "@vwsq/react";

import { bridge, Runnable } from "./api";
import { Mark } from "./components/Logo";

export function TrayMenu() {
  const [state, setState] = useState<Runnable[]>([]);
  const [up, setUp] = useState(true);
  useEffect(() => {
    void bridge.state().then(setState);
    const offs = [bridge.on("state", setState), bridge.on("runner", (p) => setUp(p.up))];
    return () => offs.forEach((f) => f());
  }, []);
  const running = state.filter((r) => r.status === "running").length;
  const failed = state.filter((r) => r.status === "blocked"
    || (r.status !== "running" && ["failed", "crashed", "timeout"].includes(r.last_run?.outcome ?? ""))).length;

  return (
    <div className="tray">
      <div className={`tray__head ${failed ? "tray__head--alert" : ""}`}>
        <Mark size={16} />{up ? <>{running} running{failed ? ` · ${failed} failed` : ""}</> : "runner not reachable"}
      </div>
      <button className="tray__item" onClick={() => bridge.menu("open")}><IconExternalLink size={14} />Open<kbd>Ctrl Alt L</kbd></button>
      <div className="tray__sep" />
      <button className="tray__item" onClick={() => bridge.menu("create")}><IconPlus size={14} />Create new</button>
      <button className="tray__item" onClick={() => bridge.menu("statistics")}><IconBarChart size={14} />Statistics</button>
      <button className="tray__item" onClick={() => bridge.menu("close")}><IconClose size={14} />Close</button>
    </div>
  );
}
