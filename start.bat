@echo off
REM Startet die Cocktailbestellung auf diesem Windows-Rechner.
REM Beim allerersten Start wird die Beispielveranstaltung angelegt.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js fehlt. Bitte von https://nodejs.org installieren ^(LTS^). & pause & exit /b 1)
node server\index.js --seed %*
pause
