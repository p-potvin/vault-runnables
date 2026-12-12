// The Windows-task importer: how a task's action becomes a script, and what a task becomes as a runnable.
import assert from "node:assert/strict";
import { test } from "node:test";

import { Store } from "../db";
import { apply, toCandidate, unwrap } from "../importer";

test("conhost --headless powershell -File: the script and its arguments", () => {
  assert.deepEqual(unwrap("C:\\Windows\\System32\\conhost.exe",
    "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File \"C:\\Github Repos\\gw\\Start Gateway.ps1\" -Port 8700"),
    { script: "C:\\Github Repos\\gw\\Start Gateway.ps1", args: "-Port 8700" });
  assert.deepEqual(unwrap("\"C:\\Windows\\System32\\conhost.exe\"", "--headless \"C:\\PS 7\\pwsh.exe\" -File a.ps1"),
    { script: "a.ps1", args: "" });
});

test("a -Command stays a command, even with Out-File -Append inside (Sat 28 Nov 2026)", () => {
  const args = "-NoProfile -Command \"& 'C:\\x\\sync.ps1' *>&1 | Out-File -Append C:\\x\\sync.log\"";
  const u = unwrap("powershell.exe", args);
  assert.equal(u.script, "powershell.exe");
  assert.equal(u.args, args);
  assert.match(u.note!, /-Command/);
});

test("PowerShell with neither -File nor -Command is kept whole", () => {
  const u = unwrap("powershell.exe", "-NoProfile -EncodedCommand AAAA");
  assert.equal(u.script, "powershell.exe");
  assert.ok(u.note);
});

test("python: the .py after its flags; -m is kept as a command", () => {
  assert.deepEqual(unwrap("C:\\venv\\Scripts\\python.exe", "-u -X utf8 \"C:\\a b\\serve.py\" --port 1"),
    { script: "C:\\a b\\serve.py", args: "--port 1" });
  const m = unwrap("pythonw.exe", "-m http.server 8000");
  assert.equal(m.script, "pythonw.exe");
  assert.equal(m.args, "-m http.server 8000");
  assert.match(m.note!, /-m module/);
  assert.deepEqual(unwrap("python.exe", "-W ignore C:\\a\\gui.pyw"), { script: "C:\\a\\gui.pyw", args: "" });
  assert.deepEqual(unwrap("python.exe", "-Xutf8 -B s.py"), { script: "s.py", args: "" }, "-X glued to its value");
  // a long run of flags and no script returns at once (CodeQL: the old regex backtracked exponentially here)
  const t0 = Date.now();
  assert.equal(unwrap("python.exe", "-wa ".repeat(5000) + "x").script, "python.exe");
  assert.ok(Date.now() - t0 < 1000);
});

test("cmd /c a batch file; anything else as is", () => {
  assert.deepEqual(unwrap("cmd.exe", "/c \"C:\\t\\run all.bat\" now"), { script: "C:\\t\\run all.bat", args: "now" });
  assert.deepEqual(unwrap("C:\\tools\\agent.exe", " --serve "), { script: "C:\\tools\\agent.exe", args: "--serve" });
});

const task = (extra: Record<string, unknown> = {}) => ({
  path: "\\VaultWares\\Files Index", name: "Files Index", folder: "\\VaultWares\\", state: "Ready", description: "d",
  execute: "powershell.exe", arguments: "-File \"C:\\Users\\me\\Desktop\\Github Repos\\vault-explorer\\index.ps1\"",
  workingDirectory: "", limit: "PT0S", author: "",
  triggers: [{ kind: "MSFT_TaskLogonTrigger", start: "", enabled: true, daysInterval: 0, weeksInterval: 0, daysOfWeek: 0, interval: "" }],
  ...extra,
});

test("a task becomes a proposal: project from the repo folder, category from the task folder, server on login", () => {
  const c = toCandidate(task(), new Set());
  assert.equal(c.proposal.project, "vault-explorer");
  assert.equal(c.proposal.category, "VaultWares");
  assert.equal(c.proposal.kind, "server");
  assert.equal(c.proposal.enabled, true);
  assert.deepEqual(c.proposal.triggers.map((t) => t.type), ["login"]);
  assert.equal(c.exists, false);
  assert.equal(toCandidate(task({ folder: "\\" }), new Set(["files index"])).proposal.category, "Root");
  assert.equal(toCandidate(task(), new Set(["files index"])).exists, true);
});

test("a disabled Windows task is proposed disabled", () => {
  const c = toCandidate(task({ state: "Disabled" }), new Set());
  assert.equal(c.proposal.enabled, false);
  assert.ok(c.proposal.notes.some((n) => /disabled/.test(n)));
});

test("importing a disabled task creates a disabled runnable; an enabled one stays enabled", async () => {
  const store = new Store(":memory:");
  const switchedOff: string[] = [];
  const disable = async (folder: string, name: string) => { switchedOff.push(folder + name); };
  const res = await apply(store, [
    toCandidate(task({ path: "\\VaultWares\\Off", name: "Off", state: "Disabled" }), new Set()),
    toCandidate(task({ path: "\\VaultWares\\On", name: "On", state: "Ready" }), new Set()),
  ], disable);
  assert.ok(res.every((r) => r.ok), JSON.stringify(res));
  const byName = new Map(store.runnables().map((r) => [r.name, r]));
  assert.equal(byName.get("Off")?.enabled, false);
  assert.equal(byName.get("On")?.enabled, true);
  assert.deepEqual(switchedOff, ["\\VaultWares\\Off", "\\VaultWares\\On"], "both Windows tasks are left disabled");
  assert.equal(store.triggers(byName.get("Off")!.id).every((t) => t.enabled), true, "its triggers are kept, held by the runnable");
});
