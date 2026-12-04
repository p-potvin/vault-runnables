// Ports in use on this PC, with their process, command line and the runnable whose job owns the process. OS and
// common-program listeners are hidden by default (operator, Thu 03 Dec 2026): what is left is VaultWares.
import { useEffect, useState } from "react";

import { Button, IconCopy, IconRefresh, IconSearch, Modal } from "@vwsq/react";

import { api } from "../api";

interface Row { proto: string; address: string; port: number; pid: number; process: string; scope: string; runnable: string | null; command: string }
interface Data { listening: Row[]; hidden: number; declared_idle: Array<{ port: number; runnable: string }> }

export function Ports() {
  const [data, setData] = useState<Data | null>(null);
  const [q, setQ] = useState("");
  const [tcpOnly, setTcpOnly] = useState(true);
  const [all, setAll] = useState(false);
  const [cmd, setCmd] = useState<Row | null>(null);
  const load = () => api.get<Data>(`/ports${all ? "?all=1" : ""}`).then(setData).catch(() => undefined);
  useEffect(() => { void load(); }, [all]);
  const rows = (data?.listening ?? []).filter((r) => (!tcpOnly || r.proto === "TCP")
    && (!q || `${r.port} ${r.process} ${r.runnable ?? ""} ${r.address} ${r.command}`.toLowerCase().includes(q.toLowerCase())));
  return (
    <div className="rn-page">
      <div className="rn-toolbar">
        <label className="rn-search"><IconSearch size={14} /><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by port, process, runnable, command" /></label>
        <label className="rn-check"><input type="checkbox" checked={tcpOnly} onChange={(e) => setTcpOnly(e.target.checked)} />TCP only</label>
        <label className="rn-check"><input type="checkbox" checked={all} onChange={(e) => setAll(e.target.checked)} />Show system and common programs</label>
        <span className="rn-toolbar__meta">{rows.length} shown{!all && data?.hidden ? ` · ${data.hidden} system hidden` : ""}</span>
        <button className="rn-btn rn-btn--quiet" onClick={() => void load()}><IconRefresh size={14} />Refresh</button>
      </div>
      <table className="rn-table rn-table--fixed">
        <colgroup><col style={{ width: 70 }} /><col style={{ width: 56 }} /><col style={{ width: 130 }} /><col style={{ width: 100 }} />
          <col style={{ width: 150 }} /><col style={{ width: 64 }} /><col style={{ width: 170 }} /><col /></colgroup>
        <thead><tr><th>Port</th><th>Proto</th><th>Address</th><th>Reach</th><th>Process</th><th>PID</th><th>Runnable</th><th>Command line</th></tr></thead>
        <tbody>
          {rows.map((r) => (
            <tr key={`${r.proto}${r.address}${r.port}`} className={r.scope === "all interfaces" ? "rn-row-warn" : ""}>
              <td className="rn-mono">{r.port}</td><td>{r.proto}</td><td className="rn-mono rn-ellipsis" title={r.address}>{r.address}</td>
              <td>{r.scope}</td><td className="rn-ellipsis" title={r.process}>{r.process}</td><td className="rn-mono">{r.pid}</td>
              <td className="rn-ellipsis" title={r.runnable ?? ""}>{r.runnable ?? ""}</td>
              <td>{r.command
                ? <button className="rn-cmd" title="Show the whole command line" onClick={() => setCmd(r)}>{r.command}</button>
                : <span className="rn-dim">—</span>}</td>
            </tr>
          ))}
          {data?.declared_idle.map((d) => (
            <tr key={`idle${d.port}`} className="rn-row-dim">
              <td className="rn-mono">{d.port}</td><td colSpan={5}>declared, nothing listening</td><td>{d.runnable}</td><td />
            </tr>
          ))}
        </tbody>
      </table>
      {cmd && (
        <Modal open size="wide" title={`${cmd.process} · PID ${cmd.pid} · port ${cmd.port}`} onClose={() => setCmd(null)} footer={<>
          <Button onClick={() => void navigator.clipboard.writeText(cmd.command)}><IconCopy size={14} />Copy</Button>
          <Button variant="primary" onClick={() => setCmd(null)}>Close</Button>
        </>}>
          <pre className="rn-cmd__full">{cmd.command}</pre>
        </Modal>
      )}
    </div>
  );
}
