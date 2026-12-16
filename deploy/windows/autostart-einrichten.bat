@echo off
REM Doppelklick: Server ab jetzt bei jeder Windows-Anmeldung starten. Abschalten: autostart-einrichten.bat -Entfernen
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0autostart-einrichten.ps1" %*
pause
