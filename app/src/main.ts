// The tray app: a client of the runner. Closing it never touches running runnables.
// - tray icon: double-click opens the window maximized; right-click opens a small styled menu window
//   (a native menu cannot colour its header line, operator Sat 28 Nov 2026)
// - Ctrl+Alt+L opens the window from anywhere
// - the renderer never sees the token: every API call and the event stream go through this process
import { app, BrowserWindow, globalShortcut, ipcMain, nativeImage, Notification, screen, shell, Tray } from "electron";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { networkCode, shouldRetry } from "./net";

const API = `http://127.0.0.1:${process.env.RUNNABLES_PORT ?? 8760}/api`;
const TOKEN_PATH = join(process.env.ProgramData ?? "C:\\ProgramData", "VaultWares", "runnables", "token");
const UI = join(__dirname, "..", "ui", "index.html");
const DEV_URL = process.env.RUNNABLES_DEV_URL;            // vite dev server, when developing the UI

let win: BrowserWindow | null = null;
let menu: BrowserWindow | null = null;
let tray: Tray | null = null;
let lastState: any[] = [];
let unseenFailures = 0;

function token(): string {
  try { return readFileSync(TOKEN_PATH, "utf8").trim(); } catch { return ""; }
}

async function api(method: string, path: string, body?: unknown): Promise<any> {
  let res: Response;
  for (let attempt = 1; ; attempt++) {
    try {
      res = await fetch(API + path, {
        method, headers: { "x-runnables-token": token(), "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      break;
    } catch (e: any) {
      if (attempt < 3 && shouldRetry(method, e)) { await new Promise((r) => setTimeout(r, 250 * attempt)); continue; }
      throw new Error(`runner unreachable (${networkCode(e) || e?.message || "fetch failed"}) on ${method} ${path}`);
    }
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error ?? `${res.status}`);
  return data;
}

function load(w: BrowserWindow, hash = "") {
  if (DEV_URL) void w.loadURL(DEV_URL + (hash ? `#${hash}` : ""));
  else void w.loadFile(UI, { hash });
}

// The window is built once, hidden, when the app starts (Mon 07 Dec 2026: a double-click on the tray waited for a cold
// renderer, ~0.3-0.6 s, plus the tray menu the first click had opened). Opening it is then only show(); closing it (the
// title bar, Alt+F4, the taskbar) hides it, so it is never built twice.
let quitting = false;
function createMain(): BrowserWindow {
  const w = new BrowserWindow({
    width: 1400, height: 900, show: false, frame: false, backgroundColor: "#EDECE8", title: "Runnables",
    icon: ICONS.app, webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
  });
  load(w);
  // development check: RUNNABLES_SNAPSHOT=<file.png> saves what the window shows a few seconds after it opens
  if (process.env.RUNNABLES_SELECT) {
    w.webContents.once("did-finish-load", () => setTimeout(() =>
      w.webContents.send("select", Number(process.env.RUNNABLES_SELECT)), 1500));
  }
  if (process.env.RUNNABLES_SNAPSHOT) {
    setTimeout(async () => {
      const img = await w.webContents.capturePage();
      require("node:fs").writeFileSync(process.env.RUNNABLES_SNAPSHOT!, img.toPNG());
    }, Number(process.env.RUNNABLES_SNAPSHOT_DELAY ?? 6000));
  }
  w.on("maximize", () => w.webContents.send("window", { maximized: true }));
  w.on("unmaximize", () => w.webContents.send("window", { maximized: false }));
  w.on("close", (e) => { if (!quitting) { e.preventDefault(); w.hide(); } });
  return w;
}

function openMain(tab?: string) {
  unseenFailures = 0;
  updateTray();
  menu?.hide();
  if (!win || win.isDestroyed()) win = createMain();
  if (tab) win.webContents.send("navigate", tab);
  const show = () => { win!.maximize(); win!.show(); win!.focus(); };
  if (win.webContents.isLoading()) win.once("ready-to-show", show);
  else show();
}

function openMenu() {
  if (!menu || menu.isDestroyed()) {
    menu = new BrowserWindow({
      width: 260, height: 196, show: false, frame: false, resizable: false, skipTaskbar: true, alwaysOnTop: true,
      backgroundColor: "#F8F7F4", webPreferences: { preload: join(__dirname, "preload.js"), contextIsolation: true, sandbox: true },
    });
    load(menu, "/tray-menu");
    menu.on("blur", () => menu?.hide());
  }
  // above the tray icon, inside the work area
  const b = tray!.getBounds();
  const wa = screen.getDisplayNearestPoint({ x: b.x, y: b.y }).workArea;
  const [w, h] = menu.getSize();
  const x = Math.min(Math.max(b.x + b.width / 2 - w / 2, wa.x), wa.x + wa.width - w);
  const y = b.y > wa.y + wa.height / 2 ? b.y - h - 4 : b.y + b.height + 4;
  menu.setPosition(Math.round(x), Math.round(y));
  menu.webContents.send("state", lastState);
  menu.show();
  menu.focus();
}

// the app's mark (assets/icon.svg, rasterised by assets/make_icons.py): the tray uses tray.ico (tray-alert.ico when a
// failure has not been seen yet), the window and taskbar icon.ico. Windows picks the size it needs from the .ico.
const ASSETS = join(__dirname, "..", "..", "assets");
const ICONS = {
  app: nativeImage.createFromPath(join(ASSETS, "icon.ico")),
  tray: nativeImage.createFromPath(join(ASSETS, "tray.ico")),
  trayAlert: nativeImage.createFromPath(join(ASSETS, "tray-alert.ico")),
};
function iconImage(alert = false): Electron.NativeImage {
  return alert ? ICONS.trayAlert : ICONS.tray;
}

function summary(): string {
  const running = lastState.filter((r) => r.status === "running").length;
  const failed = lastState.filter((r) => ["failed", "crashed", "timeout"].includes(r.last_run?.outcome) && r.status !== "running"
    || r.status === "blocked").length;
  return `${running} running${failed ? ` · ${failed} failed` : ""}`;
}

function updateTray() {
  if (!tray) return;
  tray.setImage(iconImage(unseenFailures > 0));
  tray.setToolTip(`Runnables — ${summary()}`);
}

// the runner's event stream, re-opened when it drops (runner restarting)
async function follow() {
  for (;;) {
    try {
      const res = await fetch(API + "/stream", { headers: { "x-runnables-token": token() } });
      if (!res.ok || !res.body) throw new Error(String(res.status));
      broadcast("runner", { up: true });
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = "";
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i: number;
        while ((i = buf.indexOf("\n\n")) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          const ev = block.match(/^event: (.*)$/m)?.[1];
          const data = block.match(/^data: (.*)$/m)?.[1];
          if (!ev || !data) continue;
          const payload = JSON.parse(data);
          if (ev === "state") { lastState = payload; updateTray(); }
          if (ev === "alert") onAlert(payload);
          broadcast(ev, payload);
        }
      }
    } catch {
      // runner not up yet
    }
    broadcast("runner", { up: false });
    await new Promise((r) => setTimeout(r, 3000));
  }
}

function broadcast(channel: string, payload: unknown) {
  for (const w of [win, menu]) if (w && !w.isDestroyed()) w.webContents.send(channel, payload);
}

function onAlert(a: { runnableId: number; name: string; kind: string; message: string }) {
  if (!win?.isFocused()) unseenFailures++;
  updateTray();
  if (Notification.isSupported()) {
    const n = new Notification({ title: a.kind === "crash-loop" ? "Runnable stopped restarting" : "Runnable needs attention",
      body: a.message, icon: ICONS.app });
    n.on("click", () => { openMain(); win?.webContents.send("select", a.runnableId); });
    n.show();
  }
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.setAppUserModelId("ca.vaultwares.runnables");
  app.on("second-instance", () => openMain());
  app.on("window-all-closed", () => { /* stay in the tray */ });

  app.whenReady().then(() => {
    tray = new Tray(iconImage());
    tray.setToolTip("Runnables");
    // a left click opens the menu only if no second click follows: a double-click goes straight to the window
    let clickTimer: NodeJS.Timeout | null = null;
    tray.on("double-click", () => { if (clickTimer) clearTimeout(clickTimer); clickTimer = null; openMain(); });
    tray.on("right-click", () => openMenu());
    tray.on("click", () => {
      if (clickTimer) clearTimeout(clickTimer);
      clickTimer = setTimeout(() => { clickTimer = null; openMenu(); }, 250);
    });
    globalShortcut.register("Control+Alt+L", () => openMain());

    ipcMain.handle("api", (_e, method: string, path: string, body?: unknown) => api(method, path, body));
    ipcMain.handle("state", () => lastState);
    ipcMain.on("win", (_e, action: string) => {
      if (action === "minimize") win?.minimize();
      if (action === "maximize") (win?.isMaximized() ? win.unmaximize() : win?.maximize());
      if (action === "close") win?.hide();                // the window hides; the app stays in the tray
    });
    ipcMain.on("menu", (_e, action: string) => {
      menu?.hide();
      if (action === "open") openMain();
      if (action === "create") { openMain(); win?.webContents.send("create"); }
      if (action === "statistics") openMain("statistics");
      if (action === "close") { quitting = true; app.quit(); } // the runner keeps going
    });
    ipcMain.handle("open-path", (_e, p: string) => shell.openPath(p));
    ipcMain.handle("show-in-folder", (_e, p: string) => shell.showItemInFolder(p));
    void follow();
    win = createMain();                                   // built now, hidden: opening it later is instant
    if (process.argv.includes("--show")) openMain();
  });
  app.on("before-quit", () => { quitting = true; });
  app.on("will-quit", () => globalShortcut.unregisterAll());
}
