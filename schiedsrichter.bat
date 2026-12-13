@echo off
REM Schiedsrichter der Ausfallsicherung auf diesem Windows-Rechner (docs\FAILOVER.md).
REM Den Schluessel unten einmal setzen, genauso wie auf beiden Servern (mindestens 16 Zeichen).
REM Fuer einen Aufbau nur mit Windows-Laptops zusaetzlich die Weiterleitung einschalten (zwei Zeilen unten ohne REM).
cd /d "%~dp0"
title Cocktailbestellung Schiedsrichter - Fenster offen lassen, nicht hineinklicken
where node >nul 2>nul || (echo Node.js fehlt. Bitte von https://nodejs.org installieren ^(LTS^). & pause & exit /b 1)
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0deploy\windows\markieren-aus.ps1" >nul 2>nul
set FAILOVER_SCHLUESSEL=HIER-DEN-GEMEINSAMEN-SCHLUESSEL-EINTRAGEN
set SCHIEDSRICHTER_PORT=8070
REM set WEITERLEITUNG_PORT=8080
REM set FAILOVER_KNOTEN=a=http://192.168.178.21:8080,b=http://192.168.178.22:8080
node server\failover\schiedsrichter.js
pause
