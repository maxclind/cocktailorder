# Betrieb auf dem Raspberry Pi

Statt des Laptops kann ein Raspberry Pi die App am Stand betreiben. Er startet sie beim Einschalten selbst, startet sie nach einem Absturz oder Hänger neu (über den Wächter `server/waechter.js`) und braucht keinen Bildschirm. iPads, Bar und Monitor öffnen die Seiten wie gewohnt im Browser. Mit zwei Pis und einem Schiedsrichter übernimmt bei einem Ausfall der zweite Pi von selbst: [FAILOVER.md](FAILOVER.md).

## Was ihr braucht

| | Empfehlung |
|---|---|
| Modell | **Raspberry Pi 5** (2 GB reichen) oder Pi 4 (2 GB+). Pi 3 und Zero 2 W gehen auch, sind bei vielen Geräten aber langsamer. |
| System | **Raspberry Pi OS Lite (64-Bit)**, mit dem Raspberry Pi Imager auf eine microSD-Karte (oder besser einen USB-SSD) schreiben. 32-Bit geht nicht. |
| Netzteil | Das offizielle Netzteil (Pi 5: 27 W). Schwache Netzteile führen zu Abstürzen. |
| Uhr | Pi 5 hat eine eingebaute Uhr; mit der kleinen Uhr-Batterie (RTC-Batterie) behält er die Zeit auch ohne Strom. Pi 4 und älter haben keine Uhr, siehe unten. |
| Netz | Netzwerkkabel zum Stand-Router ist am zuverlässigsten. WLAN geht auch. |

Im Raspberry Pi Imager unter „Einstellungen bearbeiten“ vorab festlegen: Hostname **`cocktail`**, Benutzer und Passwort, ggf. WLAN, und **SSH aktivieren**.

## Einrichten (einmalig, ca. 10 Minuten)

Am Pi (per Tastatur oder `ssh <benutzer>@cocktail.local`):

```sh
sudo apt update && sudo apt install -y git
git clone https://github.com/maxclind/cocktailorder.git
cd cocktailorder
sudo ./deploy/raspberrypi/install.sh
```

Das Skript

1. installiert Node.js 24, falls keine passende Version da ist (aus dem Paketarchiv von NodeSource; die Version von Raspberry Pi OS ist für SQLite zu alt),
2. legt den Systembenutzer `cocktail` an und kopiert das Programm nach `/opt/cocktailbestellung`,
3. fragt einmal nach **Admin- und Bar-Passwort** (mindestens 10 Zeichen) und legt die Beispielveranstaltung an,
4. richtet den Dienst `cocktailbestellung` ein, der bei jedem Einschalten startet, und zeigt die Adressen an.

Danach im Browser: **`http://cocktail.local:8080/admin`**. Die Daten liegen in `/var/lib/cocktailbestellung` (SQLite `db.sqlite`, `backups/`, `media/`).

### Ohne :8080 in der Adresse

In `/etc/cocktailbestellung.env` die Zeile `PORT=80` eintragen (ohne `#`), dann `sudo systemctl restart cocktailbestellung`. Die Adresse ist dann einfach `http://cocktail.local`.

### Adresse für iPads und QR-Codes

`cocktail.local` funktioniert auf iPads, iPhones und Macs, meist auch unter Windows und Android. Für Poster und QR-Codes ist eine **feste IP-Adresse** sicherer: im Stand-Router dem Pi immer dieselbe Adresse zuweisen (DHCP-Reservierung) und diese in der Administration unter „Gästezugang & QR-Codes“ verwenden.

## Bedienung

| Was | Befehl |
|---|---|
| Läuft er? | `systemctl status cocktailbestellung` |
| Protokoll ansehen | `journalctl -u cocktailbestellung -f` |
| Neu starten | `sudo systemctl restart cocktailbestellung` |
| Anhalten | `sudo systemctl stop cocktailbestellung` |
| Ausschalten (sauber) | `sudo poweroff`, erst danach den Stecker ziehen |
| Passwort vergessen | `sudo systemctl stop cocktailbestellung`, dann `cd /opt/cocktailbestellung && sudo -u cocktail env DATA_DIR=/var/lib/cocktailbestellung ADMIN_PASSWORD='neues-passwort' BAR_PASSWORD='neues-bar-pw' node server/index.js --nur-passwoerter`, dann wieder starten |

Einfach den Stecker ziehen ist meist unproblematisch (jede Bestellung ist sofort gespeichert), aber `sudo poweroff` schont die Speicherkarte.

## Aktualisieren

```sh
cd ~/cocktailorder
git pull
sudo ./deploy/raspberrypi/install.sh
```

Das Skript hält den Dienst an, sichert `db.sqlite` nach `backups/db-vor-update-….sqlite`, spielt das neue Programm ein und startet wieder. Daten und Passwörter bleiben unverändert.

## Daten vom Laptop übernehmen

1. Am Laptop den Server beenden.
2. Den Inhalt von `data\` (also `db.sqlite` bzw. `db.json` und den Ordner `media\`) auf den Pi kopieren, z. B. per USB-Stick oder `scp`.
3. Am Pi:
   ```sh
   sudo systemctl stop cocktailbestellung
   sudo cp -r <kopierte Dateien>/* /var/lib/cocktailbestellung/
   sudo chown -R cocktail:cocktail /var/lib/cocktailbestellung
   sudo systemctl start cocktailbestellung
   ```

Nur eine Veranstaltung ohne Bestellungen umziehen geht auch über „Veranstaltungen → Exportdatei importieren“.

## Uhrzeit ohne Internet

Bestellzeiten, Auswertung und die Löschfrist richten sich nach der Uhr des Pi. Mit Internet stellt er sie selbst. Ohne Internet:

* **Pi 5 mit Uhr-Batterie:** Die Zeit bleibt erhalten, nichts zu tun.
* **Pi 4 und älter:** Nach dem Einschalten steht die Uhr auf dem Stand beim letzten Herunterfahren. Entweder kurz Internet geben (Handy-Hotspot reicht) oder die Zeit von Hand setzen: `sudo date -s "2027-03-14 10:30"`. Alternativ ein kleines RTC-Modul nachrüsten.

Bar und Administration zeigen einen Hinweis, wenn die Uhr des Servers mehr als 5 Minuten von der des iPads abweicht.

## Abholmonitor direkt am Pi (optional)

Hängt der Monitor per HDMI am Pi, kann der Pi den Abholmonitor selbst zeigen. Dafür die Variante **Raspberry Pi OS mit Desktop** (64-Bit) verwenden und nach der Einrichtung:

```sh
mkdir -p ~/.config/autostart
cat > ~/.config/autostart/abholmonitor.desktop <<'EOF'
[Desktop Entry]
Type=Application
Name=Abholmonitor
Exec=sh -c 'sleep 10; chromium --kiosk --noerrdialogs --disable-infobars --incognito http://localhost:8080/monitor'
EOF
```

Bei der Desktop-Variante im Raspberry Pi Imager die automatische Anmeldung aktiv lassen. Beenden mit Alt+F4.

## Internetbestellung

Der Pi eignet sich gut als Stand-Rechner für die Handybestellung über das Internet (WireGuard + Caddy, siehe [INTERNET.md](INTERNET.md)): WireGuard mit `sudo apt install wireguard`, die Einstellungen `PUBLIC_BASE_URL`, `TRUST_PROXY` und `PUBLIC_PEERS` gehören in `/etc/cocktailbestellung.env`. Anders als unter Windows braucht es keine Firewall-Ausnahme.
