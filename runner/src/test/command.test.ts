// launchFor: how each kind of script is started. The operator only types the script; these flags are the runner's.
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

import { launchFor } from "../command";

test("a PowerShell script runs through -Command with UTF-8 output and its exit code", () => {
  const l = launchFor("C:\\Github Repos\\x\\Start Server.ps1", "-Port 8080", "");
  assert.equal(l.program, "powershell.exe");
  assert.equal(l.cwd, "C:\\Github Repos\\x", "the folder defaults to the script's");
  assert.equal(l.args, "-NoProfile -NonInteractive -ExecutionPolicy Bypass -Command " +
    "\"[Console]::OutputEncoding=[Text.Encoding]::UTF8; & 'C:\\Github Repos\\x\\Start Server.ps1' -Port 8080; exit $LASTEXITCODE\"");
});

test("a quote in a PowerShell path or argument is escaped, not split", () => {
  const l = launchFor("C:\\o'brien\\a.ps1", "-Name \"two words\"", "");
  assert.match(l.args, /& 'C:\\o''brien\\a\.ps1' -Name \\"two words\\"; exit/);
});

test("a .bat or .cmd runs through cmd /d /s /c", () => {
  const l = launchFor("C:\\tools dir\\sync.cmd", "--all", "D:\\elsewhere");
  assert.equal(l.program, "cmd.exe");
  assert.equal(l.args, "/d /s /c \"\"C:\\tools dir\\sync.cmd\" --all\"");
  assert.equal(l.cwd, "D:\\elsewhere", "an explicit folder wins");
});

test("python unbuffered, node, and anything else started directly", () => {
  assert.deepEqual(launchFor("C:\\nowhere-at-all\\srv.py", "", ""),
    { program: "python.exe", args: "-u C:\\nowhere-at-all\\srv.py", cwd: "C:\\nowhere-at-all" });
  assert.deepEqual(launchFor("C:\\a\\b.mjs", "x", ""), { program: "node.exe", args: "C:\\a\\b.mjs x", cwd: "C:\\a" });
  assert.deepEqual(launchFor("C:\\a\\tool.exe", " --serve ", "  "), { program: "C:\\a\\tool.exe", args: "--serve", cwd: "C:\\a" });
});

test("a .py uses the nearest .venv above it", { skip: process.platform !== "win32" && "Windows paths only" }, () => {
  const root = mkdtempSync(join(tmpdir(), "vr-launch-"));
  try {
    const py = join(root, ".venv", "Scripts", "python.exe");
    mkdirSync(join(root, ".venv", "Scripts"), { recursive: true });
    writeFileSync(py, "");
    mkdirSync(join(root, "src", "app"), { recursive: true });
    assert.equal(launchFor(join(root, "src", "app", "main.py"), "", "").program, py);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
