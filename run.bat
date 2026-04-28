@echo off
setlocal
set ELECTRON_RUN_AS_NODE=
cd /d "%~dp0"
if not exist "dist\win-unpacked\AI Coding Usage.exe" (
    echo First launch: building app...
    call npm install
    call npm run dist:win
)
start "" "dist\win-unpacked\AI Coding Usage.exe"
endlocal
