// Move a runnable to another category (an existing one, or a new name).
import { useMemo, useState } from "react";

import { Button, Field, Input, Modal } from "@vwsq/react";

import { api, Runnable } from "../api";

export function MoveDialog({ r, all, onClose, onDone }: { r: Runnable; all: Runnable[]; onClose: () => void; onDone: (cat: string) => void }) {
  const cats = useMemo(() => [...new Set(all.map((x) => x.category))].sort(), [all]);
  const [cat, setCat] = useState(r.category);
  const [err, setErr] = useState<string | null>(null);
  const go = (c: string) => {
    const name = c.trim();
    if (!name) return;
    api.post("/runnables/bulk", { ids: [r.id], category: name }).then(() => onDone(name)).catch((e) => setErr(e.message));
  };
  return (
    <Modal open size="sm" title={`Move ${r.name}`} onClose={onClose} footer={<>
      {err && <span className="rn-form__error">{err}</span>}
      <Button onClick={onClose}>Cancel</Button>
      <Button variant="primary" disabled={!cat.trim() || cat.trim() === r.category} onClick={() => go(cat)}>Move</Button>
    </>}>
      <div className="rn-chips">
        {cats.map((c) => (
          <button key={c} type="button" className={`rn-chip ${c === cat ? "rn-chip--on" : ""}`} onClick={() => setCat(c)}
            onDoubleClick={() => go(c)}>{c}</button>
        ))}
      </div>
      <Field label="Or a new category"><Input value={cat} onChange={(e) => setCat(e.target.value)}
        onKeyDown={(e) => e.key === "Enter" && go(cat)} /></Field>
    </Modal>
  );
}
