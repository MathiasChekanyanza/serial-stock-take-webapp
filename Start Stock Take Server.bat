@echo off
title Serial Stock Take Server (Node.js + SQLite)
cd /d "%~dp0"

where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo   Node.js is not installed on this server.
  echo   Install Node.js 22.5 or newer from https://nodejs.org
  echo   then double-click this file again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules" (
  echo.
  echo   Installing dependencies ^(first run only^)...
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   Dependency installation failed. Check your network connection and try again.
    pause
    exit /b 1
  )
)

if not exist "dist\index.html" (
  echo.
  echo   Building React PWA frontend ^(first run only^)...
  call npm run build
  if errorlevel 1 (
    echo.
    echo   Frontend build failed.
    pause
    exit /b 1
  )
)

node server/index.js %*
echo.
echo   The server has stopped.
pause
