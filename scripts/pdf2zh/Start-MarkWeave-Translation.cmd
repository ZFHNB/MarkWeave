@echo off
setlocal
set "CHECK="
if /i "%~1"=="--check" set "CHECK=-CheckOnly"
powershell.exe -NoLogo -NoProfile -File "%~dp0Start-MarkWeave-Translation.ps1" %CHECK%
if not errorlevel 1 exit /b 0
if not defined CHECK pause
exit /b 1
