@echo off
title OpenLeague Bridge
echo ==========================================
echo   OpenLeague Bridge - starting up...
echo   A browser window will open automatically.
echo ==========================================
cd /d "%~dp0"
python "%~dp0bridge\rlbot_bridge.py"
echo.
echo The bridge closed unexpectedly. Press any key to exit.
pause >nul
