# vault-runnables — state
Owner: michael
Last updated: Mon, 28 Dec 2026 (Claude, v0.8.1 and v0.9.0)

The design contract, version history and the ordered plan live in `docs/PLAN.md`; this page is the snapshot.

## Mandate
The tray app and headless runner that start, stop, schedule and log every VaultWares script, server and job on
Clopeux-Desktop, in place of Windows scheduled tasks (operator, Sat 28 Nov 2026; see PLAN "Design contract").

## Live now
- Runner on `127.0.0.1:8760`, data in `G:\Catalogs\runnables`, started by `\VaultWares\Runnables` and kept alive by
  `\VaultWares\Runnables Watchdog`. Version on the PC: whatever was last built from `main` there (v0.5.2 before this
  update; the cloud cannot check).
- CI: `.github/workflows/ci.yml` (windows-latest): typecheck, runner tests, helper tests. The UI is not built in CI.

## In flight
- **v0.8.1 and v0.9.0** (branch `claude/fast-statistics`): Statistics reads daily figures instead of every sample; selected
  rows, one filter, group by, the core error of a failure (PLAN v0.8.1, v0.9.0). Once
  merged: build on the PC and restart the runner; the old runs are filled in by themselves.
- **v0.8.0** (branch `claude/server-logs`): the console shows a server's own log files (PLAN v0.8.0). Once merged: build on
  the PC, restart the runner, then set **Server log files** on the servers whose script writes its own log (about 20 of
  33: their console holds only the launcher's few lines).
- v0.6.0 (tests in CI, disabled Windows tasks import disabled, the Archived view) merged as #11 on Sat 12 Dec
  2026; it still has to be built on the PC (Next actions 1).

## Next actions
1. On the PC after v0.6.0 merges: rebuild (`npm run build`) and restart the runner, then open Archived once to check
   the list renders with the theme kit (the cloud session could not build the UI).
2. Graceful stop (PLAN Next 2), run detail chart (Next 3), packaging (Next 6), statistics roll-ups (Next 7).
3. Dependabot: the vite 5 -> 8 bump is a major; check `npm run build:ui` on the PC before merging it.
4. D: is back on a new SSD since Fri 11 Dec 2026. The v0.5.0 runnable descriptions that say a runnable touches the
   failing D: are stale: reword them on the PC (they live in the runner's store, not in this repo).

## Operator asks
(none)

## Decisions on record
- Sat 12 Dec 2026, michael: this project is his (`Owner: michael`); it had been marked `agents`.
- Sat 12 Dec 2026 (Claude): CI runs on windows-latest, not Linux: the helper is Windows-only and the runner only runs
  on Windows. The UI is left out of CI until the theme kit can be checked out there.
- Sat 12 Dec 2026 (Claude): Restore recomputes date-time triggers from now, so time spent archived never shows as
  missed starts (the same rule as re-enabling a disabled runnable).

## Ideas
- Bulk restore in the Archived view, if the archive grows.
