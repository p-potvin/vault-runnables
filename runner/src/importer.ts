// First-run import of Windows scheduled tasks (operator, Sat 28 Nov 2026): the folders below are listed, the operator
// ticks what to import, imported tasks are disabled in Windows (never deleted) so they can be switched back on.
import { execFile } from "node:child_process";
import { win32 } from "node:path";
import { promisify } from "node:util";

import type { Kind, Repeat, Store, TriggerType } from "./db";
import { refreshNext } from "./scheduler";

const run = promisify(execFile);
const { basename, dirname } = win32;          // task paths are Windows paths, whatever the host running the tests

export const IMPORT_PATHS = ["\\", "\\VaultWares\\", "\\tubevision\\", "\\HealthLedger\\", "\\Prom-King QA\\", "\\AutoBackup\\"];
const SELF = "Runnables";

export interface Candidate {
  path: string;                     // \VaultWares\Media Sync
  state: string;
  description: string;
  execute: string;
  arguments: string;
  workingDirectory: string;
  proposal: {
    name: string; project: string; category: string; kind: Kind; script: string; args: string; cwd: string;
    triggers: Array<{ type: TriggerType; start_at: string | null; repeat: Repeat; every: number; days: number }>;
    enabled: boolean;               // false when the Windows task is disabled: the runnable comes in disabled too
    notes: string[];
  };
  exists: boolean;                  // a runnable with that name exists already
}

const PS = `
$ErrorActionPreference = 'SilentlyContinue'
$paths = @(${IMPORT_PATHS.map((p) => `'${p.replace(/'/g, "''")}'`).join(",")})
$out = foreach ($p in $paths) {
  foreach ($t in (Get-ScheduledTask -TaskPath $p)) {
    if ($t.TaskPath -ne $p) { continue }
    $a = @($t.Actions)[0]
    [pscustomobject]@{
      path = $t.TaskPath + $t.TaskName; name = $t.TaskName; folder = $t.TaskPath; state = [string]$t.State
      description = [string]$t.Description; execute = [string]$a.Execute; arguments = [string]$a.Arguments
      workingDirectory = [string]$a.WorkingDirectory; limit = [string]$t.Settings.ExecutionTimeLimit
      author = [string]$t.Author
      triggers = @($t.Triggers | ForEach-Object { [pscustomobject]@{
        kind = $_.CimClass.CimClassName; start = [string]$_.StartBoundary; enabled = [bool]$_.Enabled
        daysInterval = [int]$_.DaysInterval; weeksInterval = [int]$_.WeeksInterval; daysOfWeek = [int]$_.DaysOfWeek
        interval = [string]$_.Repetition.Interval } })
    }
  }
}
@($out) | ConvertTo-Json -Depth 5 -Compress
`;

/** Split "conhost --headless powershell ... -File X.ps1 rest" (or powershell / python / cmd) into script + args. */
export function unwrap(execute: string, args: string): { script: string; args: string; note?: string } {
  let exe = execute.replace(/^"|"$/g, "");
  let rest = args.trim();
  if (/conhost(\.exe)?$/i.test(exe)) {
    rest = rest.replace(/^--headless\s+/i, "");
    const m = rest.match(/^("[^"]+"|\S+)\s*(.*)$/);
    if (m) { exe = m[1].replace(/^"|"$/g, ""); rest = m[2]; }
  }
  if (/(powershell|pwsh)(\.exe)?$/i.test(exe)) {
    // -File as its own switch: "Out-File -Append" inside a -Command is not it (Media Sync, Sat 28 Nov 2026)
    if (/(^|\s)-Command\s/i.test(rest)) return { script: exe, args: rest, note: "PowerShell -Command: kept as a command" };
    const f = rest.match(/(?:^|\s)-File\s+("[^"]+"|\S+)\s*(.*)$/i);
    if (f) return { script: f[1].replace(/^"|"$/g, ""), args: f[2].trim() };
    return { script: exe, args: rest, note: "PowerShell without -File: kept as a command" };
  }
  if (/python(w)?(\.exe)?$/i.test(exe)) {
    // flags before the script, -X / -W with their value ("-X utf8" used to make the whole line a command); read one
    // token at a time rather than with one regex, which backtracks exponentially on a long run of flags
    let tail = rest;
    for (let m = tail.match(/^(-\S+)\s+/); m && !/^-[mc]$/.test(m[1]); m = tail.match(/^(-\S+)\s+/)) {
      tail = tail.slice(m[0].length);
      if (/^-[XW]$/.test(m[1])) tail = tail.replace(/^\S+\s*/, "");
    }
    const f = tail.match(/^("[^"]+\.pyw?"|\S+\.pyw?)(?:\s+(.*))?$/i);
    if (f) return { script: f[1].replace(/^"|"$/g, ""), args: (f[2] ?? "").trim() };
    return { script: exe, args: rest, note: /(^|\s)-m\s/.test(rest)
      ? "python -m module: kept as a command (interpreter + arguments)"
      : "python without a .py script: kept as a command (interpreter + arguments)" };
  }
  if (/cmd(\.exe)?$/i.test(exe)) {
    const f = rest.match(/\/c\s+("[^"]+\.(?:bat|cmd)"|\S+\.(?:bat|cmd))\s*(.*)$/i);
    if (f) return { script: f[1].replace(/^"|"$/g, ""), args: f[2].trim() };
  }
  return { script: exe, args: rest };
}

export function projectOf(script: string): string {
  const m = script.match(/\\(?:Github Repos|Prom-King)\\([^\\]+)/i);
  if (m) return m[1];
  const dir = basename(dirname(script));
  return dir && dir !== "." ? dir : "";
}

const DOW_FROM_PS = (d: number) => d;          // Task Scheduler: Sunday = 1, Monday = 2 ... same bit order as ours

function mapTriggers(trigs: any[], limit: string, notes: string[]) {
  const out: Candidate["proposal"]["triggers"] = [];
  for (const t of trigs ?? []) {
    if (!t.enabled) { notes.push(`a disabled ${t.kind} trigger was left out`); continue; }
    const start = t.start ? new Date(t.start).toISOString() : null;
    switch (t.kind) {
      case "MSFT_TaskLogonTrigger":
      case "MSFT_TaskBootTrigger":
        out.push({ type: "login", start_at: null, repeat: "none", every: 1, days: 0 });
        if (t.kind === "MSFT_TaskBootTrigger") notes.push("at startup became on login");
        break;
      case "MSFT_TaskDailyTrigger":
        out.push({ type: "datetime", start_at: start, repeat: "daily", every: t.daysInterval || 1, days: 0 });
        break;
      case "MSFT_TaskWeeklyTrigger":
        out.push({ type: "datetime", start_at: start, repeat: "weekly", every: t.weeksInterval || 1, days: DOW_FROM_PS(t.daysOfWeek) });
        break;
      case "MSFT_TaskTimeTrigger": {
        const iv = String(t.interval || "");
        const h = iv.match(/PT(\d+)H/), mi = iv.match(/PT(?:\d+H)?(\d+)M/), d = iv.match(/P(\d+)D/);
        if (h && !mi) out.push({ type: "datetime", start_at: start, repeat: "hourly", every: Number(h[1]), days: 0 });
        else if (mi || h) out.push({ type: "datetime", start_at: start, repeat: "minutes",
          every: (h ? Number(h[1]) * 60 : 0) + (mi ? Number(mi[1]) : 0), days: 0 });
        else if (d) out.push({ type: "datetime", start_at: start, repeat: "daily", every: Number(d[1]), days: 0 });
        else out.push({ type: "datetime", start_at: start, repeat: "none", every: 1, days: 0 });
        break;
      }
      default:
        notes.push(`${t.kind} has no equivalent (manual, on login, date-time only): left out`);
    }
  }
  if (!out.length) out.push({ type: "manual", start_at: null, repeat: "none", every: 1, days: 0 });
  return out;
}

/** What one Windows task (as the PowerShell above lists it) would become. `names`: existing runnables, lower case. */
export function toCandidate(t: any, names: Set<string>): Candidate {
  const notes: string[] = [];
  const u = unwrap(t.execute, t.arguments);
  if (u.note) notes.push(u.note);
  const triggers = mapTriggers(t.triggers, t.limit, notes);
  const noLimit = !t.limit || t.limit === "PT0S";
  const kind: Kind = noLimit && triggers.some((x) => x.type === "login") ? "server" : "job";
  const folder = String(t.folder).replace(/^\\|\\$/g, "") || "Root";
  // a task switched off in Windows stays switched off here (found Sun 29 Nov 2026: five came in enabled)
  const enabled = String(t.state) !== "Disabled";
  if (!enabled) notes.push("disabled in Windows: imported disabled");
  return {
    path: t.path, state: t.state, description: t.description, execute: t.execute, arguments: t.arguments,
    workingDirectory: t.workingDirectory, exists: names.has(String(t.name).toLowerCase()),
    proposal: { name: t.name, project: projectOf(u.script), category: folder, kind, script: u.script, args: u.args,
      cwd: t.workingDirectory || "", triggers, enabled, notes },
  };
}

export async function scan(store: Store): Promise<Candidate[]> {
  const res = await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", PS],
    { windowsHide: true, maxBuffer: 32 * 1024 * 1024 });
  const raw = JSON.parse(res.stdout.trim() || "[]");
  const list: any[] = Array.isArray(raw) ? raw : [raw];
  const names = new Set(store.runnables(true).map((r) => r.name.toLowerCase()));
  return list.filter((t) => t.name !== SELF && !/^(Microsoft|OneDrive|MicrosoftEdge|GoogleUpdate|NvTm|NVIDIA)/i.test(t.name))
    .map((t) => toCandidate(t, names));
}

/** Switch a Windows task off (never delete it), so the runner is the only one that starts it. */
async function disableWindowsTask(folder: string, name: string): Promise<void> {
  await run("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command",
    `Disable-ScheduledTask -TaskPath '${folder.replace(/'/g, "''")}' -TaskName '${name.replace(/'/g, "''")}' | Out-Null`],
    { windowsHide: true });
}

/** Create the chosen runnables and disable their Windows tasks. Returns what was done, task by task. */
export async function apply(store: Store, picks: Candidate[], disableTask = disableWindowsTask)
  : Promise<Array<{ path: string; ok: boolean; message: string }>> {
  const out: Array<{ path: string; ok: boolean; message: string }> = [];
  for (const c of picks) {
    const p = c.proposal;
    try {
      const id = store.saveRunnable({ ...p, description: c.description, source: c.path });
      store.setTriggers(id, p.triggers.map((t) => ({ ...t, enabled: true, next_at: null })));
      refreshNext(store, id);
      const enabled = p.enabled ?? c.state !== "Disabled";
      if (!enabled) store.setEnabled(id, false);
      const folder = c.path.slice(0, c.path.lastIndexOf("\\") + 1);
      const name = c.path.slice(c.path.lastIndexOf("\\") + 1);
      await disableTask(folder, name);
      store.event("import", `imported ${c.path}${enabled ? "" : " (disabled, as it was in Windows)"}; the Windows task is disabled`, id);
      out.push({ path: c.path, ok: true, message: enabled ? "imported, Windows task disabled" : "imported disabled, as it was in Windows" });
    } catch (e: any) {
      out.push({ path: c.path, ok: false, message: String(e?.message ?? e) });
    }
  }
  return out;
}
