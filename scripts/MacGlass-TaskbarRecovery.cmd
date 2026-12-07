@echo off
chcp 65001 >nul
setlocal
set "BRIDGE=%~dp0..\services\win32-bridge.exe"
if not exist "%BRIDGE%" set "BRIDGE=%~dp0services\win32-bridge.exe"
if exist "%BRIDGE%" (
  "%BRIDGE%" taskbar-recover --ui
) else (
  powershell -NoProfile -WindowStyle Hidden -Command "Add-Type -AssemblyName System.Windows.Forms; [System.Windows.Forms.MessageBox]::Show('未找到 win32-bridge.exe，请重启资源管理器恢复任务栏。','MacGlass 任务栏急救')"
)
