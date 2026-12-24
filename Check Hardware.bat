@echo off
cd /d "%~dp0"
if not exist data mkdir data
echo Checking this computer's hardware (read-only, nothing is installed or changed)...
echo.
powershell -NoProfile -ExecutionPolicy Bypass -File "data\check-hardware.ps1"
echo.
echo Saved to data\hardware-report.txt. You can close this window.
pause
