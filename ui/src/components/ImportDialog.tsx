// First run: Windows scheduled tasks from \, \VaultWares, \tubevision, \HealthLedger, \Prom-King QA, \AutoBackup,
// with what each would become. Ticked ones are created and their Windows task disabled (never deleted).
import { useEffect, useMemo, useState } from "react";

import { Button, Modal, Spinner } from "@vwsq/react";

import { api } from "../api";

interface Candidate {
  path: string; state: string; description: string; execute: string; arguments: string; exists: boolean;
  proposal: { name: string; project: string; category: string; kind: string; script: string; args: string; cwd: string;
    triggers: Array<{ type: string; start_at: string | null; repeat: string; every: number; days: number }>; enabled: boolean;
    notes: string[] };
}

const trig = (t: Candidate["proposal"]["triggers"][number]) => {
  if (t.type !== "datetime") return t.type === "login" ? "on login" : "manual";
  const hm = t.start_at ? new Date(t.start_at).toTimeString().slice(0, 5) : "";
  return t.repeat === "none" ? `once ${hm}` : t.repeat === "minutes" ? `every ${t.every} min` : t.repeat === "hourly" ? `every ${t.every} h`
    : t.repeat === "daily" ? `${t.every > 1 ? `every ${t.every} days` : "daily"} ${hm}` : t.repeat === "weekly" ? `weekly ${hm}` : `monthly ${hm}`;
};

export function ImportDialog({ onClose, onDone }: { onClose: () => void; onDone: (n: number) => void }) {
  const [list, setList] = useState<Candidate[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<Array<{ path: string; ok: boolean; message: string }> | null>(null);

  useEffect(() => {
    api.get<Candidate[]>("/import").then((l) => {
      setList(l);
      // pre-tick what is enabled and not imported yet
      setPicked(new Set(l.filter((c) => !c.exists && c.state !== "Disabled").map((c) => c.path)));
    }).catch((e) => setErr(e.message));
  }, []);

  const byFolder = useMemo(() => {
    const m = new Map<string, Candidate[]>();
    for (const c of list ?? []) m.set(c.proposal.category, [...(m.get(c.proposal.category) ?? []), c]);
    return [...m.entries()];
  }, [list]);

  const go = async () => {
    setBusy(true);
    try {
      const res = await api.post("/import", { paths: [...picked] });
      setResult(res);
      if (res.every((r: any) => r.ok)) onDone(res.length);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const toggle = (p: string) => { const n = new Set(picked); n.has(p) ? n.delete(p) : n.add(p); setPicked(n); };

  return (
    <Modal open size="wide" onClose={onClose} title="Import Windows scheduled tasks"
      footer={<>
        <span className="rn-dim" style={{ flex: 1 }}>{picked.size} selected · imported tasks are disabled in Windows, never deleted</span>
        <Button onClick={onClose}>Not now</Button>
        <Button variant="primary" loading={busy} disabled={!picked.size || !!result} onClick={go}>Import {picked.size}</Button>
      </>}>
      {err && <p className="rn-form__error">{err}</p>}
      {!list && !err && <p className="rn-dim"><Spinner size={14} /> Reading Task Scheduler…</p>}
      {result && result.filter((r) => !r.ok).map((r) => <p key={r.path} className="rn-form__error">{r.path}: {r.message}</p>)}
      {byFolder.map(([folder, items]) => (
        <div key={folder} className="rn-import">
          <div className="rn-form__section">{folder} <span className="rn-dim">({items.length})</span></div>
          {items.map((c) => (
            <label key={c.path} className={`rn-import__row ${c.exists ? "rn-import__row--done" : ""}`}>
              <input type="checkbox" disabled={c.exists} checked={picked.has(c.path)} onChange={() => toggle(c.path)} />
              <div>
                <div><b>{c.proposal.name}</b> <span className="rn-dim">{c.proposal.kind} · {c.proposal.project || "no project"} · {c.proposal.triggers.map(trig).join(", ")} · Windows: {c.state}{c.exists ? " · already a runnable" : ""}</span></div>
                <div className="rn-mono rn-dim">{c.proposal.script} {c.proposal.args}</div>
                {c.proposal.notes.map((n) => <div key={n} className="rn-note">{n}</div>)}
              </div>
            </label>
          ))}
        </div>
      ))}
    </Modal>
  );
}
