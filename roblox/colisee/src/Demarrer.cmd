@echo off
node "%~dp0start.mjs" "%~1"
if errorlevel 1 pause
