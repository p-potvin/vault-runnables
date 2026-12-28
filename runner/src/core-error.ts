// What went wrong in a failed run, in one line (michael, Mon 28 Dec 2026: "the core error first"). Read from the end of its
// log: the last Python traceback, Node or PowerShell error; else the last line that reads like an error. Codes Windows gives
// a process it ended itself say more than any log line, so they come first. Nothing found: the exit code, and what the log
// does say. Nothing is made up.

export interface LogText { stream: string; text: string }
export interface CoreError { type: string | null; message: string; file: string | null; line: number | null }
export interface Ended { outcome: string; exit_code: number | null; note?: string | null }

/** Exit codes that are Windows' own (NTSTATUS), or that say the process did not end by itself. */
const CODES: Record<number, string> = {
  0x40010004: "Ended by Windows: sign-out or restart",
  0xffffffff: "Ended with code -1, usually stopped by another program",
  0xc0000005: "Crashed: access violation (native code)",
  0xc0000409: "Crashed: it aborted itself (native code)",
  0xc000000d: "Crashed: invalid parameter (native code)",
  0xc00000fd: "Crashed: stack overflow",
  0xc0000135: "Did not start: a DLL is missing",
  0xc0000142: "Did not start: a DLL failed to load",
  0xc000013a: "Interrupted (Ctrl+C or its console closed)",
  0xcfffffff: "Closed by Windows: it had stopped responding",
};

const NEAR = 40;                 // an error followed by more lines than this was handled: the program went on
const WRAP = 116;                // Windows PowerShell cuts what a program prints at 120 columns, and goes on on the next line
const STAMP = /^(?:\[?(?:\w{3}, )?(?:\d{4}-\d\d-\d\d|\d\d \w{3} \d{4})[T ]\d\d:\d\d(?::\d\d)?(?:[.,]\d+)?Z?\]?\s*)+/;
const ACCESS = /"(?:GET|POST|PUT|HEAD|DELETE|PATCH|OPTIONS) .* HTTP\/[\d.]+"/;
const LOUD = /^\W*(?:error|fatal|critical)\b|\b(?:ERROR|FATAL|CRITICAL)\b|\bfailed:|\berror:/;
const BAD = /\b(?:error|failed|failure|fatal|exception|refus\w+|denied|timed out|cannot|can't|could not|couldn't|unable to|not found|not reachable|unreachable|missing|blocked|expired|invalid)\b/i;
const NONE = /\b(?:errors?|failed|failures?|missing)["']?\s*[=:]\s*(?:\d+|\[\]|null|none|false)\b|\b(?:0|no) (?:errors?|failures?|failed)\b/gi;
const LIBRARY = /site-packages|node_modules|[\\/]Lib[\\/]|<frozen|^node:/i;

const found = (message: string, type: string | null = null, file: string | null = null, line: number | null = null): CoreError =>
  ({ type, message: message.replace(/\s+/g, " ").trim().slice(0, 400), file, line });
const place = (at: Array<{ file: string; line: number }>) => [...at].reverse().find((p) => !LIBRARY.test(p.file)) ?? at[at.length - 1];

/** `Type: message` at the end of a traceback, and the last file of ours in it. */
function python(lines: string[]): { at: number; error: CoreError } | null {
  for (let i = lines.length - 1; i >= 0; i--) {
    const m = lines[i].match(/^(?:[\w]+\.)*([A-Z]\w*)(?:: (.*)|:?)$/);
    if (!m || (m[2] === undefined && !/(?:Error|Exception|Interrupt|Exit|Expired)$/.test(m[1]))) continue;
    const files: Array<{ file: string; line: number }> = [];
    let k = i - 1;
    for (; k >= 0 && i - k < 400; k--) {
      const f = lines[k].match(/^\s+File "(.+?)", line (\d+)/);
      if (f) files.unshift({ file: f[1], line: Number(f[2]) });
      else if (/Traceback \(most recent call last\)/.test(lines[k]) || (/^\S/.test(lines[k]) && !/^[\w<>.]+$/.test(lines[k]))) break;
    }
    if (!files.length) continue;
    let message = m[2] ?? "";
    for (let n = i; lines[n].length >= WRAP && lines[n].length <= 120 && lines[n + 1] && /^\S/.test(lines[n + 1]); n++) message += ` ${lines[n + 1]}`;
    const p = place(files);
    return { at: i, error: found(message, m[1], p.file, p.line) };
  }
  return null;
}

/** `Error: message` with its "at" lines. */
function node(lines: string[]): { at: number; error: CoreError } | null {
  for (let i = lines.length - 1; i > 0; i--) {
    if (!/^\s+at .+/.test(lines[i])) continue;
    const files: Array<{ file: string; line: number }> = [];
    let k = i;
    for (; k >= 0 && /^\s+at /.test(lines[k]); k--) {
      const f = lines[k].match(/\(?((?:file:\/\/\/)?(?:[A-Za-z]:[\\/]|\/|node:)[^()]*?):(\d+):\d+\)?$/);
      if (f) files.push({ file: f[1].replace(/^file:\/\/\//, ""), line: Number(f[2]) });
    }
    for (let h = k; h >= 0 && k - h < 5; h--) {
      const m = lines[h].match(/(?:^|\s)([A-Z]\w*(?:Error|Exception)|Error)(?: \[(\w+)\])?: (.*)$/);
      if (m) { const p = files.length ? place(files) : null; return { at: i, error: found(m[3], m[2] ?? m[1], p?.file ?? null, p?.line ?? null) }; }
    }
    i = k + 1;
  }
  return null;
}

/** The message above PowerShell's "At file.ps1:12 char:3". */
function powershell(lines: string[]): { at: number; error: CoreError } | null {
  let end = lines.length - 1;
  while (end >= 0 && !/^\s*\+ FullyQualifiedErrorId/.test(lines[end])) end--;
  if (end < 0) return null;
  let at = end;
  while (at >= 0 && end - at < 12 && !/^At .+/.test(lines[at])) at--;
  const p = `${lines[at] ?? ""} ${lines[at + 1] ?? ""}`.match(/^At (.+?):(\d+)\s+char:/);
  const id = (lines[end].split("FullyQualifiedErrorId :")[1] ?? "").trim();
  if (at < 1 || !lines[at].startsWith("At ")) return { at: end, error: found(id, "PowerShell") };
  // the message is one line, or several cut at 120 columns: up to the "command : " that starts it
  let from = at - 1;
  while (from > 0 && at - from < 6 && !/^[\w.-]+ : /.test(lines[from]) && lines[from - 1].trim() && !/^\s*\+ /.test(lines[from - 1])) from--;
  if (!/^[\w.-]+ : /.test(lines[from])) from = at - 1;
  const m = lines.slice(from, at).join(" ").match(/^([\w.-]+) : (.*)$/);
  let message = m ? m[2] : lines.slice(from, at).join(" ");
  // a script that only says its command failed: the command's own words are just above
  if (!m && /\bexit(?:ed)?(?: code)? \(?-?\d+/i.test(message) && from > 0 && BAD.test(lines[from - 1])) message = lines[from - 1];
  return { at: end, error: found(message, m ? m[1].replace(/\.exe$/i, "") : "PowerShell", p?.[1] ?? null, p ? Number(p[2]) : null) };
}

/** The last line that reads like an error; one that shouts it before one that only mentions it. */
function spoken(lines: string[]): CoreError | null {
  const bare = lines.slice(-NEAR).map((l) => l.replace(STAMP, "").trim()).filter((l) => l && !ACCESS.test(l));
  const said = (re: RegExp) => [...bare].reverse().find((l) => re.test(l.replace(NONE, "")));
  const line = said(LOUD) ?? said(BAD);
  if (!line) return null;
  const why = line.match(/"(?:stopped|error|message|reason)": "((?:[^"\\]|\\.)+)"/);     // a summary written as JSON
  return found(why ? why[1] : line.replace(/^\W*(?:error|fatal|critical)\b[\]:\s-]*(?:status=\s*)?/i, ""));
}

export function coreError(log: LogText[], run: Ended): CoreError {
  const code = run.exit_code;
  const system = log.filter((l) => l.stream === "S").map((l) => l.text);
  if (run.outcome === "timeout") return found([...system].reverse().find((t) => /^timeout after/.test(t))?.replace(/^timeout after (\d+) s.*/, (_a, s) => `Stopped at its time limit (${Number(s) % 60 ? `${s} s` : `${Number(s) / 60} min`})`) ?? "Stopped at its time limit");
  if (run.note && /runner stopped/i.test(run.note)) return found("Cut short: the runner itself stopped while it ran");
  if (code !== null && CODES[code >>> 0]) return found(CODES[code >>> 0]);

  const lines = log.filter((l) => l.stream !== "S").map((l) => l.text.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "").replace(/\s+$/, ""));
  const after = (i: number) => lines.slice(i + 1).filter((l) => l.trim() && !/^\s*\+ /.test(l)).length;
  const ps = powershell(lines);
  const all = [python(lines), node(lines), ps && !/^Traceback \(/.test(ps.error.message) ? ps : null]
    .filter((x): x is { at: number; error: CoreError } => x !== null && after(x.at) <= NEAR).sort((a, b) => b.at - a.at);
  if (all.length) return all[0].error;
  const said = spoken(lines);
  if (said) return said;
  const last = [...lines].reverse().find((l) => l.trim() && !ACCESS.test(l));
  return found(last ? `Exit code ${code ?? "unknown"}, no error printed. Last line: ${last.replace(STAMP, "").trim()}` : `Exit code ${code ?? "unknown"}, and it printed nothing here`);
}
