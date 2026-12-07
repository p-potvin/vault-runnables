# The runner's watchdog: run every 2 minutes by the task \VaultWares\Runnables Watchdog (Register-Runnables.ps1), as
# SYSTEM, outside the runner. Every server is a child of the runner, so when it dies they all stop; it died twice
# without a trace (Thu 03 Dec and Sun 06 Dec 2026) and stayed down until someone noticed.
#
#   dead      no runner process (node ...dist\runner\main.js --with-app)  -> start \VaultWares\Runnables
#   stuck     the process is there but GET /api/health has not answered for 3 checks in a row (6 min)
#             -> end the task, kill what is left of the runner, start the task
#   paused    %ProgramData%\VaultWares\runnables\watchdog.off exists (stopping the runner on purpose) -> nothing
#
# What it did goes to %ProgramData%\VaultWares\runnables\watchdog.log (only actions and failures, not every check).
# The runner's own last words, when it dies of an error, are in runner-problems.log beside it.
$ErrorActionPreference = 'Stop'
$dir = Join-Path $env:ProgramData 'VaultWares\runnables'
$logFile = Join-Path $dir 'watchdog.log'
$stateFile = Join-Path $dir 'watchdog.state'
$taskPath = '\VaultWares\'
$taskName = 'Runnables'
$port = 8760
$stuckAfter = 3

function Write-WatchLog([string]$text) {
    $line = '{0}  {1}' -f (Get-Date -Format 'ddd, dd MMM yyyy HH:mm:ss'), $text
    Add-Content -LiteralPath $logFile -Value $line -Encoding utf8
}
function Get-Failures { try { [int](Get-Content -LiteralPath $stateFile -Raw) } catch { 0 } }
function Set-Failures([int]$n) { Set-Content -LiteralPath $stateFile -Value $n -Encoding ascii }

function Test-RunnerHealth {
    try {
        $token = (Get-Content -LiteralPath (Join-Path $dir 'token') -Raw).Trim()
        $r = Invoke-RestMethod "http://127.0.0.1:$port/api/health" -Headers @{ 'x-runnables-token' = $token } -TimeoutSec 15
        return [bool]$r.ok
    } catch {
        return $false
    }
}
function Get-RunnerProcess {
    # the installed runner only: a development runner (npm run runner, another port) has no --with-app
    Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
        Where-Object { $_.CommandLine -like '*dist\runner\main.js*' -and $_.CommandLine -like '*--with-app*' }
}
function Start-Runner([string]$why) {
    Write-WatchLog "${why}: starting $taskPath$taskName"
    Start-ScheduledTask -TaskPath $taskPath -TaskName $taskName
    for ($i = 0; $i -lt 12; $i++) {
        Start-Sleep -Seconds 5
        if (Test-RunnerHealth) { Write-WatchLog "runner answering again after $(($i + 1) * 5) s"; return }
    }
    Write-WatchLog 'runner still not answering 60 s after the start'
}

try {
    if (Test-Path -LiteralPath (Join-Path $dir 'watchdog.off')) { return }
    if (Test-RunnerHealth) { if ((Get-Failures) -ne 0) { Set-Failures 0 }; return }

    $task = Get-ScheduledTask -TaskPath $taskPath -TaskName $taskName
    $info = Get-ScheduledTaskInfo -TaskPath $taskPath -TaskName $taskName
    # just started (at logon, or by this script a moment ago): give it time to open its port
    if ($info.LastRunTime -gt (Get-Date).AddMinutes(-2)) { return }

    $procs = @(Get-RunnerProcess)
    if (-not $procs.Count) {
        Set-Failures 0
        Start-Runner "runner not running (task $($task.State), last result $($info.LastTaskResult))"
        return
    }

    $n = (Get-Failures) + 1
    Set-Failures $n
    if ($n -lt $stuckAfter) {
        Write-WatchLog "runner pid $($procs.ProcessId -join ',') not answering on $port ($n of $stuckAfter)"
        return
    }
    # stuck: ending the task ends its conhost, and a runner that still can stops its servers cleanly
    Write-WatchLog "runner pid $($procs.ProcessId -join ',') stuck ($n checks): ending the task"
    Stop-ScheduledTask -TaskPath $taskPath -TaskName $taskName
    Start-Sleep -Seconds 20
    foreach ($p in @(Get-RunnerProcess)) {
        Write-WatchLog "runner pid $($p.ProcessId) still there: killing it"
        Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue
    }
    Start-Sleep -Seconds 3
    Set-Failures 0
    Start-Runner 'stuck runner ended'
} catch {
    Write-WatchLog "watchdog error: $($_.Exception.Message)"
    exit 1
}
