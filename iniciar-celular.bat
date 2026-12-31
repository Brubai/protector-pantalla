@echo off
chcp 65001 >nul
cd /d "%~dp0"
where py >nul 2>&1
if %errorlevel%==0 (
  py -3 usage_server.py --panel
) else (
  python usage_server.py --panel
)
if errorlevel 1 pause
