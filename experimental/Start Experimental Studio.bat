@echo off
setlocal EnableExtensions
title EBG Studio 6.2.0 EXPERIMENTAL - launcher
cd /d "%~dp0"
set "OPENAI_API_KEY="
set "ANTHROPIC_API_KEY="
set "GEMINI_API_KEY="
set "PORT=8081"
set "DATA_DIR=data"
echo.
echo  EBG AI Creative Studio 6.2.0 - EXPERIMENTAL copy
echo  ================================================
echo  Your normal studio stays exactly as it is.
echo.
where node >nul 2>nul
if errorlevel 1 (
  echo  [!!] Node.js was not found. Start your normal studio once, then try again.
  goto end
)
call :health
if "%OK%"=="200" goto open
echo  First time only: making a complete backup and a separate data copy.
echo  This can take a few minutes. Please keep this window open.
echo.
node --disable-warning=ExperimentalWarning setup.mjs
if errorlevel 1 (
  echo.
  echo  [!!] Setup stopped. Please send a picture of this window to Claude.
  goto end
)
start "EBG Studio EXPERIMENTAL - SERVER (close this window to stop it)" cmd /k node --disable-warning=ExperimentalWarning server\index.js
set /a TRIES=0
:waitloop
call :health
if "%OK%"=="200" goto open
set /a TRIES+=1
if %TRIES% GEQ 30 (
  echo  [!!] The experimental studio did not start. Look at its SERVER window.
  goto end
)
timeout /t 1 /nobreak >nul
goto waitloop
:open
echo  [OK] Ready. Opening http://localhost:8081/?core=next
start "" "http://localhost:8081/?core=next"
goto end
:health
set "OK=0"
for /f "delims=" %%s in ('powershell -NoProfile -Command "try { (Invoke-WebRequest -UseBasicParsing -TimeoutSec 2 http://127.0.0.1:8081/healthz).StatusCode } catch { 0 }"') do set "OK=%%s"
exit /b 0
:end
echo.
pause
