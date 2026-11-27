@echo off
cd /d "%~dp0"
if not exist "dist\index.html" (
  call npm.cmd run build
)
if not exist "dist-electron\electron\main.js" (
  call npm.cmd run build
)
start "" "%~dp0node_modules\electron\dist\electron.exe" .
