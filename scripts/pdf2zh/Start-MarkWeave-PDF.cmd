@echo off
powershell.exe -NoLogo -NoProfile -File "%~dp0Start-MarkWeave-PDF.ps1"
if errorlevel 1 pause
