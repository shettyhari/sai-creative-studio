# Makes the EBG AI Creative Studio start when Windows boots, even before anyone signs in.
# Must be run from an ADMINISTRATOR PowerShell window (Windows needs it to register a boot task).
# It asks for your Windows password once, so the task can run under your account
# (your project folder and data stay readable by it).
#
# It replaces the sign-in task "EBG Studio" created earlier, so only one copy runs on port 8080.

$ErrorActionPreference = "Stop"

$admin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole(
    [Security.Principal.WindowsBuiltInRole]::Administrator)
if (-not $admin) {
    throw "Run this script from an Administrator PowerShell window (right-click PowerShell > Run as administrator)."
}

$studio = Split-Path -Parent $MyInvocation.MyCommand.Path
$script = Join-Path $studio "run-studio-service.ps1"
$taskName = "EBG Studio (boot)"
$account = "$env:USERDOMAIN\$env:USERNAME"

$cred = Get-Credential -UserName $account -Message "Enter your Windows password so the studio can start at boot"
$password = $cred.GetNetworkCredential().Password

# Remove the sign-in task and any copy already running, so there is only one studio.
Unregister-ScheduledTask -TaskName "EBG Studio" -Confirm:$false -ErrorAction SilentlyContinue
Unregister-ScheduledTask -TaskName $taskName -Confirm:$false -ErrorAction SilentlyContinue
Get-CimInstance Win32_Process -Filter "Name='powershell.exe' OR Name='node.exe'" |
    Where-Object { $_.CommandLine -match "run-studio-service|server/index.js" } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

$action = New-ScheduledTaskAction -Execute "powershell.exe" `
    -Argument "-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File `"$script`"" `
    -WorkingDirectory $studio

$trigger = New-ScheduledTaskTrigger -AtStartup

$settings = New-ScheduledTaskSettingsSet `
    -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries `
    -StartWhenAvailable `
    -ExecutionTimeLimit ([TimeSpan]::Zero) `
    -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1)

Register-ScheduledTask -TaskName $taskName -Action $action -Trigger $trigger -Settings $settings `
    -User $account -Password $password -RunLevel Limited -Force | Out-Null

Start-ScheduledTask -TaskName $taskName
Write-Output "Registered '$taskName' to start at boot. Log: $(Join-Path $studio 'data\service.log')"
