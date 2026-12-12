// nextFire: every repeat kind. Dates are built in local time, like the triggers themselves, so the tests hold in any
// time zone (CI runs in UTC, the PC in Eastern).
import assert from "node:assert/strict";
import { test } from "node:test";

import { nextFire } from "../schedule";

const at = (y: number, mo: number, d: number, h = 0, mi = 0) => new Date(y, mo - 1, d, h, mi);
const trig = (repeat: string, start: Date | null, every = 1, days = 0) =>
  ({ type: "datetime" as const, start_at: start ? start.toISOString() : null, repeat: repeat as any, every, days });

test("manual, on login and a date-time with no start never fire on a schedule", () => {
  const now = at(2026, 12, 12, 12);
  assert.equal(nextFire({ ...trig("none", at(2026, 12, 13)), type: "manual" }, now), null);
  assert.equal(nextFire({ ...trig("none", at(2026, 12, 13)), type: "login" }, now), null);
  assert.equal(nextFire(trig("daily", null), now), null);
  assert.equal(nextFire({ ...trig("daily", null), start_at: "not a date" }, now), null);
});

test("once: the start while it is ahead, then nothing", () => {
  const start = at(2026, 12, 13, 9);
  assert.deepEqual(nextFire(trig("none", start), at(2026, 12, 12, 12)), start);
  assert.equal(nextFire(trig("none", start), at(2026, 12, 13, 9)), null, "strictly after: the start itself is past");
  assert.equal(nextFire(trig("none", start), at(2026, 12, 14)), null);
});

test("every N minutes and every N hours step from the start", () => {
  const start = at(2026, 12, 12, 10, 0);
  assert.deepEqual(nextFire(trig("minutes", start, 15), at(2026, 12, 12, 10, 20)), at(2026, 12, 12, 10, 30));
  assert.deepEqual(nextFire(trig("minutes", start, 15), at(2026, 12, 12, 10, 30)), at(2026, 12, 12, 10, 45));
  assert.deepEqual(nextFire(trig("hourly", start, 2), at(2026, 12, 12, 11, 59)), at(2026, 12, 12, 12, 0));
  assert.deepEqual(nextFire(trig("hourly", start, 1), at(2026, 12, 12, 9)), start, "before the start: the start");
});

test("daily keeps the wall-clock hour across months (and a daylight saving change)", () => {
  const start = at(2026, 1, 1, 8, 30);
  const n = nextFire(trig("daily", start), at(2026, 3, 15, 12))!;
  assert.deepEqual(n, at(2026, 3, 16, 8, 30));
  assert.equal(n.getHours(), 8);
  assert.deepEqual(nextFire(trig("daily", start, 3), at(2026, 1, 2)), at(2026, 1, 4, 8, 30));
});

test("weekly on chosen days", () => {
  const MON = 1 << 1, WED = 1 << 3;
  const start = at(2026, 12, 7, 9);                       // a Monday
  assert.deepEqual(nextFire(trig("weekly", start, 1, MON | WED), at(2026, 12, 7, 10)), at(2026, 12, 9, 9));
  assert.deepEqual(nextFire(trig("weekly", start, 1, MON | WED), at(2026, 12, 9, 10)), at(2026, 12, 14, 9));
  // a start on a day that is not ticked waits for the first ticked one
  assert.deepEqual(nextFire(trig("weekly", at(2026, 12, 8, 9), 1, MON), at(2026, 12, 1)), at(2026, 12, 14, 9));
  // no days ticked: the start's own weekday
  assert.deepEqual(nextFire(trig("weekly", start, 1, 0), at(2026, 12, 7, 10)), at(2026, 12, 14, 9));
});

test("every 2 weeks counts from the start's week", () => {
  const start = at(2026, 12, 7, 9);                       // Monday
  assert.deepEqual(nextFire(trig("weekly", start, 2, 1 << 1), at(2026, 12, 7, 10)), at(2026, 12, 21, 9));
});

test("monthly keeps the start's day, the last day when a month is shorter", () => {
  const start = at(2026, 1, 31, 7);
  assert.deepEqual(nextFire(trig("monthly", start), at(2026, 2, 1)), at(2026, 2, 28, 7));
  assert.deepEqual(nextFire(trig("monthly", start), at(2026, 2, 28, 8)), at(2026, 3, 31, 7), "back to the 31st after February");
  assert.deepEqual(nextFire(trig("monthly", start, 3), at(2026, 2, 1)), at(2026, 4, 30, 7));
});
