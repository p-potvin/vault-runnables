// A server's own log files: found by path or pattern, read from where the last read ended, whole lines only.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

import { Store } from "../db";
import { findLogs, readServerLog } from "../server-log";

const dir = mkdtempSync(join(tmpdir(), "rn-serverlog-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const put = (name: string, text: string | Buffer, day = 1) => {
  const p = join(dir, name);
  writeFileSync(p, text);
  utimesSync(p, new Date(2026, 11, day), new Date(2026, 11, day));
  return p;
};

test("patterns find dated files, newest first; variables are expanded; a missing folder is no error", async () => {
  const a = put("web-01.log", "a\n", 1);
  const b = put("web-02.log", "b\n", 2);
  put("web-02.txt", "not a log\n", 3);
  process.env.RN_TEST_LOGS = dir;
  assert.deepEqual((await findLogs(["%RN_TEST_LOGS%\\web-*.log".replace("\\", "/")])).map((f) => f.path.toLowerCase().slice(-10)), ["web-02.log", "web-01.log"]);
  assert.equal((await findLogs([a, a, b])).length, 2);
  assert.deepEqual(await findLogs([join(dir, "nowhere", "*.log"), join(dir, "none.log")]), []);
});

test("the next read gives only what was added; a line being written is shown apart, then whole", async () => {
  const p = put("live.log", "one\r\ntwo\nthr");
  const first = await readServerLog([p], {});
  assert.deepEqual([first.lines, first.partial, first.reset], [["one", "two"], "thr", true]);
  appendFileSync(p, "ee\n\u001b[31mfour\u001b[0m\n");
  const second = await readServerLog([p], { at: first.path!, from: first.next });
  assert.deepEqual([second.lines, second.partial, second.reset], [["three", "four"], "", false]);
  const third = await readServerLog([p], { at: second.path!, from: second.next });
  assert.deepEqual([third.lines, third.next], [[], second.next]);
});

test("a file started over, or a newer dated one, replaces what is shown; a chosen file stays", async () => {
  const p = put("day-1.log", "a long first line\n", 1);
  const one = await readServerLog([join(dir, "day-*.log")], {});
  put("day-1.log", "new\n", 1);
  const over = await readServerLog([join(dir, "day-*.log")], { at: one.path!, from: one.next });
  assert.deepEqual([over.lines, over.reset], [["new"], true]);
  put("day-2.log", "tomorrow\n", 2);
  const next = await readServerLog([join(dir, "day-*.log")], { at: over.path!, from: over.next });
  assert.deepEqual([next.lines, next.reset], [["tomorrow"], true]);
  assert.deepEqual((await readServerLog([join(dir, "day-*.log")], { pick: p })).lines, ["new"]);
});

test("a path outside the runnable's list is not read", async () => {
  const secret = put("secret.txt", "no\n");
  const r = await readServerLog([join(dir, "live.log")], { pick: secret });
  assert.deepEqual([r.path, r.lines], [null, []]);
});

test("a big log starts at its end, on a whole line; UTF-16 is read too", async () => {
  const big = put("big.log", Array.from({ length: 60_000 }, (_, i) => `line ${i} of the log`).join("\n") + "\n");
  const r = await readServerLog([big], { tail: 3 });
  assert.deepEqual(r.lines, ["line 59997 of the log", "line 59998 of the log", "line 59999 of the log"]);
  assert.match((await readServerLog([big], {})).lines[0], /^line \d+ of the log$/);
  const wide = put("wide.log", Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from("héllo\r\nwörld\r\n", "utf16le")]));
  assert.deepEqual((await readServerLog([wide], {})).lines, ["héllo", "wörld"]);
});

test("the store keeps a runnable's log files", () => {
  const store = new Store(join(dir, "t.db"));
  const id = store.saveRunnable({ name: "s", script: "s.ps1", kind: "server", log_files: ["a.log", "b-*.log"] });
  assert.deepEqual(store.runnable(id)!.log_files, ["a.log", "b-*.log"]);
  store.saveRunnable({ ...store.runnable(id)!, log_files: [] }, id);
  assert.deepEqual(store.runnable(id)!.log_files, []);
  store.db.close();
});
