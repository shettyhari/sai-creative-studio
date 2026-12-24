# Registers the EBG AI Creative Studio as a Windows scheduled task for the current user.
# It starts at logon, runs hidden, and restarts if it fails (via run-studio-service.ps1).
# Run from this folder with:  powershell -ExecutionPolicy Bypass -File install-studio-service.ps1
# Remove it later with:       Unregister-ScheduledTask -TaskName "EBG Studio" -Confirm:$false

$ErrorActionPreference = "Stop"
$studio = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $studio "run-studio-service.ps1"
$taskName = "EBG Studio"

$action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" `
    -WorkingDirectory $studio

$trigger = New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType Interactive -RunLevel Limited

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger `
    -Settings $settings -Principal $principal -Force | Out-Null

Start-ScheduledTask -TaskName $taskName
Write-Output "Registered and started '$taskName'. Log: $(Join-Path $studio 'data\service.log')"
