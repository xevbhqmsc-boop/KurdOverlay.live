@echo off
title KurdOverlay Local Server
echo Starting KurdOverlay...
echo.

echo [1/2] Starting Python server on port 3000...
start "KurdOverlay-Python" python server.py

echo [2/2] Starting Node.js TikTok service on port 8091...
cd tiktok-service
if not exist node_modules (
    echo Installing Node.js dependencies...
    npm install
)
set PORT=8091
start "KurdOverlay-Node" node server.js
cd ..

echo.
echo ====================================
echo   KurdOverlay is running!
echo   Dashboard: http://localhost:3000
echo   TikTok Service: http://localhost:8091
echo ====================================
echo.
echo Press any key to stop servers...
pause >nul

echo Stopping servers...
taskkill /FI "WINDOWTITLE eq KurdOverlay-Python" /F >nul 2>&1
taskkill /FI "WINDOWTITLE eq KurdOverlay-Node" /F >nul 2>&1
echo Done.
