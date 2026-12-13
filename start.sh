#!/usr/bin/env sh
# Startet die Cocktailbestellung (macOS/Linux). Beim ersten Start wird die Beispielveranstaltung angelegt.
# Der Wächter startet den Server neu, wenn er abstürzt oder hängt (server/waechter.js).
cd "$(dirname "$0")" && exec node server/waechter.js --seed "$@"
