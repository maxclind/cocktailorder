@echo off
REM Startet den Server in einem eigenen, minimierten Fenster. Die Autostart-Aufgabe ruft diese Datei auf
REM (siehe autostart-einrichten.ps1); ein Doppelklick geht genauso.
REM Anders als start.bat legt sie nie eine Beispielveranstaltung an.
REM Eigene Einstellungen (z. B. set BACKUP_DIR2=...) gehoeren in data\umgebung.cmd. Die Datei bleibt auf diesem Rechner.
if /i not "%~1"=="fenster" (
  start "Thekenwerk" /min "%~f0" fenster
  exit /b 0
)
cd /d "%~dp0..\.."
title Cocktailbestellung - Fenster offen lassen, nicht hineinklicken
where node >nul 2>nul || (echo Node.js fehlt. Bitte von https://nodejs.org installieren ^(LTS^). & pause & exit 1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0markieren-aus.ps1" >nul 2>nul
if exist "data\umgebung.cmd" call "data\umgebung.cmd"
node server\waechter.js
if errorlevel 1 pause
exit
