@echo off
setlocal EnableExtensions
title EBG AI Creative Studio - restart
cd /d "%~dp0"
if not exist data mkdir data
echo [%date% %time%] Restart requested> "data\restart-log.txt"
echo.
echo  Stopping the running EBG AI Creative Studio server (port 8080)...
powershell -NoProfile -Command "$c = Get-NetTCPConnection -LocalPort 8080 -State Listen -ErrorAction SilentlyContinue; $n = 0; foreach ($x in $c) { $p = Get-Process -Id $x.OwningProcess -ErrorAction SilentlyContinue; if ($p -and $p.ProcessName -eq 'node') { Stop-Process -Id $p.Id -Force; $n++; 'Stopped old server (process ' + $p.Id + ')' } }; if ($n -eq 0) { 'No running studio server found' }" >> "data\restart-log.txt"
type "data\restart-log.txt"
timeout /t 2 /nobreak >nul
echo.
echo  Starting it again with the latest code...
call "Start EBG Studio.bat"
