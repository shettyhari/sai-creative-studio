@echo off
cd /d "%~dp0"
echo Starting EBG AI Creative Studio on http://localhost:8080
node --disable-warning=ExperimentalWarning server\index.js
pause
