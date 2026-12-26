@echo off
setlocal
cd /d "%~dp0"

set "NODE_EXE=%~dp0runtime\node.exe"
if exist "%NODE_EXE%" goto run

where node >nul 2>nul
if errorlevel 1 goto missing
for /f "delims=" %%V in ('node -p "Number(process.versions.node.split('.')[0])"') do set "NODE_MAJOR=%%V"
if not defined NODE_MAJOR goto missing
if %NODE_MAJOR% LSS 22 goto missing
set "NODE_EXE=node"

:run
"%NODE_EXE%" server.mjs
if errorlevel 1 pause
exit /b %errorlevel%

:missing
echo Node.js 22 oder neuer wird benoetigt.
echo Verwende das portable Windows-Paket oder installiere Node.js 22+.
pause
exit /b 1
