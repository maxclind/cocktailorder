@echo off
REM Startet die Planung (Rezepte, Zutatenpreise, Kalkulation) auf diesem Windows-Rechner.
REM Laeuft nie gleichzeitig mit dem Veranstaltungsserver (start.bat): diesen vorher beenden.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js fehlt. Bitte von https://nodejs.org installieren ^(LTS^). & pause & exit /b 1)
node planung\server\index.js %*
pause
