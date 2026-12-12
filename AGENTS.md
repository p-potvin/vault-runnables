# Agent notes — vault-runnables

Read `docs/STATE.md` first (Owner: michael), then `docs/PLAN.md` (design contract and history); update STATE.md
before you stop. How agents work: vaultwares-docs `instructions/HOW_WE_WORK.md` (open a PR for every change; on this
repo, michael reviews and merges every PR: never merge your own).

- **Public repo:** neutral words only in commits, PRs, branch and file names, comments and docs (HOW_WE_WORK §7).
- **Every other job depends on this runner.** A merge does nothing on the PC until someone builds there
  (`npm run build`) and restarts the runner; check `/api/health` on `127.0.0.1:8760` after, with the
  `x-runnables-token` header (without it the API answers 401; `scripts/Watch-Runner.ps1` shows how it reads the token).
- Only two Windows tasks stay enabled: `\VaultWares\Runnables` and `\VaultWares\Runnables Watchdog`. The imported
  tasks are disabled on purpose: never re-enable, delete or "fix" them.
- The runner's data (`G:\Catalogs\runnables`) is kept forever; never delete runs, logs or samples to save space
  without asking.
- Workstation sessions: ROUTER and the ledger as in vaultwares-docs; cloud sessions can't reach them, STATE.md is
  enough.
