// Next runnables scheduled.
import { useEffect, useState } from "react";

import { api, fmtDuration, fmtWhen, Runnable } from "../api";

interface Next { id: number; runnable_id: number; runnable: string; label: string; next_at: string; last_fired_at: string | null }

export function Scheduled({ state, onSelect }: { state: Runnable[]; onSelect: (id: number) => void }) {
  const [rows, setRows] = useState<Next[]>([]);
  useEffect(() => { api.get<Next[]>("/schedule").then(setRows).catch(() => undefined); }, [state]);
  const onLogin = state.filter((r) => r.triggers.some((t) => t.type === "login" && t.enabled));
  return (
    <div className="rn-page">
      <table className="rn-table">
        <thead><tr><th>Next start</th><th>In</th><th>Runnable</th><th>Schedule</th><th>Last fired</th></tr></thead>
        <tbody>
          {rows.map((t) => (
            <tr key={t.id} onClick={() => onSelect(t.runnable_id)}>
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
        <div className="rn-chips">{onLogin.map((r) => <button key={r.id} className="rn-chip" onClick={() => onSelect(r.id)}>{r.name}</button>)}</div>
      </>}
    </div>
  );
}
