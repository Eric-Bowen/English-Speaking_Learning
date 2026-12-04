@echo off
setlocal
cd /d "%~dp0"

where node.exe >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found.
  echo Please install Node.js LTS from https://nodejs.org/
  echo Then double-click start.cmd again.
  pause
  exit /b 1
)

echo ============================================
echo   English Practice  -  one-click launcher
echo ============================================
echo.
echo   Website : http://localhost:3000/
echo   Keep this window open. Press Ctrl+C to stop.
echo.
node launcher.js
echo.
echo The launcher has stopped. See the messages above for details.
pause
