# Handybestellung übers Internet (WireGuard + Caddy)

Gäste bestellen mit dem eigenen Handy über Mobilfunk, ohne ins Stand-WLAN zu müssen. Die App läuft weiter am Stand (Laptop oder Raspberry Pi), iPads, Bar und Monitor bleiben lokal. Das Internet ist nur ein **zusätzlicher Weg** für Handys: Fällt es aus, läuft der Stand ungestört weiter.

Alles ist Open Source und läuft auf eigener Hardware bzw. einem eigenen vServer. Es gibt keinen externen Tunneldienst.

```
Handy ──HTTPS──▶ vServer: Caddy ──WireGuard-Tunnel──▶ Stand: App :8080 ◀── iPads, Bar, Monitor (WLAN)
                 drinks.example.org     10.77.0.1 ⇄ 10.77.0.2
```

* **Caddy** auf dem vServer holt das HTTPS-Zertifikat selbst und leitet **nur die Gäste-Pfade** weiter.
* **WireGuard** verbindet den Stand mit dem vServer. Der Stand wählt sich von sich aus ein, deshalb muss am Messe-WLAN kein Port geöffnet werden. Nur ausgehendes UDP zum vServer muss erlaubt sein, das ist fast überall der Fall.
* **Zwei unabhängige Sperren:** Caddy lässt Bar, Administration und Anmeldung gar nicht durch. Zusätzlich behandelt die App alles, was aus dem Tunnel kommt, als öffentlich (`PUBLIC_PEERS`). Damit bleibt der Team-Zugang gesperrt, selbst wenn der Proxy einmal falsch eingestellt wäre.

## Was ihr braucht

* Einen kleinen **vServer** mit öffentlicher IP (1 CPU, 512 MB RAM reichen), z. B. Debian 12, mit Root-Zugang.
* Eine **(Sub-)Domain**, z. B. `drinks.example.org`, deren A-Eintrag (und ggf. AAAA) auf den vServer zeigt.
* Am Stand: **WireGuard** (Windows: offizielle WireGuard-App, Raspberry Pi: Paket `wireguard-tools`).

Die Beispieldateien in `deploy/` nutzen diese Werte. Bei Bedarf überall gleich ersetzen:

| Wert | Bedeutung |
|---|---|
| `drinks.example.org` | Eure Domain |
| `10.77.0.1` | Tunnel-Adresse des vServers |
| `10.77.0.2` | Tunnel-Adresse des Stand-Rechners |
| `51820` | UDP-Port von WireGuard auf dem vServer |

## 1. vServer einrichten

```sh
apt update && apt install -y wireguard caddy   # Caddy: Debian 13 direkt, Debian 12 über das Caddy-Paketarchiv (caddyserver.com/docs/install)
cd /etc/wireguard && umask 077
wg genkey | tee server.key | wg pubkey > server.pub
```

1. `deploy/wireguard/wg0-vserver.conf` nach `/etc/wireguard/wg0.conf` kopieren, `server.key` eintragen. Den öffentlichen Schlüssel des Stands (`stand.pub`, siehe Schritt 2) ebenfalls eintragen.
2. `systemctl enable --now wg-quick@wg0`
3. `deploy/caddy/Caddyfile` nach `/etc/caddy/Caddyfile` kopieren, Domain anpassen, `systemctl reload caddy`.
4. Firewall des vServers: eingehend nur **TCP 80, TCP 443, UDP 51820** (plus SSH). Beispiel mit ufw: `ufw allow 80,443/tcp && ufw allow 51820/udp && ufw allow OpenSSH && ufw enable`.

Der vServer leitet nichts ins Stand-Netz weiter: kein IP-Forwarding, kein NAT. Er sieht vom Stand nur die eine Adresse `10.77.0.2`.

## 2. Stand-Rechner einrichten

Schlüssel erzeugen (Windows: die WireGuard-App erzeugt ihn beim „Leeren Tunnel hinzufügen“ selbst und zeigt den öffentlichen Schlüssel an):

```sh
wg genkey | tee stand.key | wg pubkey > stand.pub
```

Dann `deploy/wireguard/wg0-stand.conf` übernehmen, `stand.key` und `server.pub` eintragen, `Endpoint` auf die Domain des vServers setzen.

* **Raspberry Pi / Linux:** Datei nach `/etc/wireguard/wg0.conf`, dann `systemctl enable --now wg-quick@wg0`. Der Tunnel startet danach bei jedem Hochfahren mit.
* **Windows:** Inhalt in der WireGuard-App einfügen und „Aktivieren“. Das ist eine Installation auf dem Laptop, also nur nach Absprache.

`AllowedIPs = 10.77.0.1/32` sorgt dafür, dass **nur** der Verkehr zum vServer durch den Tunnel geht. Der übrige Internetverkehr des Laptops und die DNS-Einstellungen bleiben unverändert.

### Windows: Firewall für den Tunnel

Windows ordnet den WireGuard-Adapter meist dem Profil **„Öffentlich“** zu. Ist Node dort gesperrt (empfohlen im Uni- oder Messe-WLAN), erreicht Caddy die App nicht. Statt das ganze Profil zu öffnen, eine enge Regel nur für den vServer anlegen (PowerShell als Administrator):

```powershell
New-NetFirewallRule -DisplayName "Cocktailbestellung über WireGuard" -Direction Inbound -Protocol TCP -LocalPort 8080 -RemoteAddress 10.77.0.1 -Action Allow
```

Das ist eine Netzwerkänderung am Laptop und nur nach ausdrücklichem Okay einzurichten. Auf dem Raspberry Pi gibt es diesen Schritt nicht.

## 3. App starten

Die App braucht drei zusätzliche Einstellungen. Windows (in der Eingabeaufforderung vor `start.bat`):

```bat
set PUBLIC_BASE_URL=https://drinks.example.org
set TRUST_PROXY=10.77.0.1
set PUBLIC_PEERS=10.77.0.1
start.bat
```

Raspberry Pi / Linux (z. B. in der systemd-Unit unter `Environment=`):

```sh
PUBLIC_BASE_URL=https://drinks.example.org TRUST_PROXY=10.77.0.1 PUBLIC_PEERS=10.77.0.1 npm start
```

| Einstellung | Wofür |
|---|---|
| `PUBLIC_BASE_URL` | Öffentliche Adresse. Über diesen Hostnamen gibt es nur Gästeseiten. |
| `TRUST_PROXY=10.77.0.1` | Die App glaubt die Gäste-IP aus `X-Forwarded-For` nur, wenn die Anfrage vom vServer kommt. Die Bestellgrenzen pro IP wirken dann pro Handy statt für alle zusammen. |
| `PUBLIC_PEERS=10.77.0.1` | Alles vom vServer gilt als öffentlich, egal welcher Host-Header kommt (zweite Sperre). |

`HOST` bleibt auf dem Standard `0.0.0.0`, damit iPads und Bar die App weiter über das WLAN erreichen.

Zum Schluss in der Administration unter „Gästezugang & QR-Codes“ die öffentliche Adresse `https://drinks.example.org/m` eintragen und die Handybestellung einschalten. Die QR-Codes auf Plakaten und Tischaufstellern zeigen dann auf diese Adresse.

## 4. Prüfen

1. Am Handy **im Mobilfunk** (WLAN aus) `https://drinks.example.org` öffnen: Die Getränkekarte erscheint.
2. Eine Testbestellung aufgeben: Sie erscheint sofort an der Bar.
3. `https://drinks.example.org/bar` und `/admin` öffnen: „Nicht gefunden“.
4. Laptop zuklappen oder Tunnel trennen: Das Handy zeigt „Bestellung gerade nicht erreichbar“. Am Stand läuft alles weiter.

## Welche Pfade durchgelassen werden

Im Caddyfile steht die Liste im Block `@gast`: `/m`, `/e/<kurzname>/m`, `/beleg/…` (Belege), `/api/guest/…`, `/api/receipt/…`, `/api/stream` (Live-Updates), `/api/health`, `/api/session`, `/api/qr.svg`, `/go/…` (Angebots- und Spendenlinks), `/js/…`, `/css/…`, `/media/…`. Alles andere beantwortet Caddy mit 404.

Kommt in der Gästeseite eine neue Schnittstelle dazu, muss sie hier ergänzt werden. `test/internet.test.js` prüft das bei jedem `npm test`: Es liest die Liste aus dem Caddyfile, vergleicht sie mit den Aufrufen in `public/js/guest.js` und spielt eine Bestellung über einen nachgebauten Proxy durch.

## Datenschutz

* Caddy schreibt ohne `log`-Block keine Zugriffsprotokolle. Die Gäste-IP landet also nicht in Logdateien des vServers.
* Bestellungen und Daten liegen weiter nur am Stand. Der vServer speichert nichts außer seinem HTTPS-Zertifikat.
* Im Datenschutzhinweis der Veranstaltung den vServer-Anbieter als Auftragsverarbeiter nennen, wenn ihr einen Mietserver nutzt.

## Wenn etwas nicht geht

| Anzeichen | Ursache und Abhilfe |
|---|---|
| Handy: „Bestellung gerade nicht erreichbar“ | Tunnel steht nicht. Am Stand in der WireGuard-App bzw. mit `wg show` prüfen, ob ein „latest handshake“ angezeigt wird. Messe-WLAN blockiert evtl. UDP: Mobilfunk-Router am Stand nutzen. |
| Handshake ja, Seite trotzdem nicht erreichbar | Windows-Firewall (siehe oben) oder App läuft nicht. Auf dem vServer `curl -I http://10.77.0.2:8080/api/health` testen. |
| Zertifikatsfehler | Domain zeigt noch nicht auf den vServer oder Port 80/443 ist zu. `journalctl -u caddy` zeigt den Grund. |
| Alle Handys bekommen „zu viele Bestellungen“ | `TRUST_PROXY` fehlt, alle Handys erscheinen als eine IP. |
| Live-Status kommt verzögert | Ein anderer Proxy dazwischen puffert. Mit Caddy und `flush_interval -1` kommt er sofort. |
