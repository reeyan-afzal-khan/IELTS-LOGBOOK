@echo off
setlocal

set "nodeExe="
for /f "delims=" %%N in ('where node.exe 2^>nul') do if not defined nodeExe set "nodeExe=%%N"
if not defined nodeExe if exist "%~dp0tools\.local-node-path" set /p "nodeExe="<"%~dp0tools\.local-node-path"
if defined nodeExe if not exist "%nodeExe%" set "nodeExe="

if not defined nodeExe (
  echo IELTS Logbook needs Node.js 20 or later. Install it from https://nodejs.org and run this file again.
  pause
  exit /b 1
)

"%nodeExe%" "%~dp0tools\serve.mjs" --open
if errorlevel 1 pause
