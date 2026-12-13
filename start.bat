@echo off
REM Startet die Cocktailbestellung auf diesem Windows-Rechner.
REM Beim allerersten Start wird die Beispielveranstaltung angelegt.
REM Der Waechter startet den Server neu, wenn er abstuerzt oder haengt (server\waechter.js).
cd /d "%~dp0"
title Cocktailbestellung - Fenster offen lassen, nicht hineinklicken
where node >nul 2>nul || (echo Node.js fehlt. Bitte von https://nodejs.org installieren ^(LTS^). & pause & exit /b 1)
REM Klick ins Fenster soll den Server nicht anhalten (Schnellbearbeitung aus)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\markieren-aus.ps1" >nul 2>nul
node server\waechter.js --seed %*
pause
