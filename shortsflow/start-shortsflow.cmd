@echo off
rem Builds the ShortsFlow website and runs the whole app on http://localhost:8010 (this PC only).
rem Other devices reach it through Tailscale: see "Use it from your phone" in README.md.
setlocal
title ShortsFlow
cd /d "%~dp0"

netstat -ano | findstr /r /c:"127.0.0.1:8010 .*LISTENING" >nul
if not errorlevel 1 (
  echo ShortsFlow is already running on http://localhost:8010
  start http://localhost:8010
  exit /b 0
)

echo Building the website...
pushd frontend
call npm run build
if errorlevel 1 (
  popd
  echo.
  echo The website could not be built. Read the error above.
  pause
  exit /b 1
)
popd

echo.
if not exist "backend\.venv\Scripts\python.exe" (
  echo Backend Python environment is missing: shortsflow\backend\.venv\Scripts\python.exe
  echo Run setup in shortsflow\backend first.
  pause
  exit /b 1
)
echo ShortsFlow is starting on http://localhost:8010
echo Keep this window open. Close it to stop ShortsFlow.
echo.
start "" /min cmd /c "ping -n 4 127.0.0.1 >nul & start http://localhost:8010"
cd backend
".venv\Scripts\python.exe" -m uvicorn app.main:app --host 127.0.0.1 --port 8010
echo.
echo ShortsFlow has stopped.
pause
