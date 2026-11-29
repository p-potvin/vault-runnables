// In-process events, forwarded to the UI over server-sent events (api.ts).
import { EventEmitter } from "node:events";

export interface LogLine { runId: number; runnableId: number; ts: string; stream: "O" | "E" | "S"; text: string }
export interface Alert { runnableId: number; name: string; kind: "failed" | "crash-loop" | "missed" | "timeout"; message: string }

class Bus extends EventEmitter {
  state(): void { this.emit("state"); }
  log(l: LogLine): void { this.emit("log", l); }
  alert(a: Alert): void { this.emit("alert", a); }
}

export const bus = new Bus();
bus.setMaxListeners(100);
