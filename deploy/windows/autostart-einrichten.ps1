# Richtet den Autostart des Servers auf diesem Windows-Rechner ein (Aufgabenplanung, ohne Adminrechte).
#
#   autostart-einrichten.ps1              Aufgabe anlegen bzw. auf diesen Ordner aktualisieren
#   autostart-einrichten.ps1 -Starten     zusätzlich den Server gleich starten
#   autostart-einrichten.ps1 -Entfernen   Aufgabe löschen (ein laufender Server läuft weiter)
#
# Der Server startet, sobald sich der einrichtende Benutzer an Windows anmeldet, nicht schon davor.
param([switch]$Starten, [switch]$Entfernen, [string]$Name = 'Thekenwerk Server')
$ErrorActionPreference = 'Stop'

if ($Entfernen) {
  if (Get-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue) {
    Unregister-ScheduledTask -TaskName $name -Confirm:$false
    Write-Output 'Autostart entfernt. Ein laufender Server läuft weiter, bis sein Fenster geschlossen wird.'
  } else { Write-Output 'Es war kein Autostart eingerichtet.' }
  exit 0
}

$skript = Join-Path $PSScriptRoot 'server-starten.cmd'
$ich = [Security.Principal.WindowsIdentity]::GetCurrent().Name
$aktion = New-ScheduledTaskAction -Execute "$env:SystemRoot\System32\cmd.exe" -Argument "/c `"`"$skript`"`""
$ausloeser = New-ScheduledTaskTrigger -AtLogOn -User $ich
$benutzer = New-ScheduledTaskPrincipal -UserId $ich -LogonType Interactive -RunLevel Limited
# Auch im Akkubetrieb, ohne Zeitlimit, mit normaler statt niedriger Priorität
$regeln = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -Priority 5
[void](Register-ScheduledTask -TaskName $name -Action $aktion -Trigger $ausloeser -Principal $benutzer -Settings $regeln -Description 'Startet den Thekenwerk-Server bei der Anmeldung (deploy\windows).' -Force)
Write-Output "Autostart eingerichtet: Der Server startet bei jeder Anmeldung von $ich."

if ($Starten) {
  Start-ScheduledTask -TaskName $name
  Write-Output 'Server wird jetzt in einem minimierten Fenster gestartet.'
}
