// Date-time triggers: a start moment plus a repeat (none / every N minutes / hourly / daily / weekly on chosen days /
// monthly). All in local time, like Task Scheduler.
import type { Trigger } from "./db";

const DAY = 86_400_000;

function addMonths(d: Date, n: number): Date {
  const r = new Date(d);
  const day = r.getDate();
  r.setDate(1);
  r.setMonth(r.getMonth() + n);
  const last = new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate();
  r.setDate(Math.min(day, last));
  return r;
}

/** The first fire time strictly after `after` (or at/after start when nothing has fired yet). */
export function nextFire(t: Pick<Trigger, "type" | "start_at" | "repeat" | "every" | "days">, after: Date): Date | null {
  if (t.type !== "datetime" || !t.start_at) return null;
  const start = new Date(t.start_at);
  if (isNaN(start.getTime())) return null;
  const every = Math.max(1, t.every || 1);
  if (start > after) {
    if (t.repeat !== "weekly" || !t.days || t.days & (1 << start.getDay())) return start;
  }
  switch (t.repeat) {
    case "none":
      return start > after ? start : null;
    case "minutes":
    case "hourly": {
      const step = (t.repeat === "minutes" ? every : every * 60) * 60_000;
      const k = Math.floor((after.getTime() - start.getTime()) / step) + 1;
      return new Date(start.getTime() + Math.max(k, 0) * step);
    }
    case "daily": {
      const step = every * DAY;
      let d = new Date(start);
      // whole days by calendar, not 24 h, so DST does not shift the hour
      const days = Math.floor((after.getTime() - start.getTime()) / step);
      if (days > 0) d.setDate(d.getDate() + days * every);
      while (d <= after) d.setDate(d.getDate() + every);
      return d;
    }
    case "weekly": {
      const mask = t.days || 1 << start.getDay();
      const d = new Date(after > start ? after : start);
      d.setHours(start.getHours(), start.getMinutes(), start.getSeconds(), 0);
      for (let i = 0; i < 7 * every + 8; i++) {
        if (d > after && d >= start && mask & (1 << d.getDay())) {
          // every N weeks, counted from the start's week
          const weeks = Math.floor((d.getTime() - start.getTime()) / (7 * DAY));
          if (weeks % every === 0) return new Date(d);
        }
        d.setDate(d.getDate() + 1);
      }
      return null;
    }
    case "monthly": {
      // counted from the start each time, so a start on the 31st is the 28th in February and the 31st again in March
      let k = 0;
      let d = new Date(start);
      while (d <= after) d = addMonths(start, ++k * every);
      return d;
    }
  }
  return null;
}

export function describe(t: Pick<Trigger, "type" | "start_at" | "repeat" | "every" | "days">): string {
  if (t.type === "manual") return "manual";
  if (t.type === "login") return "on login";
  if (!t.start_at) return "date-time";
  const s = new Date(t.start_at);
  const hm = s.toTimeString().slice(0, 5);
  const days = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  switch (t.repeat) {
    case "none": return `once ${s.toDateString().slice(4)} ${hm}`;
    case "minutes": return `every ${t.every} min`;
    case "hourly": return t.every > 1 ? `every ${t.every} h at :${hm.slice(3)}` : `hourly at :${hm.slice(3)}`;
    case "daily": return t.every > 1 ? `every ${t.every} days ${hm}` : `daily ${hm}`;
    case "weekly": {
      const mask = t.days || 1 << s.getDay();
      const picked = days.filter((_, i) => mask & (1 << i)).join(" ");
      return `${t.every > 1 ? `every ${t.every} wk` : "weekly"} ${picked} ${hm}`;
    }
    case "monthly": return `monthly day ${s.getDate()} ${hm}`;
  }
  return "date-time";
}
