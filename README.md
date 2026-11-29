# vault-runnables

Every script, server and job on this PC, started, stopped, scheduled and logged from a tray app. "Runnables" is the
umbrella term (not tasks, jobs or services).

- **Stop really stops:** each run is wrapped in a Windows job object (`helper/`, Rust); ending a run kills its whole
  process tree, which Task Scheduler's Stop does not.
- **Logs are kept:** every line of every run, with stdout / stderr apart, shown live in the console at the bottom of
  the window and kept forever on `G:\Catalogs\runnables`.
- **Statistics:** outcomes per day, durations, uptime, restarts, CPU / RAM / GPU per runnable, failures and crash loops.
- **Three triggers:** manual, on login, date and time (with repeat).

Design contract, status and next steps: [`docs/PLAN.md`](docs/PLAN.md).

## Build and install

Needs Node 22.13+ (built-in `node:sqlite`), Rust (MSVC) and the `vaultwares-themes` checkout beside this repo.

```powershell
npm install
npm run build                          # helper (cargo), runner, app, ui
scripts\Register-Runnables.ps1 -Start  # elevated PowerShell: the \VaultWares\Runnables task, at logon
```

The tray icon appears; **Ctrl+Alt+L** or a double-click opens the window. On first run it offers to import the
Windows scheduled tasks (the imported ones are disabled in Windows, never deleted).

## Develop

Three terminals, one command each (the runner and Vite stay in the foreground). Rebuild the part you changed
(`npm run build:runner` / `npm run build:app`) and restart it; the UI reloads by itself under Vite.

- **Terminals 1 and 3 must be elevated PowerShells.** The token in `%ProgramData%\VaultWares\runnables\token` is
  readable by Administrators and SYSTEM only, and `RUNNABLES_DATA` does not move it: a non-elevated runner cannot
  read it and exits, and a non-elevated app sends an empty token and gets 401s.
- **Quit the installed tray app first** (tray menu, Close). The app holds a single-instance lock: a second copy
  quits at start and the installed one opens its own window, with its own port and URL, not terminal 3's.

```powershell
# terminal 1: the runner, on a scratch store and port
npm run build:runner; $env:RUNNABLES_DATA = "$env:TEMP\runnables-dev"; $env:RUNNABLES_PORT = 8769; npm run runner
```

```powershell
# terminal 2: the UI, Vite on 5199
npm run dev:ui
```

```powershell
# terminal 3: the app, built first so changes under app/src are in it
npm run build:app; $env:RUNNABLES_PORT = 8769; $env:RUNNABLES_DEV_URL = "http://127.0.0.1:5199"; npm run app
```

`RUNNABLES_SNAPSHOT=<file.png>` makes the app save a picture of its window after it opens (with
`RUNNABLES_SELECT=<id>` to select a runnable first): used to check the UI without a screen.

## How it fits together

| Piece | Where | Notes |
|---|---|---|
| runner | `runner/src`, `dist/runner/main.js` | Node, elevated, 127.0.0.1:8760. API guarded by a token in `%ProgramData%\VaultWares\runnables\token` (Administrators and SYSTEM only). Watches its parent: ending the Windows task stops everything. |
| helper | `helper/`, `runnables-spawn.exe` | `run`: job object with kill-on-close around the program; exits (taking the tree) if the runner goes. `stats`: one call for every live job. |
| app | `app/src` | Tray, styled tray menu, window, shortcut, notifications. Proxies the API so the page never holds the token. |
| ui | `ui/src` | React + Vite, Vaultsqware. Main window and the tray menu page (`#/tray-menu`). |
| data | `G:\Catalogs\runnables` | `runnables.db` (runnables, triggers, runs, samples, events) and `logs\<id>-<name>\<start>.log`. Nothing is deleted; runnables are archived. |
