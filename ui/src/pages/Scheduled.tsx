// Next runnables scheduled. A disabled runnable (or trigger) stays listed, greyed (operator, Thu 03 Dec 2026).
import { useEffect, useState } from "react";

import { api, categoryHues, fmtDuration, fmtWhen, hueStyle, Runnable } from "../api";

interface Next { id: number; runnable_id: number; runnable: string; label: string; next_at: string; last_fired_at: string | null; enabled: boolean }

export function Scheduled({ state, onSelect }: { state: Runnable[]; onSelect: (id: number) => void }) {
  const [rows, setRows] = useState<Next[]>([]);
  useEffect(() => { api.get<Next[]>("/schedule").then(setRows).catch(() => undefined); }, [state]);
  const hues = categoryHues(state);
  const onLogin = state.filter((r) => r.triggers.some((t) => t.type === "login" && t.enabled));
  return (
    <div className="rn-page">
      <table className="rn-table">
        <thead><tr><th>Next start</th><th>In</th><th>Runnable</th><th>Schedule</th><th>Last fired</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} className={t.enabled ? "" : "rn-row-off"} onClick={() => onSelect(t.runnable_id)}>
              <td className="rn-mono">{fmtWhen(t.next_at)}</td>
              <td className="rn-mono">{fmtDuration((new Date(t.next_at).getTime() - Date.now()) / 1000)}</td>
              <td>{t.runnable}</td>
              <td>{t.label}</td>
              <td className="rn-mono">{fmtWhen(t.last_fired_at)}</td>
            </tr>
          ))}
          {!rows.length && <tr><td colSpan={5} className="rn-dim">Nothing scheduled by date and time.</td></tr>}
        </tbody>
      </table>
      {!!onLogin.length && <>
        <div className="rn-form__section rn-form__section--warm">On login ({onLogin.length})</div>
        <div className="rn-chips">{onLogin.map((r) => <button key={r.id}
          className={`rn-chip rn-chip--cat ${r.enabled ? "" : "rn-chip--off"}`} style={hueStyle(hues.get(r.category))}
          title={`${r.category} · ${r.kind}${r.enabled ? "" : " · disabled"}`} onClick={() => onSelect(r.id)}>{r.name}
          {r.port && <span className="rn-chip__port">:{r.port}</span>}</button>)}</div>
      </>}
    </div>
  );
}
