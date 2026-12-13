#!/usr/bin/env bash
# Richtet die Cocktailbestellung auf einem Raspberry Pi (Raspberry Pi OS 64 Bit) als Dienst ein,
# der beim Einschalten automatisch startet. Aufruf im ausgecheckten Repository:
#
#   sudo ./deploy/raspberrypi/install.sh
#
# Mehrfach ausführbar: Ein zweiter Aufruf aktualisiert das Programm und lässt die Daten in Ruhe.
#   - Programm:  /opt/cocktailbestellung
#   - Daten:     /var/lib/cocktailbestellung (SQLite db.sqlite, backups/, media/)
#   - Dienst:    cocktailbestellung.service (Benutzer „cocktail“)
#   - Optionen:  /etc/cocktailbestellung.env
set -euo pipefail

APP_DIR=/opt/cocktailbestellung
DATA_DIR=/var/lib/cocktailbestellung
ENV_FILE=/etc/cocktailbestellung.env
UNIT=/etc/systemd/system/cocktailbestellung.service
SRC_DIR="$(cd "$(dirname "$0")/../.." && pwd)"
NODE_MAJOR=24
NODE_MIN="22.13.0"

say() { printf '\n\033[1m%s\033[0m\n' "$*"; }
fail() { printf '\nFehler: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" -eq 0 ] || fail "Bitte mit sudo starten: sudo $0"
[ -f "$SRC_DIR/server/index.js" ] || fail "server/index.js nicht gefunden. Das Skript muss im Repository liegen ($SRC_DIR)."

case "$(uname -m)" in
  aarch64|arm64|x86_64) ;;
  *) fail "Dieses System ist $(uname -m). Bitte Raspberry Pi OS in der 64-Bit-Version verwenden (Pi 3, 4, 5, Zero 2 W)." ;;
esac

# ------------------------------------------------------------------ Node.js
version_ge() { [ "$(printf '%s\n%s\n' "$2" "$1" | sort -V | head -n1)" = "$2" ]; }
NODE_OK=no
if command -v node >/dev/null 2>&1; then
  CUR="$(node -v | sed 's/^v//')"
  if version_ge "$CUR" "$NODE_MIN" && node -e "require('node:sqlite')" 2>/dev/null; then NODE_OK=yes; fi
fi
if [ "$NODE_OK" = no ]; then
  say "Node.js $NODE_MAJOR wird installiert (gebraucht wird mindestens $NODE_MIN für SQLite) …"
  apt-get update
  apt-get install -y ca-certificates curl gnupg
  install -d -m 0755 /etc/apt/keyrings
  curl -fsSL https://deb.nodesource.com/gpgkey/nodesource-repo.gpg.key | gpg --dearmor --yes -o /etc/apt/keyrings/nodesource.gpg
  echo "deb [signed-by=/etc/apt/keyrings/nodesource.gpg] https://deb.nodesource.com/node_$NODE_MAJOR.x nodistro main" > /etc/apt/sources.list.d/nodesource.list
  apt-get update
  apt-get install -y nodejs
fi
node -e "require('node:sqlite')" 2>/dev/null || fail "Node.js $(node -v) bringt kein SQLite mit."
say "Node.js $(node -v) ist bereit."

# ------------------------------------------------------------------ Benutzer und Programm
id cocktail >/dev/null 2>&1 || useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin cocktail
install -d -m 0750 -o cocktail -g cocktail "$DATA_DIR"

WAS_RUNNING=no
if systemctl is-active --quiet cocktailbestellung 2>/dev/null; then
  WAS_RUNNING=yes
  say "Dienst wird für das Update angehalten …"
  systemctl stop cocktailbestellung
  if [ -f "$DATA_DIR/db.sqlite" ]; then
    STAMP="$(date +%Y-%m-%dT%H-%M-%S)"
    install -d -m 0750 -o cocktail -g cocktail "$DATA_DIR/backups"
    cp -a "$DATA_DIR/db.sqlite" "$DATA_DIR/backups/db-vor-update-$STAMP.sqlite"
    echo "Sicherung: $DATA_DIR/backups/db-vor-update-$STAMP.sqlite"
  fi
fi

say "Programm nach $APP_DIR kopieren …"
install -d -m 0755 "$APP_DIR"
# Nur das Programm, nie Daten oder Git-Verlauf
tar -C "$SRC_DIR" --exclude=./data --exclude=./.git --exclude=./node_modules -cf - . | tar -C "$APP_DIR" -xf -
chown -R root:root "$APP_DIR"

# ------------------------------------------------------------------ Einstellungen
if [ ! -f "$ENV_FILE" ]; then
  cat > "$ENV_FILE" <<'ENV'
# Einstellungen der Cocktailbestellung (siehe docs/BETRIEB.md). Nach Änderungen:
#   sudo systemctl restart cocktailbestellung
# PORT=80
# PUBLIC_BASE_URL=https://drinks.example.org
# TRUST_PROXY=10.77.0.1
# PUBLIC_PEERS=10.77.0.1
# Zweite Sicherungskopie auf einem USB-Stick (Pfad zusätzlich in ReadWritePaths erlauben, docs/BETRIEB.md):
# BACKUP_DIR2=/media/stick/cocktail-sicherung
# Ausfallsicherung mit Ersatzserver und Schiedsrichter (docs/FAILOVER.md):
# FAILOVER=an
# FAILOVER_NAME=a
# FAILOVER_PARTNER=http://192.168.178.22:8080
# FAILOVER_SCHIEDSRICHTER=http://192.168.178.10:8090
# FAILOVER_SCHLUESSEL=mindestens-16-zeichen-ueberall-gleich
# FAILOVER_ADRESSE_AN=/opt/cocktailbestellung/deploy/raspberrypi/adresse.sh an 192.168.178.50/24 eth0
# FAILOVER_ADRESSE_AUS=/opt/cocktailbestellung/deploy/raspberrypi/adresse.sh aus 192.168.178.50/24 eth0
ENV
  chmod 0644 "$ENV_FILE"
fi

# ------------------------------------------------------------------ Passwörter beim ersten Mal
FIRST=no
[ -f "$DATA_DIR/db.sqlite" ] || [ -f "$DATA_DIR/db.json" ] || FIRST=yes
if [ "$FIRST" = yes ]; then
  say "Erste Einrichtung: Passwörter festlegen (mindestens 10 Zeichen). Dazu wird die Beispielveranstaltung angelegt."
  if [ -n "${ADMIN_PASSWORD:-}" ] && [ -n "${BAR_PASSWORD:-}" ]; then
    echo "Passwörter aus ADMIN_PASSWORD und BAR_PASSWORD übernommen."
  elif [ -t 0 ]; then
    read -r -s -p "Admin-Passwort (Administration und Bar): " ADMIN_PASSWORD; echo
    read -r -s -p "Bar-Passwort (nur Bar & Ausgabe):        " BAR_PASSWORD; echo
  fi
  if [ -n "${ADMIN_PASSWORD:-}" ] && [ -n "${BAR_PASSWORD:-}" ]; then
    ( cd "$APP_DIR" && runuser -u cocktail -- env DATA_DIR="$DATA_DIR" ADMIN_PASSWORD="$ADMIN_PASSWORD" BAR_PASSWORD="$BAR_PASSWORD" node server/index.js --nur-passwoerter --seed ) \
      || fail "Passwörter konnten nicht gespeichert werden (zu kurz?). Skript einfach erneut starten."
  else
    echo "Keine Passwörter eingegeben. Der Server erzeugt beim ersten Start welche:"
    echo "  sudo journalctl -u cocktailbestellung | grep Passwort"
  fi
  unset ADMIN_PASSWORD BAR_PASSWORD
fi

# ------------------------------------------------------------------ Dienst
install -m 0644 "$SRC_DIR/deploy/raspberrypi/cocktailbestellung.service" "$UNIT"
systemctl daemon-reload
systemctl enable cocktailbestellung >/dev/null
systemctl restart cocktailbestellung

PORT_NOW="$( (grep -E '^PORT=' "$ENV_FILE" || true) | tail -n1 | cut -d= -f2 | tr -d '[:space:]"')"
PORT_NOW="${PORT_NOW:-8080}"
for _ in $(seq 1 20); do
  if curl -fsS "http://127.0.0.1:$PORT_NOW/api/health" >/dev/null 2>&1; then break; fi
  sleep 1
done
curl -fsS "http://127.0.0.1:$PORT_NOW/api/health" >/dev/null 2>&1 || fail "Der Dienst antwortet nicht. Details: sudo journalctl -u cocktailbestellung -n 50"

HOST="$(hostname).local"
SUFFIX=""; [ "$PORT_NOW" = 80 ] || SUFFIX=":$PORT_NOW"
say "Fertig. Die Cocktailbestellung startet ab jetzt bei jedem Einschalten von selbst."
echo "  Administration  http://$HOST$SUFFIX/admin"
echo "  Bar & Ausgabe   http://$HOST$SUFFIX/bar"
echo "  Gäste-iPad      http://$HOST$SUFFIX/kiosk"
echo "  Abholmonitor    http://$HOST$SUFFIX/monitor"
for ip in $(hostname -I 2>/dev/null); do case "$ip" in *:*) ;; *) echo "  oder per IP     http://$ip$SUFFIX/";; esac; done
echo
echo "Status: systemctl status cocktailbestellung   Protokoll: journalctl -u cocktailbestellung -f"
[ "$WAS_RUNNING" = yes ] && echo "Update eingespielt, Daten unverändert in $DATA_DIR."
exit 0
