#!/usr/bin/env sh
# Startet die Planung (Rezepte, Zutatenpreise, Kalkulation) auf diesem Rechner: http://127.0.0.1:8090/
# Läuft nie gleichzeitig mit dem Veranstaltungsserver (start.sh).
cd "$(dirname "$0")" && exec node planung/server/index.js "$@"
