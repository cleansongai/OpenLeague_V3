@echo off
title OpenLeague Auto-Tuner
echo ==============================================
echo   OpenLeague Auto-Tuner
echo   Tweaks physics constants against the live
echo   last-30-seconds of gameplay, forever.
echo   Improved constants are saved automatically.
echo   (Keep this window open while playing.)
echo ==============================================
cd /d "%~dp0"
node "%~dp0tools\auto_tune.mjs"
echo.
echo The tuner stopped unexpectedly. Press any key to exit.
pause >nul
