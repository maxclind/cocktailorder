#!/usr/bin/env sh
# Startet die Cocktailbestellung (macOS/Linux). Beim ersten Start wird die Beispielveranstaltung angelegt.
cd "$(dirname "$0")" && exec node server/index.js --seed "$@"
