// Every port in use on this PC, with its process and the runnable that declares it.
import { useEffect, useState } from "react";

import { IconRefresh, IconSearch } from "@vwsq/react";

import { api } from "../api";

interface Row { proto: string; address: string; port: number; pid: number; process: string; scope: string; runnable: string | null }

export function Ports() {
  const [data, setData] = useState<{ listening: Row[]; declared_idle: Array<{ port: number; runnable: string }> } | null>(null);
  const [q, setQ] = useState("");
  const [tcpOnly, setTcpOnly] = useState(true);
  const load = () => api.get("/ports").then(setData).catch(() => undefined);
  useEffect(() => { void load(); }, []);
  const rows = (data?.listening ?? []).filter((r) => (!tcpOnly || r.proto === "TCP")
    && (!q || `${r.port} ${r.process} ${r.runnable ?? ""} ${r.address}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <label className="rn-search"><IconSearch size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by port, process, runnable" /></label>
        <label className="rn-check"><input type="checkbox" checked={tcpOnly} onChange={(e) => setTcpOnly(e.target.checked)} />TCP only</label>
        <span className="rn-toolbar__meta">{rows.length} shown</span>
        <button className="rn-btn rn-btn--quiet" onClick={() => void load()}><IconRefresh size={14} />Refresh</button>
      </div>
      <table className="rn-table">
        <thead><tr><th>Port</th><th>Proto</th><th>Address</th><th>Reach</th><th>Process</th><th>PID</th><th>Runnable</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.proto}${r.address}${r.port}`} className={r.scope === "all interfaces" ? "rn-row-warn" : ""}>
              <td className="rn-mono">{r.port}</td><td>{r.proto}</td><td className="rn-mono">{r.address}</td>
              <td>{r.scope}</td><td>{r.process}</td><td className="rn-mono">{r.pid}</td><td>{r.runnable ?? ""}</td>
            </tr>
          ))}
          {data?.declared_idle.map((d) => (
            <tr key={`idle${d.port}`} className="rn-row-dim">
              <td className="rn-mono">{d.port}</td><td colSpan={5}>declared, nothing listening</td><td>{d.runnable}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
