// Statistics (operator, Sat 28 Nov 2026): outcomes over time, durations / uptime, resource use, failures and crash
// loops. Charts are plain SVG: no chart library to ship. Thu 03 Dec 2026: dates on the x axis, an instant tooltip,
// failures paged 30 at a time on scroll, every section collapsible (remembered, like the categories of the main tab).
import { ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";

import { IconChevronRight } from "@vwsq/react";

import { api, CoreError, fmtBytes, fmtDuration, fmtShort, fmtWhen } from "../api";

const OUTCOMES = ["ok", "failed", "crashed", "timeout", "killed", "skipped"] as const;
const FOLD_KEY = "rn.stats.collapsed";
const PAGE = 30;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** "2026-12-03" -> "03 Dec" (the axis) / "Thu, 03 Dec 2026" (the tooltip) */
const dayShort = (d: string) => `${d.slice(8, 10)} ${MONTHS[Number(d.slice(5, 7)) - 1]}`;
const dayLong = (d: string) => `${DAYS[new Date(`${d}T12:00:00Z`).getUTCDay()]}, ${dayShort(d)} ${d.slice(0, 4)}`;

/** What went wrong, then the place in our code. */
const said = (c: CoreError) => `${c.type ? `${c.type}: ` : ""}${c.message}`;
/** The same failure several times in a row (same runnable, same error) is one entry: the latest, and how many. */
function grouped(items: any[]): Array<{ x: any; n: number; first: string }> {
  const out: Array<{ x: any; n: number; first: string }> = [];
  for (const x of items) {
    const top = out[out.length - 1];
    if (top && x.type === "run" && top.x.type === "run" && x.core && top.x.core && x.runnable_id === top.x.runnable_id
      && x.outcome === top.x.outcome && said(x.core) === said(top.x.core)) { top.n++; top.first = x.started_at; } else out.push({ x, n: 1, first: x.started_at });
  }
  return out;
}

function useFolds(): [Set<string>, (k: string) => void] {
  const [folds, setFolds] = useState<Set<string>>(() => {
    try { return new Set(JSON.parse(localStorage.getItem(FOLD_KEY) ?? "[]")); } catch { return new Set(); }
  });
  const toggle = (k: string) => setFolds((cur) => {
    const n = new Set(cur);
    n.has(k) ? n.delete(k) : n.add(k);
    try { localStorage.setItem(FOLD_KEY, JSON.stringify([...n])); } catch { /* private mode */ }
    return n;
  });
  return [folds, toggle];
}

function Fold({ id, title, meta, folds, toggle, children }: {
  id: string; title: string; meta?: ReactNode; folds: Set<string>; toggle: (k: string) => void; children: ReactNode;
}) {
  const open = !folds.has(id);
  return (
    <section className="rn-card rn-card--fold">
      <button className="rn-group__head" aria-expanded={open} onClick={() => toggle(id)}>
        <IconChevronRight size={14} className={`rn-chevron ${open ? "rn-chevron--open" : ""}`} />
        <span className="rn-card__title">{title}</span>
        {meta && <span className="rn-group__meta">{meta}</span>}
      </button>
      {open && <div className="rn-card__body">{children}</div>}
    </section>
  );
}

export function Statistics() {
  const [days, setDays] = useState(30);
  const [outcomes, setOutcomes] = useState<Array<{ day: string; outcome: string; n: number }>>([]);
  const [per, setPer] = useState<any[]>([]);
  const [fail, setFail] = useState<any[]>([]);
  const [more, setMore] = useState(true);
  const [tip, setTip] = useState<{ i: number; x: number; w: number } | null>(null);
  const [folds, toggle] = useFolds();
  const loading = useRef(false);
  const sentinel = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    void api.get(`/stats/outcomes?days=${days}`).then(setOutcomes).catch(() => undefined);
    void api.get(`/stats/runnables?days=${days}`).then(setPer).catch(() => undefined);
  }, [days]);
  const loadMore = useCallback((reset = false) => {
    if (loading.current) return;
    loading.current = true;
    const offset = reset ? 0 : fail.length;
    api.get<{ items: any[]; more: boolean }>(`/stats/failures?limit=${PAGE}&offset=${offset}`)
      .then((r) => { const items = r.items ?? []; setFail((cur) => (reset ? items : [...cur, ...items])); setMore(!!r.more); })
      .catch(() => setMore(false))
      .finally(() => { loading.current = false; });
  }, [fail.length]);
  useEffect(() => { loadMore(true); }, []);
  // the next 30 when the end of the list scrolls into view
  useEffect(() => {
    const el = sentinel.current;
    if (!el || !more) return;
    const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) loadMore(); }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore, more, folds]);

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

      <Fold id="outcomes" title="Run outcomes per day" folds={folds} toggle={toggle}>
        <div className="rn-chart" onMouseLeave={() => setTip(null)}>
          <svg className="rn-bars" viewBox={`0 0 ${series.length * 10} 100`} preserveAspectRatio="none" role="img"
            aria-label="Runs per day by outcome">
            {series.map(([day, m], i) => {
              let y = 100;
              return [
                <rect key={`hit${day}`} x={i * 10} y={0} width={10} height={100} className="rn-bar-hit"
                  onMouseEnter={(e) => {
                    const box = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
                    setTip({ i, x: ((i + 0.5) / series.length) * box.width, w: box.width });
                  }} />,
                ...OUTCOMES.map((o) => {
                  const h = ((m[o] ?? 0) / max) * 100;
                  y -= h;
                  return h ? <rect key={day + o} x={i * 10 + 1} y={y} width={8} height={h} className={`rn-bar rn-bar--${o}`}
                    pointerEvents="none" /> : null;
                }),
              ];
            })}
          </svg>
          {tip && series[tip.i] && (() => {
            const [day, m] = series[tip.i];
            const shown = OUTCOMES.filter((o) => m[o]);
            return (
              // beside the bar, inside the chart (Mon 07 Dec 2026: above it, it clipped at the top of the page); on the
              // right half it opens to the left
              <div className={`rn-tip ${tip.x > tip.w / 2 ? "rn-tip--left" : ""}`} style={{ left: tip.x, top: 4 }}>
                <b>{dayLong(day)}</b>
                {shown.length ? shown.map((o) => <div key={o}><i className={`rn-bar--${o}`} />{o} {m[o]}</div>)
                  : <div>no runs</div>}
              </div>
            );
          })()}
          <div className="rn-axis">
            {series.map(([day], i) => {
              const every = Math.max(1, Math.ceil(series.length / 10));
              return (series.length - 1 - i) % every === 0
                ? <span key={day} style={{ left: `${((i + 0.5) / series.length) * 100}%` }}>{dayShort(day)}</span> : null;
            })}
          </div>
        </div>
        <div className="rn-legend">{totals.map(([o, n]) => <span key={o}><i className={`rn-swatch rn-bar--${o}`} />{o} {n}</span>)}</div>
      </Fold>

      <Fold id="per" title={`Per runnable (last ${days} days)`} folds={folds} toggle={toggle}>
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
      </Fold>

      <Fold id="failures" title="Failures, crash loops and missed starts" folds={folds} toggle={toggle}
        meta={fail.length ? `${fail.length}${more ? "+" : ""} shown` : ""}>
        {grouped(fail).map(({ x, n, first }) => x.type === "event"
          ? <div key={`e${x.id}`} className="rn-fail"><b>{x.kind}</b> <span className="rn-mono">{fmtWhen(x.ts)}</span> {x.message}</div>
          : (
            <div key={`r${x.id}`} className="rn-fail">
              <b>{x.name}</b> {x.outcome}{x.exit_code !== null ? ` (exit ${x.exit_code})` : ""} <span className="rn-mono">{fmtWhen(x.started_at)}</span>
              {n > 1 && <span className="rn-state rn-state--alert" title={`The first of these: ${fmtWhen(first)}`}>{n} times in a row</span>}
              {x.core && <div className="rn-fail__core">{x.core.type && <span>{x.core.type}: </span>}{x.core.message}</div>}
              {x.core?.file && <div className="rn-mono rn-dim" title={x.core.file}>{x.core.file.split(/[\\/]/).slice(-2).join("\\")}, line {x.core.line}</div>}
              {x.tail?.length ? <details open={!x.core}><summary>End of the log</summary><pre className="rn-fail__tail">{x.tail.join("\n")}</pre></details> : null}
            </div>
          ))}
        {!fail.length && !more && <div className="rn-dim">Nothing failed.</div>}
        {more && <div ref={sentinel} className="rn-more" />}
        {more && <div className="rn-dim rn-mono">loading…</div>}
      </Fold>
    </div>
  );
}
