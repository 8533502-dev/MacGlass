@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "PATH=C:\Program Files\nodejs;%PATH%"
if not exist "services\win32-bridge.exe" (
  powershell -ExecutionPolicy Bypass -File scripts\build-bridge.ps1
)
start "" /b "%~dp0node_modules\.bin\electron.cmd" .
