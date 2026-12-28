// The core error of a failed run, from extracts of real logs (paths and names replaced).
import assert from "node:assert/strict";
import { test } from "node:test";

import { coreError, Ended } from "../core-error";

const E = (s: string) => s.split("\n").map((text) => ({ stream: "E", text }));
const S = (...t: string[]) => t.map((text) => ({ stream: "S", text }));
const failed: Ended = { outcome: "failed", exit_code: 1 };
const is = (got: ReturnType<typeof coreError>, type: string | null, message: string, file: string | null = null, line: number | null = null) =>
  assert.deepEqual(got, { type, message, file, line });

test("Python: the last exception, at the last line of our own code", () => {
  is(coreError(E(`Traceback (most recent call last):
  File "C:\\app\\main.py", line 40, in main
    d = load(line)
  File "C:\\python\\Lib\\json\\decoder.py", line 354, in raw_decode
    obj, end = self.scan_once(s, idx)
               ^^^^^^^^^^^^^^^^^^^^^
json.decoder.JSONDecodeError: Unterminated string starting at: line 1 column 344 (char 343)`), failed),
  "JSONDecodeError", "Unterminated string starting at: line 1 column 344 (char 343)", "C:\\app\\main.py", 40);
  // no traceback header, and a summary printed after it
  is(coreError([...E(`  File "C:\\app\\tool.py", line 169
    elif not root.is_dir():
    ^^^^
SyntaxError: invalid syntax`), { stream: "O", text: "worker exit 1" }], failed), "SyntaxError", "invalid syntax", "C:\\app\\tool.py", 169);
});

test("Python run by PowerShell: its lines are cut at 120 columns", () => {
  is(coreError(E(`python.exe : Traceback (most recent call last):
At C:\\app\\start.ps1:25 char:5
+     & $python @args 2>&1
    + CategoryInfo          : NotSpecified: (Traceback (most recent call last)::String) [], RemoteException
    + FullyQualifiedErrorId : NativeCommandError
 
  File "C:\\app\\config.py", line 140, in 
_parse
    low=low,
        ^^^
NameError: name 'low' is not defined. Did you mean: 'slow'?`), failed), "NameError", "name 'low' is not defined. Did you mean: 'slow'?", "C:\\app\\config.py", 140);
});

test("PowerShell: the message over several lines, and a command's own words", () => {
  const tail = `    + CategoryInfo          : NotSpecified: (x:String) [], RemoteException
    + FullyQualifiedErrorId : NativeCommandError
 `;
  is(coreError(E(`docker : failed to connect to the docker API; check if the path is 
correct and if the daemon is running: The system cannot find the file 
specified.
At C:\\app\\fleet.ps1:30 char:1
+ docker info 2>$null | Out-Null
+ ~~~~~~~~~~~
${tail}`), failed), "docker", "failed to connect to the docker API; check if the path is correct and if the daemon is running: The system cannot find the file specified.", "C:\\app\\fleet.ps1", 30);
  is(coreError(E(` Container one Started 
Error response from daemon: ports are not available
docker compose up failed (exit 1).
At C:\\app\\fleet.ps1:43 char:28
+ ... { throw "docker compose up failed (exit $LASTEXITCODE)." }
    + CategoryInfo          : OperationStopped: (x:String) [], RuntimeException
    + FullyQualifiedErrorId : docker compose up failed (exit 1).`), failed), "PowerShell", "Error response from daemon: ports are not available", "C:\\app\\fleet.ps1", 43);
  is(coreError(E(`python.exe : [error] low cannot exceed high
At C:\\app\\start.ps1:25 
char:5
+     & $python
${tail}`), failed), "python", "[error] low cannot exceed high", "C:\\app\\start.ps1", 25);
});

test("Node: the error's code or name, and the first line of our own code", () => {
  is(coreError(E(`node:internal/modules/cjs/loader:1228
  throw err;
  ^

Error: Cannot find module 'express'
    at Module._resolve (node:internal/modules/cjs/loader:1225:15)
    at Object.<anonymous> (C:\\app\\server.js:3:17)

Node.js v24.1.0`), failed), "Error", "Cannot find module 'express'", "C:\\app\\server.js", 3);
  is(coreError(E(`Error [ERR_X]: listen EADDRINUSE
    at file:///C:/app/main.mjs:9:2`), failed), "ERR_X", "listen EADDRINUSE", "C:/app/main.mjs", 9);
});

test("no exception: the line that says it, not the counts or the requests", () => {
  const O = (s: string) => s.split("\n").map((text) => ({ stream: "O", text }));
  is(coreError(O(`Sat, 19 Dec 2026 09:00 Found 1 file(s)
Sat, 19 Dec 2026 09:00     ERROR status= The operation has timed out
Sat, 19 Dec 2026 09:00     partial: 0 sent, 1 failed. File kept for retry.
Sat, 19 Dec 2026 09:00 Done. sent=0 errors=1`), failed), null, "The operation has timed out");
  is(coreError(O(`Thu, 10 Dec 2026 02:17:33 crawl: exit 3 blocked; paused 1 h
Thu, 10 Dec 2026 02:18:02 crawl: end {"requests": 43, "stopped": "6 of 11 exits blocked", "error": 0}`), failed), null, "6 of 11 exits blocked");
  is(coreError(O(`INFO:     Uvicorn running on http://127.0.0.1:8092
INFO:     127.0.0.1:1515 - "GET /v1/models HTTP/1.1" 404 Not Found`), failed), null, "Exit code 1, no error printed. Last line: INFO: Uvicorn running on http://127.0.0.1:8092");
  is(coreError(S("start (schedule): x", "end: failed (exit 1)"), failed), null, "Exit code 1, and it printed nothing here");
});

test("ended from outside: the reason, whatever error the log still holds", () => {
  const old = E(`  File "C:\\app\\a.py", line 1\nValueError: handled long ago`);
  is(coreError(old, { outcome: "crashed", exit_code: 0x40010004 }), null, "Ended by Windows: sign-out or restart");
  is(coreError(old, { outcome: "crashed", exit_code: -1 }), null, "Ended with code -1, usually stopped by another program");
  is(coreError(S("timeout after 3600 s: stopping"), { outcome: "timeout", exit_code: null }), null, "Stopped at its time limit (60 min)");
  is(coreError(old, { outcome: "crashed", exit_code: 1, note: "runner stopped while it ran" }), null, "Cut short: the runner itself stopped while it ran");
  const long = [...old, ...Array.from({ length: 60 }, (_, i) => ({ stream: "O", text: `step ${i}` }))];
  is(coreError(long, failed), null, "Exit code 1, no error printed. Last line: step 59");
});
