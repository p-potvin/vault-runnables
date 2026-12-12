// The archive: runnables set aside with their runs and logs kept. Restore puts one back in its category (its schedule
// starts again from now, nothing counts as missed); Delete removes it for good, through the usual confirmation.
import { useCallback, useEffect, useState } from "react";

import { Button, Modal, Spinner } from "@vwsq/react";
import { IconRestore, IconTrash } from "@vwsq/react";

import { api, fmtShort, Run, Runnable } from "../api";

export type Archived = Pick<Runnable, "id" | "name" | "description" | "project" | "category" | "kind" | "script" | "args"
  | "enabled"> & { updated_at: string; last_run: Run | null };

export function ArchivedDialog({ onClose, onRestored, onDelete }: {
  onClose: () => void; onRestored: (r: Archived) => void; onDelete: (r: Archived) => void;
}) {
  const [list, setList] = useState<Archived[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState<number | null>(null);

  const load = useCallback(() => {
    api.get<Archived[]>("/archived").then((l) => setList(l)).catch((e) => setErr(e.message));
  }, []);
  useEffect(load, [load]);

  const restore = async (r: Archived) => {
    setBusy(r.id);
    setErr(null);
    try {
      await api.post(`/runnables/${r.id}/archive`, { archived: false });
      setList((l) => (l ?? []).filter((x) => x.id !== r.id));
      onRestored(r);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(null);
    }
  };

  return (
    <Modal open size="wide" onClose={onClose} title="Archived runnables"
      footer={<>
        <span className="rn-dim" style={{ flex: 1 }}>Archived runnables keep their runs, statistics and logs. They do not run
          and their schedule is held.</span>
        <Button onClick={onClose}>Close</Button>
      </>}>
      {err && <p className="rn-form__error">{err}</p>}
      {!list && !err && <p className="rn-dim"><Spinner size={14} /> Reading the archive…</p>}
      {list && !list.length && <p className="rn-dim">Nothing is archived.</p>}
      {list?.map((r) => (
        <div key={r.id} className="rn-archived__row">
          <div className="rn-archived__main">
            <div><b>{r.name}</b> <span className="rn-dim">{r.category} · {r.kind}{r.project ? ` · ${r.project}` : ""}
              {r.enabled ? "" : " · disabled"} · archived {fmtShort(r.updated_at)}
              {r.last_run ? ` · last ${r.last_run.outcome} ${fmtShort(r.last_run.started_at)}` : " · never run"}</span></div>
            {r.description && <div className="rn-archived__desc">{r.description}</div>}
            <div className="rn-mono rn-dim rn-ellipsis">{r.script} {r.args}</div>
          </div>
          <div className="rn-archived__actions">
            <Button size="sm" variant="primary" icon={<IconRestore size={14} />} loading={busy === r.id}
              disabled={busy !== null} onClick={() => void restore(r)}>Restore</Button>
            <Button size="sm" variant="danger" icon={<IconTrash size={14} />} disabled={busy !== null}
              onClick={() => onDelete(r)}>Delete…</Button>
          </div>
        </div>
      ))}
    </Modal>
  );
}
