// Recently ran, with their results.
import { useEffect, useState } from "react";

import { Led } from "@vwsq/react";

import { api, fmtBytes, fmtDuration, fmtWhen, OUTCOME_SIGNAL, Run, Runnable, sinceS } from "../api";

export function Recent({ state, onSelect }: { state: Runnable[]; onSelect: (id: number) => void }) {
  const [runs, setRuns] = useState<Run[]>([]);
  const [only, setOnly] = useState<"all" | "problems">("all");
  const name = (id: number) => state.find((r) => r.id === id)?.name ?? `#${id}`;
  useEffect(() => {
    const load = () => api.get<Run[]>("/runs?limit=300").then(setRuns).catch(() => undefined);
    void load();
    const t = setInterval(load, 5000);
    return () => clearInterval(t);
  }, []);
  const shown = only === "all" ? runs : runs.filter((r) => ["failed", "crashed", "timeout"].includes(r.outcome));
  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <div className="rn-seg">
          <button className={only === "all" ? "rn-seg--on" : ""} onClick={() => setOnly("all")}>All runs</button>
          <button className={only === "problems" ? "rn-seg--on" : ""} onClick={() => setOnly("problems")}>Failures only</button>
        </div>
        <span className="rn-toolbar__meta">{shown.length} runs</span>
      </div>
      <table className="rn-table">
        <thead><tr><th>Runnable</th><th>Result</th><th>Started</th><th>Duration</th><th>Trigger</th><th>Exit</th><th>Peak memory</th><th>Log</th></tr></thead>
        <tbody>
          {shown.map((r) => (
            <tr key={r.id} onClick={() => onSelect(r.runnable_id)}>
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
    </div>
  );
}
