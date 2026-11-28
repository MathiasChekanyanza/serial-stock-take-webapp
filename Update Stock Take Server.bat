@echo off
title Update Serial Stock Take Server
cd /d "%~dp0"

echo.
echo   [1/4] Pulling latest changes from GitHub...
where git >nul 2>nul
if not errorlevel 1 (
  if exist ".git" (
    git pull
    if errorlevel 1 (
      echo.
      echo   ERROR: git pull failed. Resolve any local changes and try again.
      pause
      exit /b 1
    )
  ) else (
    echo   ^(No .git folder found - skipping git pull and rebuilding current files.^)
  )
) else (
  echo   ^(Git not installed - skipping git pull and rebuilding current files.^)
)

echo.
echo   [2/4] Updating npm packages...
call npm install --no-audit --no-fund
if errorlevel 1 (
  echo.
  echo   ERROR: npm install failed.
  pause
  exit /b 1
)

echo.
echo   [3/4] Rebuilding React PWA frontend...
call npm run build
if errorlevel 1 (
  echo.
  echo   ERROR: Frontend build failed.
  pause
  exit /b 1
)

echo.
echo   [4/4] Restarting SerialStockTakeServer background service (if registered)...
schtasks /Query /TN "SerialStockTakeServer" >nul 2>nul
if not errorlevel 1 (
  powershell -NoProfile -Command "Stop-ScheduledTask -TaskName 'SerialStockTakeServer' -ErrorAction SilentlyContinue; Start-Sleep -Seconds 2; Start-ScheduledTask -TaskName 'SerialStockTakeServer'"
  if not errorlevel 1 (
    echo   Background service restarted successfully!
  ) else (
    echo   NOTE: Run this file as Administrator to restart the background Scheduled Task.
  )
) else (
  echo   No Scheduled Task registered. If running Start Stock Take Server.bat, close and reopen that window.
)

echo.
echo   Update complete! Your database in data\stocktake.db was kept intact.
echo.
pause
