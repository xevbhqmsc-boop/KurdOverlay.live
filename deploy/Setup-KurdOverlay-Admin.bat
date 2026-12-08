@echo off
REM ===========================================================================
REM  KurdOverlay - admin setup (double-click, then click "Yes" on the UAC box)
REM
REM  1. registers the two BOOT tasks (site comes back after any restart,
REM     without anyone logging in)
REM  2. if the named tunnel is already configured, installs cloudflared
REM     as a Windows service and disables the old random-URL tunnel task
REM
REM  Nothing is stopped or deleted. Safe to run more than once.
REM ===========================================================================
setlocal
net session >nul 2>&1
if not "%errorlevel%"=="0" (
  echo Requesting administrator rights...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

cd /d "%~dp0"

echo.
echo === [1/2] Boot tasks ===
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-boot-tasks.ps1"

if exist "%USERPROFILE%\.cloudflared\config.yml" (
  echo.
  echo === [2/2] cloudflared Windows service ===
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0install-cloudflared-service.ps1" -DisableQuickTunnel
) else (
  echo.
  echo [2/2] skipped: no named tunnel yet ^(%USERPROFILE%\.cloudflared\config.yml missing^)
)

echo.
echo ============================================
echo  Done. You can close this window.
echo ============================================
pause
