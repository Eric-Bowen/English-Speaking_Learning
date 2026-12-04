@echo off
setlocal
cd /d "%~dp0"
where python.exe >nul 2>nul
if errorlevel 1 (
  echo Please install Python 3.10+ first from https://python.org/
  echo Then close this window and double-click start-pronounce.cmd again.
  pause
  exit /b 1
)
echo Starting OpenPronounce on http://localhost:8000/
echo Keep this window open while using the app.
set HF_ENDPOINT=https://hf-mirror.com
set HF_HUB_OFFLINE=1
python -m uvicorn pronounce_server:app --host 0.0.0.0 --port 8000
pause
