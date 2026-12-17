@echo off
title OpenLeague Game
echo ==========================================
echo   OpenLeague - powered by RocketSim
echo   Opening the game in your browser...
echo ==========================================
cd /d "%~dp0"
start "OpenLeague Bridge" cmd /c "python "%~dp0bridge\rlbot_bridge.py""
timeout /t 2 /nobreak >nul
start "" "http://localhost:8123/game/dist/index.html"
echo.
echo If the page fails to load, wait a few seconds and press F5.
echo Keep the Bridge window open while playing - it streams your
echo real Rocket League data for the ghost overlay.
echo (No Rocket League running? The game still works standalone.)
pause >nul
