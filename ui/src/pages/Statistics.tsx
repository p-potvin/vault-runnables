// Statistics (operator, Sat 28 Nov 2026): outcomes over time, durations / uptime, resource use, failures and crash
// loops. Charts are plain SVG: no chart library to ship.
import { useEffect, useMemo, useState } from "react";

import { api, fmtBytes, fmtDuration, fmtShort, fmtWhen } from "../api";

const OUTCOMES = ["ok", "failed", "crashed", "timeout", "killed", "skipped"] as const;

export function Statistics() {
  const [days, setDays] = useState(30);
  const [outcomes, setOutcomes] = useState<Array<{ day: string; outcome: string; n: number }>>([]);
  const [per, setPer] = useState<any[]>([]);
  const [fail, setFail] = useState<{ runs: any[]; events: any[] }>({ runs: [], events: [] });
  useEffect(() => {
    void api.get(`/stats/outcomes?days=${days}`).then(setOutcomes).catch(() => undefined);
    void api.get(`/stats/runnables?days=${days}`).then(setPer).catch(() => undefined);
    void api.get("/stats/failures").then(setFail).catch(() => undefined);
  }, [days]);

  const series = useMemo(() => {
    const byDay = new Map<string, Record<string, number>>();
    for (let i = days - 1; i >= 0; i--) {
      const d = new Date(Date.now() - i * 86400_000).toISOString().slice(0, 10);
      byDay.set(d, {});
    }
    for (const o of outcomes) { const m = byDay.get(o.day); if (m) m[o.outcome] = o.n; }
    return [...byDay.entries()];
  }, [outcomes, days]);
  const max = Math.max(1, ...series.map(([, m]) => Object.values(m).reduce((a, b) => a + b, 0)));
  const totals = OUTCOMES.map((o) => [o, outcomes.filter((x) => x.outcome === o).reduce((a, b) => a + b.n, 0)] as const);

  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <div className="rn-seg">
          {[7, 30, 90, 365].map((d) => <button key={d} className={days === d ? "rn-seg--on" : ""} onClick={() => setDays(d)}>{d} days</button>)}
        </div>
      </div>

      <section className="rn-card">
        <div className="rn-card__title">Run outcomes per day</div>
        <svg className="rn-bars" viewBox={`0 0 ${series.length * 10} 100`} preserveAspectRatio="none" role="img"
          aria-label="Runs per day by outcome">
          {series.map(([day, m], i) => {
            let y = 100;
            return OUTCOMES.map((o) => {
              const h = ((m[o] ?? 0) / max) * 100;
              y -= h;
              return h ? <rect key={day + o} x={i * 10 + 1} y={y} width={8} height={h} className={`rn-bar rn-bar--${o}`}>
                <title>{day} · {o}: {m[o]}</title></rect> : null;
            });
          })}
        </svg>
        <div className="rn-legend">{totals.map(([o, n]) => <span key={o}><i className={`rn-swatch rn-bar--${o}`} />{o} {n}</span>)}</div>
      </section>

      <section className="rn-card">
        <div className="rn-card__title">Per runnable (last {days} days)</div>
        <table className="rn-table">
          <thead><tr><th>Runnable</th><th>Runs</th><th>Success</th><th>Failed</th><th>Median</th><th>p95</th><th>Uptime</th>
            <th>Restarts</th><th>Avg CPU</th><th>Peak RAM</th><th>Peak GPU</th><th>Last ok</th></tr></thead>
          <tbody>
            {per.filter((r) => r.runs).map((r) => (
              <tr key={r.id}>
                <td>{r.name}<div className="rn-dim">{r.kind} · {r.category}</div></td>
                <td className="rn-mono">{r.runs}</td>
                <td className="rn-mono">{r.success_rate === null ? "—" : `${Math.round(r.success_rate * 100)}%`}</td>
                <td className="rn-mono">{r.failed + r.crashed + r.timeout || ""}</td>
                <td className="rn-mono">{fmtDuration(r.median_s)}</td>
                <td className="rn-mono">{fmtDuration(r.p95_s)}</td>
                <td className="rn-mono">{r.uptime_s === null ? "—" : fmtDuration(r.uptime_s)}</td>
                <td className="rn-mono">{r.restarts || ""}</td>
                <td className="rn-mono">{r.avg_cpu_pct === null ? "—" : `${Math.round(r.avg_cpu_pct)}%`}</td>
                <td className="rn-mono">{fmtBytes(r.peak_mem)}</td>
                <td className="rn-mono">{fmtBytes(r.peak_gpu_mem)}</td>
                <td className="rn-mono">{fmtShort(r.last_ok)}</td>
              </tr>
            ))}
            {!per.some((r) => r.runs) && <tr><td colSpan={12} className="rn-dim">No runs in this period.</td></tr>}
          </tbody>
        </table>
      </section>

      <section className="rn-card">
        <div className="rn-card__title">Failures, crash loops and missed starts</div>
        {fail.events.map((e) => <div key={`e${e.id}`} className="rn-fail"><b>{e.kind}</b> <span className="rn-mono">{fmtWhen(e.ts)}</span> {e.message}</div>)}
        {fail.runs.map((r) => (
          <div key={r.id} className="rn-fail">
            <b>{r.name}</b> {r.outcome}{r.exit_code !== null ? ` (exit ${r.exit_code})` : ""} <span className="rn-mono">{fmtWhen(r.started_at)}</span>
            {r.tail?.length ? <pre className="rn-fail__tail">{r.tail.join("\n")}</pre> : null}
          </div>
        ))}
        {!fail.events.length && !fail.runs.length && <div className="rn-dim">Nothing failed.</div>}
      </section>
    </div>
  );
}
