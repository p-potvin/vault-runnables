// Create / edit a runnable. Fields from the operator's spec; the script is launched by the runner (no PowerShell
// flags to type), the folder defaults to the script's, the port is checked against runnables and live sockets.
import { useEffect, useMemo, useRef, useState } from "react";

import { Button, Field, Input, Modal, Select, Textarea } from "@vwsq/react";
import { IconPlus, IconTrash } from "@vwsq/react";

import { api, Kind, Repeat, Runnable, Trigger, TriggerType } from "../api";
import type { Editing } from "../App";

type Draft = {
  name: string; description: string; project: string; category: string; kind: Kind; script: string; args: string;
  cwd: string; port: string; env: Array<[string, string]>; depends_on: number[]; restart_delay_s: number;
  crash_limit: number; crash_window_s: number; timeout_s: string; notify: boolean; log_files: string; triggers: Trigger[];
};

const DAYS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

function localInput(iso: string | null): string {
  const d = iso ? new Date(iso) : new Date(Date.now() + 3600_000);
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function toDraft(r: Runnable | null): Draft {
  return {
    name: r?.name ?? "", description: r?.description ?? "", project: r?.project ?? "", category: r?.category ?? "",
    kind: r?.kind ?? "job", script: r?.script ?? "", args: r?.args ?? "", cwd: r?.cwd ?? "",
    port: r?.port ? String(r.port) : "", env: Object.entries(r?.env ?? {}), depends_on: r?.depends_on ?? [],
    restart_delay_s: r?.restart_delay_s ?? 30, crash_limit: r?.crash_limit ?? 5, crash_window_s: r?.crash_window_s ?? 600,
    timeout_s: r?.timeout_s ? String(r.timeout_s) : "", notify: r?.notify ?? true, log_files: (r?.log_files ?? []).join("\n"),
    triggers: r?.triggers.length ? r.triggers.map((t) => ({ ...t })) : [{ type: "manual", start_at: null, repeat: "none", every: 1, days: 0, enabled: true }],
  };
}

export function RunnableModal({ editing, all, onClose, onSaved }: {
  editing: Editing; all: Runnable[]; onClose: () => void; onSaved: (id: number, msg: string) => void;
}) {
  const r = editing.runnable;
  const [d, setD] = useState<Draft>(() => toDraft(r));
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [portCheck, setPortCheck] = useState<{ free: boolean; declared: any[]; live: any[] } | null>(null);
  const schedRef = useRef<HTMLDivElement>(null);
  const set = <K extends keyof Draft>(k: K, v: Draft[K]) => setD((x) => ({ ...x, [k]: v }));

  useEffect(() => { if (editing.focus === "schedule") schedRef.current?.scrollIntoView({ block: "start" }); }, [editing.focus]);

  // the port is checked as it is typed (debounced): another runnable declaring it, or something listening on it now
  useEffect(() => {
    const p = Number(d.port);
    if (!d.port || !Number.isInteger(p)) { setPortCheck(null); return; }
    const t = setTimeout(() => {
      api.get(`/ports/check?port=${p}${r ? `&except=${r.id}` : ""}`).then((c) => {
        // its own live process holding the port is not a conflict
        const own = r?.status === "running" && r.port === p;
        setPortCheck(own ? { ...c, free: !c.declared.length, live: [] } : c);
      }).catch(() => setPortCheck(null));
    }, 300);
    return () => clearTimeout(t);
  }, [d.port, r]);

  const categories = useMemo(() => [...new Set(all.map((x) => x.category))].sort(), [all]);
  const projects = useMemo(() => [...new Set(all.map((x) => x.project).filter(Boolean))].sort(), [all]);

  const save = async () => {
    setBusy(true);
    setErr(null);
    try {
      const body = {
        name: d.name, description: d.description, project: d.project, category: d.category, kind: d.kind,
        script: d.script.replace(/^"|"$/g, ""), args: d.args, cwd: d.cwd.replace(/^"|"$/g, ""),
        port: d.port ? Number(d.port) : null, env: Object.fromEntries(d.env.filter(([k]) => k.trim())),
        depends_on: d.depends_on, restart_delay_s: Number(d.restart_delay_s), crash_limit: Number(d.crash_limit),
        crash_window_s: Number(d.crash_window_s), timeout_s: d.timeout_s ? Number(d.timeout_s) : null, notify: d.notify,
        log_files: d.log_files.split("\n").map((x) => x.trim().replace(/^"|"$/g, "")).filter(Boolean),
        triggers: d.triggers.map((t) => ({ ...t, start_at: t.type === "datetime" ? new Date(t.start_at ?? Date.now()).toISOString() : null })),
      };
      const res = r ? await api.put(`/runnables/${r.id}`, body) : await api.post("/runnables", body);
      onSaved(res.id, r ? `${d.name} saved` : `${d.name} created`);
    } catch (e: any) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  };

  const archive = async () => {
    if (!r) return;
    await api.post(`/runnables/${r.id}/archive`, { archived: true });
    onSaved(r.id, `${r.name} archived (its runs and logs are kept)`);
  };

  const setTrig = (i: number, patch: Partial<Trigger>) => set("triggers", d.triggers.map((t, k) => (k === i ? { ...t, ...patch } : t)));

  return (
    <Modal open size="wide" onClose={onClose} title={r ? `Edit ${r.name}` : "New runnable"}
      footer={<>
        {r && <Button variant="danger" onClick={archive} icon={<IconTrash size={14} />}>Archive</Button>}
        <span style={{ flex: 1 }} />
        {err && <span className="rn-form__error">{err}</span>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" loading={busy} onClick={save} disabled={!d.name.trim() || !d.script.trim()}>{r ? "Save" : "Create"}</Button>
      </>}>
      <div className="vwsq-modal__grid">
        <Field label="Name" required><Input value={d.name} onChange={(e) => set("name", e.target.value)} autoFocus={!r} /></Field>
        <Field label="Kind" description={d.kind === "server" ? "stays up: restarted after it exits" : "runs, then ends"}>
          <Select value={d.kind} onChange={(e) => set("kind", e.target.value as Kind)}>
            <option value="job">Job</option><option value="server">Server</option>
          </Select>
        </Field>
        <Field label="Project">
          <Input value={d.project} list="rn-projects" onChange={(e) => set("project", e.target.value)} />
          <datalist id="rn-projects">{projects.map((p) => <option key={p} value={p} />)}</datalist>
        </Field>
        <Field label="Category">
          <Input value={d.category} list="rn-categories" placeholder="General" onChange={(e) => set("category", e.target.value)} />
          <datalist id="rn-categories">{categories.map((c) => <option key={c} value={c} />)}</datalist>
        </Field>
      </div>
      <Field label="Description"><Textarea value={d.description} rows={2} onChange={(e) => set("description", e.target.value)} /></Field>
      <Field label="Script to run" required description=".ps1, .py (the nearest .venv is used), .bat / .cmd, .js or an .exe; started elevated, no window">
        <Input mono value={d.script} placeholder="C:\path\to\script.ps1" onChange={(e) => set("script", e.target.value)} />
      </Field>
      <div className="vwsq-modal__grid">
        <Field label="Arguments" description="optional, passed as written"><Input mono value={d.args} onChange={(e) => set("args", e.target.value)} /></Field>
        <Field label="Folder to run in" description="empty = the script's folder"><Input mono value={d.cwd} onChange={(e) => set("cwd", e.target.value)} /></Field>
        <Field label="Port" error={portCheck && !portCheck.free
          ? [...portCheck.declared.map((x) => `declared by ${x.name}`), ...portCheck.live.map((x) => `in use by ${x.name} (pid ${x.pid}, ${x.address})`)].join("; ")
          : undefined} description={portCheck?.free ? "free" : "optional"}>
          <Input mono value={d.port} inputMode="numeric" onChange={(e) => set("port", e.target.value.replace(/\D/g, ""))} />
        </Field>
        {d.kind === "server" ? (
          <Field label="Restart" description={`after ${d.restart_delay_s} s; held after ${d.crash_limit} exits in ${Math.round(d.crash_window_s / 60)} min`}>
            <div className="rn-inline">
              <Input mono value={d.restart_delay_s} onChange={(e) => set("restart_delay_s", Number(e.target.value) || 0)} title="seconds before restarting" />
              <Input mono value={d.crash_limit} onChange={(e) => set("crash_limit", Number(e.target.value) || 1)} title="exits before holding" />
              <Input mono value={Math.round(d.crash_window_s / 60)} onChange={(e) => set("crash_window_s", (Number(e.target.value) || 1) * 60)} title="window, minutes" />
            </div>
          </Field>
        ) : (
          <Field label="Timeout" description="seconds; empty = none"><Input mono value={d.timeout_s} onChange={(e) => set("timeout_s", e.target.value.replace(/\D/g, ""))} /></Field>
        )}
      </div>

      {d.kind === "server" && (
        <Field label="Server log files" description="one per line, for servers that write their own log; %LOCALAPPDATA% and * in the file name work (logs\web-*.log)">
          <Textarea value={d.log_files} rows={2} spellCheck={false} onChange={(e) => set("log_files", e.target.value)} />
        </Field>
      )}

      <div ref={schedRef} className="rn-form__section">Schedule</div>
      {d.triggers.map((t, i) => (
        <div key={i} className="rn-trigger">
          <Select value={t.type} onChange={(e) => setTrig(i, { type: e.target.value as TriggerType,
            start_at: e.target.value === "datetime" ? t.start_at ?? new Date(Date.now() + 3600_000).toISOString() : null })}>
            <option value="manual">Manual</option><option value="login">On login</option><option value="datetime">Date and time</option>
          </Select>
          {t.type === "datetime" && <>
            <Input type="datetime-local" value={localInput(t.start_at)} onChange={(e) => setTrig(i, { start_at: new Date(e.target.value).toISOString() })} />
            <Select value={t.repeat} onChange={(e) => setTrig(i, { repeat: e.target.value as Repeat })}>
              <option value="none">once</option><option value="minutes">every N minutes</option><option value="hourly">every N hours</option>
              <option value="daily">every N days</option><option value="weekly">weekly</option><option value="monthly">every N months</option>
            </Select>
            {t.repeat !== "none" && <Input mono className="rn-trigger__n" value={t.every} onChange={(e) => setTrig(i, { every: Number(e.target.value) || 1 })} title="N" />}
            {t.repeat === "weekly" && <span className="rn-days">{DAYS.map((name, k) => (
              <button key={name} type="button" className={`rn-day ${t.days & (1 << k) ? "rn-day--on" : ""}`}
                onClick={() => setTrig(i, { days: t.days ^ (1 << k) })}>{name}</button>))}</span>}
          </>}
          <button type="button" className="rn-icon" aria-label="Remove" onClick={() => set("triggers", d.triggers.filter((_, k) => k !== i))}><IconTrash size={14} /></button>
        </div>
      ))}
      <div><Button size="sm" icon={<IconPlus size={14} />} onClick={() => set("triggers", [...d.triggers,
        { type: "datetime", start_at: new Date(Date.now() + 3600_000).toISOString(), repeat: "daily", every: 1, days: 0, enabled: true }])}>Add a trigger</Button></div>

      <div className="rn-form__section">Depends on</div>
      <div className="rn-chips">
        {all.filter((x) => x.id !== r?.id).map((x) => (
          <button key={x.id} type="button" className={`rn-chip ${d.depends_on.includes(x.id) ? "rn-chip--on" : ""}`}
            onClick={() => set("depends_on", d.depends_on.includes(x.id) ? d.depends_on.filter((y) => y !== x.id) : [...d.depends_on, x.id])}>
            {x.name}</button>
        ))}
        {all.length <= 1 && <span className="rn-dim">nothing else yet</span>}
      </div>
      <p className="rn-dim">Servers it depends on are started first (and their port waited for); jobs it depends on must end ok.</p>

      <div className="rn-form__section">Environment variables</div>
      {d.env.map(([k, v], i) => (
        <div key={i} className="rn-env">
          <Input mono value={k} placeholder="NAME" onChange={(e) => set("env", d.env.map((x, j) => (j === i ? [e.target.value, x[1]] : x)))} />
          <Input mono value={v} placeholder="value" onChange={(e) => set("env", d.env.map((x, j) => (j === i ? [x[0], e.target.value] : x)))} />
          <button type="button" className="rn-icon" aria-label="Remove" onClick={() => set("env", d.env.filter((_, j) => j !== i))}><IconTrash size={14} /></button>
        </div>
      ))}
      <div><Button size="sm" icon={<IconPlus size={14} />} onClick={() => set("env", [...d.env, ["", ""]])}>Add a variable</Button></div>

      <label className="rn-check"><input type="checkbox" checked={d.notify} onChange={(e) => set("notify", e.target.checked)} />
        Windows notification when it fails (crash loops and missed starts always notify)</label>
    </Modal>
  );
}
