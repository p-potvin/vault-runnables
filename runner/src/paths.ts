// Where the runner keeps things. Everything is kept forever (operator, Sat 28 Nov 2026), so the data lives on G:.
import { execFileSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

export const ROOT = resolve(__dirname, "..", "..");                       // the repo / install folder
export const DATA = process.env.RUNNABLES_DATA ?? "G:\\Catalogs\\runnables";
export const DB_PATH = join(DATA, "runnables.db");
export const LOGS = join(DATA, "logs");
export const HELPER_BUILD = process.env.RUNNABLES_HELPER ?? join(ROOT, "helper", "target", "release", "runnables-spawn.exe");
// Runs use a staged copy (DATA\bin\runnables-spawn-<size>-<mtime>.exe): every live run holds its helper open, so the
// build output itself could not be rebuilt while servers run (found Sun 29 Nov 2026). stageHelper() sets it at start.
export let HELPER = HELPER_BUILD;

export function stageHelper(): string {
  try {
    const st = statSync(HELPER_BUILD);
    const bin = join(DATA, "bin");
    mkdirSync(bin, { recursive: true });
    const dest = join(bin, `runnables-spawn-${st.size}-${Math.round(st.mtimeMs)}.exe`);
    if (!existsSync(dest)) copyFileSync(HELPER_BUILD, dest);
    HELPER = dest;
  } catch {
    HELPER = HELPER_BUILD;                       // no build output to stage (tests): use it in place
  }
  return HELPER;
}
export const PORT = Number(process.env.RUNNABLES_PORT ?? 8760);
export const HOST = "127.0.0.1";

// The token guards an API that runs scripts elevated. It lives under ProgramData with an ACL of Administrators and
// SYSTEM only: a non-elevated process of the same user cannot read it (UAC filters the Administrators group).
export const SECRET_DIR = join(process.env.ProgramData ?? "C:\\ProgramData", "VaultWares", "runnables");
export const TOKEN_PATH = join(SECRET_DIR, "token");

export function ensureDirs(): void {
  for (const d of [DATA, LOGS, SECRET_DIR]) mkdirSync(d, { recursive: true });
}

export function token(): string {
  if (existsSync(TOKEN_PATH)) return readFileSync(TOKEN_PATH, "utf8").trim();
  const t = randomBytes(32).toString("hex");
  writeFileSync(TOKEN_PATH, t, "utf8");
  try {
    execFileSync("icacls", [TOKEN_PATH, "/inheritance:r", "/grant:r", "*S-1-5-32-544:F", "/grant:r", "*S-1-5-18:F"],
      { stdio: "ignore" });
  } catch {
    // icacls missing or not elevated: the token still works, the file just keeps inherited rights
  }
  return t;
}
