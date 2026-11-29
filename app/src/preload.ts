// The only bridge between the page and the app: API calls go through the main process (which holds the token),
// events come back on named channels.
import { contextBridge, ipcRenderer } from "electron";

const CHANNELS = ["state", "log", "alert", "runner", "window", "navigate", "create", "select"];

contextBridge.exposeInMainWorld("runnables", {
  api: (method: string, path: string, body?: unknown) => ipcRenderer.invoke("api", method, path, body),
  state: () => ipcRenderer.invoke("state"),
  on: (channel: string, fn: (payload: unknown) => void) => {
    if (!CHANNELS.includes(channel)) throw new Error(`unknown channel ${channel}`);
    const h = (_e: unknown, p: unknown) => fn(p);
    ipcRenderer.on(channel, h);
    return () => ipcRenderer.removeListener(channel, h);
  },
  win: (action: "minimize" | "maximize" | "close") => ipcRenderer.send("win", action),
  menu: (action: "open" | "create" | "statistics" | "close") => ipcRenderer.send("menu", action),
  openPath: (p: string) => ipcRenderer.invoke("open-path", p),
  showInFolder: (p: string) => ipcRenderer.invoke("show-in-folder", p),
});
