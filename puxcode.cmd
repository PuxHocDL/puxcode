@echo off
rem Double-click this file, or type "puxcode" inside the repo folder.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0puxcode.ps1" %*
if errorlevel 1 pause
