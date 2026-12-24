# Runs the EBG AI Creative Studio in the background and restarts it if it stops.
# Started at logon by the "EBG Studio" scheduled task (see install-studio-service.ps1).
# Output is appended to data\service.log.

$ErrorActionPreference = "Continue"
$studio = Split-Path -Parent $MyInvocation.MyCommand.Path
$log = Join-Path $studio "data\service.log"
New-Item -ItemType Directory -Force -Path (Join-Path $studio "data") | Out-Null

$env:PORT = "8080"
$node = (Get-Command node -ErrorAction Stop).Source

while ($true) {
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -Path $log -Value "[$stamp] starting studio on port $env:PORT"
    Push-Location $studio
    & $node --disable-warning=ExperimentalWarning server/index.js 2>&1 | Out-File -FilePath $log -Append -Encoding utf8
    Pop-Location
    $stamp = Get-Date -Format "yyyy-MM-dd HH:mm:ss"
    Add-Content -Path $log -Value "[$stamp] studio stopped; restarting in 10 seconds"
    Start-Sleep -Seconds 10
}
