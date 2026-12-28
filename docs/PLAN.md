# vault-runnables — plan and design contract

Started Sat, 28 Nov 2026 (operator session with Claude Opus 5.5). "Runnables" is the umbrella term for every script,
server and job this PC runs, chosen to avoid confusion with tasks, jobs and services.

## Why

Windows Task Scheduler's Stop ends only the process it started (the hidden `conhost`); the PowerShell launcher and the
Python server under it keep running, and its output goes nowhere. Found Sat 28 Nov 2026 when the gateway could not be
restarted: the old launcher held its mutex but no longer relaunched. A tray app over a supervising runner replaces it.

## Design contract (operator, Sat 28 Nov 2026 — agreed through the UI interview)

- **Theme:** Vaultsqware (`vaultwares-themes/vaultsqware`), inverted from its default share: warm bone is the main
  surface, console obsidian is the log console and the modals. Manrope / SUSE Mono, iris primary, coral focus ring,
  signal LEDs, the kit's own icon set, AA contrast, reduced motion respected. EN only.
- **Layout:** title bar with tabs (Runnables / Recent / Scheduled / Ports / Statistics), no sidebar. Runnables =
  collapsible category accordions, two-line rows (no horizontal scrolling). Create / edit in a modal. A resizable
  console at the bottom follows the selected runnable (live stdout / stderr, run picker, search, follow, copy, open
  the log file, collapse).
- **Engine:** a headless runner, started elevated at logon by one Windows task (`\VaultWares\Runnables`), owns every
  process. Each run is wrapped by `runnables-spawn` (Rust): a kill-on-close job object, so Stop kills the whole tree.
  The Electron tray app is only a client: closing it never touches running runnables.
- **Runnable fields:** name, description, project, category, kind (server: restart after N s, held after K exits in
  W min / job: optional timeout, no overlap), script (launched by the runner: no PowerShell flags to type), arguments,
  folder (default: the script's), port (checked against runnables and live sockets), environment variables,
  depends-on, triggers: manual / on login / date-time (start + repeat: once, every N minutes / hours / days, weekly on
  chosen days, monthly).
- **Storage:** SQLite on `G:\Catalogs\runnables` — runs, logs, CPU / RAM / GPU samples, events, all kept forever.
- **Statistics:** outcomes over time, durations and uptime, resource use, failures / crash loops / missed starts.
- **Tray:** a header line on its own background ("7 running · 1 failed"), Open, separator, Create new, Statistics,
  Close. Double-click opens the window maximized; Ctrl+Alt+L opens it from anywhere. Alerts: a red badge on the tray
  icon plus a Windows notification (click opens the runnable).
- **Migration:** first run lists Windows tasks from `\`, `\VaultWares`, `\tubevision`, `\HealthLedger`,
  `\Prom-King QA`, `\AutoBackup` with a checklist; imported ones are disabled in Windows, never deleted.
- **Out of scope:** remote machines; triggers beyond the three.

One deliberate change from the brief: scripts are not wrapped in `conhost`. Conhost was there to hide Task
Scheduler's console windows; the runner starts every process without a window (CREATE_NO_WINDOW) and captures its
output for the console, which conhost would swallow.

## Status

### Done (v0.1.0, Sat 28 Nov 2026)

| Part | What | Checked |
|---|---|---|
| `helper/` | `runnables-spawn run` (job object, parent watch, exit code passthrough), `stats` (CPU time, processes, working set, peak, pids) | helper → cmd → ping: ending only the helper killed all four |
| runner | store, supervisor (restart, crash-loop hold, timeout, dependencies, env), scheduler (3 triggers, missed starts), sampler (job stats + nvidia-smi), ports (netstat + tasklist), Windows-task importer, token-guarded API on 127.0.0.1:8760, server-sent events | end-to-end script against a scratch store: token refused without it, port clash flagged, live log, Stop killed the tree, crash loop held after 3, schedule next times right, stats and ports |
| app | tray icon (red badge on failures), styled tray menu window, Ctrl+Alt+L, maximized window, notifications, API proxy (the page never sees the token) | window snapshots |
| ui | the five tabs, accordions, two-line rows, modal (triggers, dependencies, env vars, live port check), console, import checklist | window snapshots; import list read from the real Task Scheduler (nothing imported) |

### v0.2.0 (Sun 29 Nov 2026, after the operator installed it and ran the import)

- **Disable / enable** (`runnables.enabled`): a disabled runnable keeps its triggers but they do not fire (the
  schedule moves on, no "missed" on re-enable); restarts and dependencies skip it; Run now still works. Disabling
  stops the current run.
- **Row actions:** Run now, then a Stop button that disables (Enable when disabled), Schedule, More. Right-click (or
  the More button, or the context-menu key) opens every action: Run now, Stop this run, Restart, Disable / Enable,
  Schedule, Edit, Move to category, Archive, Delete (confirmed; removes history and stats, log files stay).
- **Run state as a pill** tinted by its signal; disabled rows dimmed. Expand all / Collapse all (the open / closed
  state of each category is remembered).
- **On login = once per Windows session:** a runner restarted later in the session no longer starts a second copy of
  every server. Found on the first update: the imported servers were still running from their old Windows tasks.
- **Importer:** `Out-File -Append` inside a `-Command` was read as PowerShell's `-File` (Media Sync and Media Watch
  came in as `-Append`); a `-Command` is now kept as a command. Both repaired in the live store.
- **Categories (operator):** Catalog, Servers, PrivadoVPN, Stats, Agent Ledger, Tech Oracle, Media, System, plus
  the untouched HealthLedger, tubevision, Prom-King QA, AutoBackup; VaultWares and Root are empty.

**Hand-over, done Sun 29 Nov 2026 02:40 (operator's go):** the 16 servers still running from their old Windows
tasks (6 Health Ledger, gateway, raggae-read, Files Index, Miniville Observer, Nemo Speech, VaultMusic,
VaultStreamingWeb, Model Pollers, Input Tracker, Tube Lab) had their whole trees ended and were started from the
runner; gateway / panel / raggae-read answered 200, one copy of each. Not started (nothing was running): Panopticam
Vision, Tube Lab Pull Previews / Spliced, Run Spool Drain, and the login one-shots (Kill Claude Cowork,
PowershellScope).

**Disabled to match Windows** (the import does not record a task's earlier state; inferred from last run times and
STATE): Catalog Sync OpenLibrary, Catalog Browse Indexes, PK Wallpaper Sync, TechOracle-LocalTick, Start tailscale.
Done in v0.6.0: the importer copies a disabled task's state into `enabled`.

### v0.3.0 (Sun 29 Nov 2026)

- **Servers restart only after a crash.** A clean exit (code 0) means the program chose to stop. The two Tube Lab
  pullers loop while OVH's downloader runs and exit 0 once it stops; imported as servers, they were restarted every
  30 s until the crash-loop guard held them. They are jobs now. Saving a runnable clears a crash-loop hold.
- **Servers come back after a runner restart:** the runner records the servers running when it stops (and treats
  runs left open by a crash the same way) and starts them again, so an update no longer leaves them down while the
  once-per-session login guard holds.
- **Staged helper:** runs use `G:\Catalogs\runnables\bin\runnables-spawn-<size>-<mtime>.exe`; every live run holds its
  helper open, so the build output could not be rebuilt while servers ran. If the helper cannot create its job
  object (started from inside a job that forbids nesting) it now runs anyway and says so in the log.
- **Category alert:** a red pill on the category header ("2 need attention", names in its tooltip), visible open or
  collapsed; a live dot for what runs.
- **Logo:** `assets/icon.svg` (a run beside a list of runs, iris on bone), rasterised by `assets/make_icons.py` into
  `icon.ico` (window, taskbar), `tray.ico` and `tray-alert.ico`; wordmark (mark + "runnables") in the title bar.

### v0.4.1 (Sun 06 Dec 2026): the runner survives what it can, and a watchdog brings it back

The runner died twice without a trace (Thu 03 Dec ~15:46Z, Sun 06 Dec ~23:50Z), taking every server with it; it
stayed down until someone noticed. No Windows crash record (a Node exit on an unhandled error leaves none) and its
console is headless, so the error was lost. No run started or ended in the 15 min before either death.

- **Likely cause:** each run's log is a write stream on G: with no `error` listener, and Node ends the process on an
  unhandled stream error; the sampler (every 5 s) and the scheduler tick (every 10 s) also had no error handling,
  so one failed database write on G: (the Seagate One Touch, USB) would end the runner the same way.
- **Survives now:** log streams have an error listener (the run goes on, its log stops); the sampler, the scheduler
  tick and the state broadcast note an error and carry on; an unhandled rejection is noted and the runner keeps going.
  An uncaught exception is noted and the runner exits (its state may be half-way), for the watchdog to restart.
- **Problems log:** `%ProgramData%\VaultWares\runnables\runner-problems.log` (C:, beside the token; env
  `RUNNABLES_PROBLEMS_LOG`): what the runner survived and what ended it, the same message at most once a minute.
- **Watchdog:** `scripts\Watch-Runner.ps1`, the task `\VaultWares\Runnables Watchdog` (SYSTEM, every 2 min,
  registered by `Register-Runnables.ps1`). No runner process -> start `\VaultWares\Runnables`; a process that has
  not answered `/api/health` for 3 checks (6 min) -> end the task, kill what is left, start it. Leaves a runner
  started less than 2 min ago alone. Pause it with `%ProgramData%\VaultWares\runnables\watchdog.off`. Its log:
  `watchdog.log` beside it (actions and failures only). Task Scheduler's own restart-on-failure never fired: the
  task's process is conhost, which does not report the runner's exit.
- The sampler's last-CPU map dropped ended runs (it grew forever).

### v0.5.0 (Mon 07 Dec 2026): descriptions from the scripts, ports and colours, a window that is already there

- **Descriptions:** all 81 runnables' descriptions rewritten from what their scripts actually do (the imported ones
  still described the Windows task). The ones that touch D: (failing) say so. Old values:
  `G:\Catalogs\runnables\descriptions-before-20261207.json`.
- **Ports:** every server that listens declares its port (14 set), and the row shows it as a pill beside the name,
  disabled or not: iris when something listens on it now, grey when nothing does.
- **Colours:** one colour per category, on the Scheduled tab's "On login" pills (with their port) and as a swatch on
  each category header.
- **Tray:** the main window is built hidden when the app starts, so a double-click only shows it (a cold window took
  0.3-0.6 s); a left click opens the menu only when no second click follows (a double-click used to open the menu
  first); closing the window by any means (Alt+F4, the taskbar) hides it, so it is never built twice.
- **Ports tab:** one line per row; the header sorts (click, again to reverse) and resizes (drag an edge, double-click
  to reset), both remembered. Amber rows listen on all interfaces (0.0.0.0 / [::]), reachable from the LAN.
- **Statistics:** the day tooltip sits beside the bar inside the chart, so it no longer clips at the top.

### v0.5.2 (Wed 09 Dec 2026): one run per runnable, however many triggers fire at once

- **No second copy while a start waits on its dependencies:** after the reboot of Wed 09 Dec 2026 12:08Z the login
  trigger and "runner restart" both started vault-qbit while it waited for its dependency. Both spawned; the copy that
  lost port 8092 crashed, its close handler removed the winner from the live runs, and every restart then failed
  against the untracked winner (it looked like a stranger on 8092: vault-qbit runs on vault-inference's venv). A start
  is now recorded before its first wait, so another trigger sees it (`isRunning` counts it; a job is recorded as
  skipped), and a run that ends removes only its own entry. Tests: `runner/src/test/supervisor.test.ts`.

### v0.6.0 (Sat 12 Dec 2026, cloud session): tests in CI, disabled tasks stay disabled, the Archived view

- **Tests in CI** (Next 5, done): `.github/workflows/ci.yml` runs on `windows-latest` for every push to `main` and
  every PR: app typecheck, runner build, `npm test` (`node:test`: `schedule.test.ts`, `importer.test.ts`,
  `command.test.ts`, `supervisor.test.ts`) and `cargo test` in `helper/` (the exit code comes back, a missing
  `--program` is 125, and ending the helper ends helper -> cmd -> ping). The UI is not built in CI: it reads the theme
  kit from a `vaultwares-themes` checkout beside the repo.
- **Importer keeps a disabled task disabled** (the v0.2.0 "To do", done): a Windows task whose state is Disabled is
  proposed with `enabled: false` (and a note in the checklist) and created as a disabled runnable; its triggers are
  kept and held, like any disabled runnable. Its Windows task is still disabled, never deleted.
- **Archived runnables** (Next 4, done): an **Archived** button on the Runnables toolbar (and on the empty page) opens
  the list (`GET /api/archived`: category, kind, project, when it was archived, last run). **Restore** puts it back
  (`POST /api/runnables/:id/archive {archived: false}`); its date-time triggers are recomputed from now, so the time
  it spent archived is not reported as missed starts; an event "restored" is recorded. **Delete…** goes through the
  usual confirmation and returns to the list.
- **Found by the new tests and fixed:** a monthly trigger that started on the 29th-31st drifted to the 28th for good
  after February (each step started from the clamped date; now counted from the start); `python -X utf8 x.py` (and
  `-W <value>`) was imported as a command instead of the script, and every python line without a `.py` was labelled
  "-m module". `command.ts` and the importer read paths as Windows paths whatever the host (`path.win32`), so the
  tests run anywhere; no change on Windows.

### v0.8.0 (Sat, 26 Dec 2026 06:17): a server's own log in the console

- **Console / server log switch** for servers (michael, Sat 26 Dec 2026). Most server scripts send their output to a file
  of their own, so the run's log held a few launcher lines. A runnable now lists its **Server log files** (Edit window,
  `log_files`): full paths, `%VARIABLES%`, `*` and `?` in the file name. The newest file is followed, also when a dated
  log moves on to the next day; an older one can be picked. Search, follow, copy and "open the log file" act on what is shown.
- **Read only, and only what is listed:** `GET /api/runnables/:id/server-log` (`runner/src/server-log.ts`) reads the end
  of the file (512 KB), then every 2 s what was added, and only while it is on screen. UTF-16 logs are read too.
- The switch is greyed out with no file set: such a server's console is its log.

### v0.9.1 (Mon, 28 Dec 2026): the window's own tooltips

- `ui/src/tooltip.ts` draws them for every element with a `title` (write `title="…"` as always): the same as in the other
  VaultWares apps, instead of Windows'. Only the window changes: `npm run build:ui` and reopen it, no runner restart.

### v0.9.0 (Mon, 28 Dec 2026): selected rows, one filter, group by, the core error

- **Selected row** coloured in Recent (the run clicked, not every run of that runnable) and Scheduled. A run clicked in
  Recent opens in the console, on what that run printed.
- **Filter** in the title bar, for Runnables, Recent, Scheduled and Ports; each tab keeps its own words. Escape clears it.
- **Group by** category, kind or status (what needs a look first). The choice, and what is folded in each, are remembered.
- **Failures say what went wrong** (`runner/src/core-error.ts`): the last Python, Node or PowerShell error with the last
  file of ours in it; else the last line that reads like an error; else the exit code and that nothing was printed. Exit
  codes that are Windows' own, time limits and a stopped runner come first: the log's last error is then an old one. The
  end of the log is folded under it, and the same failure several times in a row is one entry with a count. A new kind of
  error: add its extract to `core-error.test.ts` first.

### v0.8.1 (Mon, 28 Dec 2026): Statistics opens at once

- "Per runnable" averaged every resource sample of the period (10.4 million) at each look: 63 s, with the runner answering
  nothing meanwhile. `usage_days` now keeps, for each run and day, the CPU sum and count and the memory peaks, written with
  the samples; the section reads those (a few ms, the same figures for all 94 runnables).
- The runs from before are filled in once after the update, one day of one run at a time, starting a minute after the runner
  (`Store.fillUsage`; it goes on where it was after a stop). Until it ends, the CPU, RAM and GPU columns are incomplete.
- The samples of one reading are written in one transaction. They are all kept, as before.

### Next (in order)

1. **Install:** done (the operator ran the import on Sun 29 Nov 2026).
2. **Graceful stop:** send Ctrl+Break (console apps) / WM_CLOSE, wait a per-runnable grace period, then kill the job.
   Today Stop kills at once (fine for the current servers, which keep their state in SQLite).
3. **Run detail:** CPU / RAM / GPU chart over one run (the samples are stored), in the console header or Recent.
4. ~~Archived runnables~~: done in v0.6.0.
5. ~~Tests in CI~~: done in v0.6.0.
6. **Packaging:** electron-builder installer and a real icon asset (today the tray icon is drawn at runtime).
7. **Statistics, later:** per-project roll-ups, a calendar heat map of failures, export to CSV.

## Layout

```
helper/       Rust: runnables-spawn.exe (job object wrapper + stats)
runner/src/   Node 22 (node:sqlite, no native modules): main, api, supervisor, scheduler, schedule, sampler, ports,
              importer, command, db, paths, bus
app/src/      Electron main + preload (tray, windows, shortcut, notifications, API proxy)
ui/src/       React + Vite page (main window and tray menu), Vaultsqware from ../vaultwares-themes
scripts/      Register-Runnables.ps1
```
