# Registers the one Windows task that starts the runner (and the tray app) at logon, elevated:
# \VaultWares\Runnables. Everything else is a runnable inside the app.
#
#   scripts\Register-Runnables.ps1            register (or update) the task
#   scripts\Register-Runnables.ps1 -Start     ... and start it now
#   scripts\Register-Runnables.ps1 -Remove    remove the task (the data on G:\Catalogs\runnables stays)
#
# Run from an elevated PowerShell. Build first: npm install; npm run build.
param([switch]$Start, [switch]$Remove)
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
$taskPath = "\VaultWares\"
$taskName = "Runnables"

if ($Remove) {
    Unregister-ScheduledTask -TaskPath $taskPath -TaskName $taskName -Confirm:$false
    Write-Host "removed $taskPath$taskName"
    return
}

$node = (Get-Command node.exe -ErrorAction Stop).Source
$main = Join-Path $root "dist\runner\main.js"
$helper = Join-Path $root "helper\target\release\runnables-spawn.exe"
foreach ($f in $main, $helper) { if (-not (Test-Path -LiteralPath $f)) { throw "$f is missing: run npm run build first" } }

# conhost --headless: no console window. The runner watches its parent and stops everything when the task is ended.
$action = New-ScheduledTaskAction -Execute "conhost.exe" `
    -Argument "--headless `"$node`" --no-warnings=ExperimentalWarning `"$main`" --with-app" -WorkingDirectory $root
$trigger = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\$env:USERNAME"
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 `
    -RestartInterval (New-TimeSpan -Minutes 1) -MultipleInstances IgnoreNew -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
$principal = New-ScheduledTaskPrincipal -UserId "$env:USERDOMAIN\$env:USERNAME" -LogonType Interactive -RunLevel Highest
Register-ScheduledTask -TaskPath $taskPath -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -Principal $principal -Description "vault-runnables: the runner (scripts, servers, jobs) and its tray app. $root" -Force | Out-Null
Write-Host "registered $taskPath$taskName (at logon, elevated)"
if ($Start) {
    Start-ScheduledTask -TaskPath $taskPath -TaskName $taskName
    Write-Host "started; the tray icon appears in a few seconds (Ctrl+Alt+L opens the window)"
}
