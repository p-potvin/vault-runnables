// The log files a server writes itself. Most server scripts send their server's output to a file of its own, so the
// run's log holds only the few lines the launcher printed (michael, Sat 26 Dec 2026: "have the option of showing the
// server's logs"). A runnable lists its files (log_files): full paths, %VARIABLES% expanded, * and ? in the file name
// for dated logs. These files are only ever read.
import { promises as fs } from "node:fs";
import { basename, dirname, join } from "node:path";

export interface LogFile { path: string; size: number; modified: string }
export interface ServerLog {
  files: LogFile[];            // newest first
  path: string | null;         // the file these lines come from
  lines: string[];
  partial: string;             // the last line, still being written: it comes again, whole, with a later read
  next: number;                // ask from here next time
  reset: boolean;              // the lines replace what was shown (first read, another file, a file started over)
}

const CHUNK = 512 * 1024;      // at most this much is read at once
const MAX_FILES = 30;

const expand = (p: string): string => p.replace(/%([^%]+)%/g, (all, name) => process.env[name] ?? all);

/** The files that exist now for these paths, newest first. */
export async function findLogs(patterns: string[]): Promise<LogFile[]> {
  const found = new Map<string, LogFile>();
  for (const raw of patterns) {
    const pattern = expand(raw.trim());
    if (!pattern) continue;
    let paths = [pattern];
    const name = basename(pattern);
    if (/[*?]/.test(name)) {
      const re = new RegExp(`^${name.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".")}$`, "i");
      const dir = dirname(pattern);
      paths = (await fs.readdir(dir).catch(() => [] as string[])).filter((f) => re.test(f)).map((f) => join(dir, f));
    }
    for (const path of paths) {
      const st = await fs.stat(path).catch(() => null);
      if (st?.isFile()) found.set(path.toLowerCase(), { path, size: st.size, modified: st.mtime.toISOString() });
    }
  }
  return [...found.values()].sort((a, b) => b.modified.localeCompare(a.modified)).slice(0, MAX_FILES);
}

/**
 * One read. `pick` is the file asked for (none: the newest, so a dated log is followed into the next day); `at` and
 * `from` say what the caller already shows. Only files found through the patterns are ever read.
 */
export async function readServerLog(patterns: string[], ask: { pick?: string; at?: string; from?: number; tail?: number }): Promise<ServerLog> {
  const files = await findLogs(patterns);
  const file = ask.pick ? files.find((f) => f.path === ask.pick) : files[0];
  if (!file) return { files, path: null, lines: [], partial: "", next: 0, reset: true };
  const handle = await fs.open(file.path, "r");
  try {
    const size = (await handle.stat()).size;
    const bom = Buffer.alloc(2);
    await handle.read(bom, 0, 2, 0);
    const wide = bom[0] === 0xff && bom[1] === 0xfe;       // Windows PowerShell's >> writes UTF-16
    const from = ask.from ?? 0;
    const reset = ask.at !== file.path || from > size;
    let start = reset ? Math.max(0, size - CHUNK) : from;
    if (wide) start -= start % 2;
    const buf = Buffer.alloc(Math.min(CHUNK, size - start));
    const { bytesRead } = await handle.read(buf, 0, buf.length, start);
    const text = (b: Buffer) => b.toString(wide ? "utf16le" : "utf8").replace(/^\uFEFF/, "").replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "");
    const newline = wide ? buf.lastIndexOf("\n", undefined, "utf16le") : buf.lastIndexOf(0x0a);
    // a line longer than a whole chunk is not waited for
    const end = newline >= 0 ? newline + (wide ? 2 : 1) : bytesRead < CHUNK ? 0 : bytesRead;
    const lines = text(buf.subarray(0, end)).split(/\r?\n/);
    if (lines[lines.length - 1] === "") lines.pop();
    if (reset && start > 0) lines.shift();                 // cut in the middle by the chunk
    return { files, path: file.path, lines: lines.slice(-(ask.tail ?? 5000)), partial: text(buf.subarray(end, bytesRead)),
      next: start + end, reset };
  } finally {
    await handle.close();
  }
}
