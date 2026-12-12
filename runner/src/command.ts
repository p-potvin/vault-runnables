// From "script to run" to a program and a command-line tail. The operator only gives the script; how it is launched
// (PowerShell flags, which Python) is decided here, so the form never shows it.
import { existsSync } from "node:fs";
import { win32 } from "node:path";

// Windows paths whatever the host (the runner only runs on Windows; the tests in CI may not)
const { dirname, extname, join } = win32;

export interface Launch { program: string; args: string; cwd: string }

const q = (s: string): string => (/[\s"]/.test(s) ? `"${s.replace(/"/g, '\\"')}"` : s);

/** The nearest .venv\Scripts\python.exe at or above the script's folder, else python.exe on PATH. */
export function pythonFor(script: string): string {
  let d = dirname(script);
  for (let i = 0; i < 6; i++) {
    const p = join(d, ".venv", "Scripts", "python.exe");
    if (existsSync(p)) return p;
    const up = dirname(d);
    if (up === d) break;
    d = up;
  }
  return "python.exe";
}

export function launchFor(script: string, args: string, cwd: string): Launch {
  const dir = cwd.trim() || dirname(script);
  const ext = extname(script).toLowerCase();
  const tail = args.trim();
  switch (ext) {
    case ".ps1": {
      // -Command rather than -File so the output can be switched to UTF-8 first (the log would hold OEM code page
      // text otherwise). The script's arguments are PowerShell syntax already, so they follow the call as written.
      const lit = `'${script.replace(/'/g, "''")}'`;
      const inner = `[Console]::OutputEncoding=[Text.Encoding]::UTF8; & ${lit}${tail ? " " + tail : ""}; exit $LASTEXITCODE`;
      return {
        program: "powershell.exe",
        args: `-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command "${inner.replace(/"/g, '\\"')}"`,
        cwd: dir,
      };
    }
    case ".bat":
    case ".cmd":
      return { program: "cmd.exe", args: `/d /s /c "${q(script)}${tail ? " " + tail : ""}"`, cwd: dir };
    case ".py":
      return { program: pythonFor(script), args: `-u ${q(script)}${tail ? " " + tail : ""}`, cwd: dir };
    case ".js":
    case ".mjs":
      return { program: "node.exe", args: `${q(script)}${tail ? " " + tail : ""}`, cwd: dir };
    default:                                           // an .exe, or anything Windows can start directly
      return { program: script, args: tail, cwd: dir };
  }
}
