@echo off
setlocal EnableExtensions
title EBG AI Creative Studio - launcher
cd /d "%~dp0"
if not exist data mkdir data
set "LOG=data\launcher-log.txt"
echo [%date% %time%] Launcher started in %CD%> "%LOG%"

echo.
echo  EBG AI Creative Studio - local test on this laptop
echo  ==================================================
echo.

rem ---------- 1. Is the studio already running? ----------
call :health
if "%OK%"=="200" (
  echo  The studio is already running. Opening it in your browser...
  echo STATUS: already running>> "%LOG%"
  start "" http://localhost:8080
  goto end
)

rem ---------- 2. Node.js ----------
where node >nul 2>nul
if errorlevel 1 goto nonode
for /f "delims=" %%v in ('node -p "process.versions.node"') do set "NODEV=%%v"
echo NODE: %NODEV%>> "%LOG%"
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 goto oldnode
echo  [OK] Node.js %NODEV% is installed.

rem ---------- 3. Dependencies ----------
if not exist "public\app.html" (
  echo  [!!] public\app.html is missing - the folder is incomplete.
  echo STATUS: missing public\app.html>> "%LOG%"
  goto end
)
echo  [OK] App files present. No extra packages are needed to run it.

rem ---------- 4. Secure local settings ----------
if not exist ".env" (
  > ".env" echo # Local test settings - created by the launcher
  >> ".env" echo PORT=8080
  >> ".env" echo # 127.0.0.1 = only this laptop can open the studio, nobody else on the network
  >> ".env" echo HOST=127.0.0.1
  >> ".env" echo DATA_DIR=data
  >> ".env" echo ALLOWED_EMAIL_DOMAINS=theebg.com
  >> ".env" echo COOKIE_SECURE=0
  >> ".env" echo TRUST_PROXY=0
  echo SETTINGS: created .env>> "%LOG%"
)
echo  [OK] Settings: only this laptop can open it; accounts limited to @theebg.com.

rem ---------- 5. Start the server in its own window ----------
start "EBG AI Creative Studio - SERVER (close this window to stop the studio)" cmd /k node --disable-warning=ExperimentalWarning server\index.js
echo  Starting the server...
set /a TRIES=0
:waitloop
call :health
if "%OK%"=="200" goto started
set /a TRIES+=1
if %TRIES% GEQ 25 goto failed
timeout /t 1 /nobreak >nul
goto waitloop

:failed
echo  [!!] The server didn't start. Look at the SERVER window for the error.
echo STATUS: server did not answer /healthz>> "%LOG%"
goto end

:started
echo STATUS: running on http://localhost:8080>> "%LOG%"
echo  [OK] The studio is running.
echo.
echo  Opening http://localhost:8080 in your browser...
start "" http://localhost:8080
echo  Keep the SERVER window open while you use the studio. Closing it stops the studio.
goto end

:nonode
echo STATUS: node missing>> "%LOG%"
echo  Node.js isn't installed. It's free and the studio needs it.
echo.
choice /c YN /m "  Install Node.js LTS now with Windows' built-in installer (winget)? This accepts the Node.js licence"
if errorlevel 2 (
  echo  Okay - not installed. You can install it from https://nodejs.org instead.
  goto end
)
winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
if errorlevel 1 (
  echo STATUS: winget install failed>> "%LOG%"
  echo  [!!] The automatic install didn't work. Install Node.js LTS from https://nodejs.org, then double-click this file again.
  start "" https://nodejs.org/en/download
  goto end
)
echo STATUS: node installed - rerun needed>> "%LOG%"
echo.
echo  [OK] Node.js installed. Close this window and double-click "Start EBG Studio.bat" again.
goto end

:oldnode
echo STATUS: node too old %NODEV%>> "%LOG%"
echo  [!!] Node.js %NODEV% is too old. The studio needs version 22.13 or newer.
echo      Install the current LTS from https://nodejs.org, then double-click this file again.
start "" https://nodejs.org/en/download
goto end

:health
set "OK=0"
for /f "delims=" %%s in ('powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8080/healthz).StatusCode } catch { 0 }"') do set "OK=%%s"
exit /b 0

:end
echo.
pause
