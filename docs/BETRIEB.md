# Betriebshandbuch für den Messestand

## Aufbau

```
                 Stand-WLAN / LAN (eigener Router)
   ┌────────────┬─────────────┬─────────────┬──────────────┐
 Laptop       Gäste-iPads   Bar-iPads     Monitor       Gästehandys (optional)
 (Server)     /kiosk        /bar          /monitor      /m
```

* **Ein Laptop** führt den Server aus (`start.bat` bzw. `./start.sh`). Alle Daten liegen in `data/` auf diesem Laptop. Alternativ ein **Raspberry Pi**, der die App beim Einschalten selbst startet: [RASPBERRYPI.md](RASPBERRYPI.md).
* Der Laptop braucht im Stand-WLAN eine **feste IP-Adresse**. Am einfachsten reservierst du sie im Router (DHCP-Reservierung), damit sich die Adresse nicht ändert.
* Energiesparmodus und automatische Updates auf dem Laptop für die Messetage ausschalten. Netzteil anschließen.
* Windows fragt beim ersten Start, ob Node.js im Netzwerk erreichbar sein darf. Für **private Netzwerke** erlauben.

## Geräte einrichten

| Gerät | Adresse | Tipps |
|---|---|---|
| Gäste-iPad | `http://<laptop-ip>:8080/kiosk` | In Safari öffnen, „Teilen → Zum Home-Bildschirm“, dann von dort starten (Vollbild). Mit **Geführtem Zugriff** (Einstellungen → Bedienungshilfen) auf die App sperren. Automatische Sperre aus. |
| Bar-/Ausgabe-iPad | `http://<laptop-ip>:8080/bar` | Einmal mit dem Bar-Passwort anmelden (bleibt 14 Tage). Das Admin-Passwort nur auf Geräten der Standorganisation verwenden. Oben einen Gerätenamen eintragen, z. B. „Bar links“. Ein iPad kann auf „Zubereitung“, ein anderes auf „Ausgabe“ stehen. |
| Monitor | `http://<laptop-ip>:8080/monitor` | Browser im Vollbild (F11, oder einmal antippen bzw. klicken). Ruhezustand des Bildschirms aus. |
| Administration | `http://<laptop-ip>:8080/admin` | Auf dem Laptop selbst oder einem Team-Gerät. |

## Gästehandys per QR-Code

In **Administration → Gästezugang & QR-Codes** die Handybestellung einschalten und mindestens eine Variante eintragen. Das **Stand-Poster** (`/poster`) druckt die passenden QR-Codes.

### Variante A: lokales Gäste-WLAN

* Gäste verbinden sich mit dem Stand-WLAN (der WLAN-QR-Code auf dem Poster hilft) und scannen danach den Bestell-QR-Code `http://<laptop-ip>:8080/m`.
* Kein Internet nötig. Die Gäste teilen sich das Netz mit den Stand-Geräten. Ideal ist ein eigenes Gäste-WLAN mit **Client-Isolation**, das aber den Laptop erreichen darf. Sonst nutzen Gäste dasselbe WLAN wie die iPads. Bar und Admin sind trotzdem durch Passwörter geschützt.
* Viele Handys verlassen ein WLAN ohne Internet automatisch. Den Gästen hilft der Hinweis „Mobile Daten ausschalten bzw. WLAN beibehalten“, oder ihr nutzt Variante B.

### Variante B: öffentlicher HTTPS-Zugang (Mobilfunk/Internet)

Separat einzurichten, Schritt für Schritt in **[docs/INTERNET.md](INTERNET.md)**: ein eigener vServer mit **Caddy** (HTTPS) und einem **WireGuard**-Tunnel zum Stand-Rechner, alles Open Source, kein externer Tunneldienst. Beispielkonfigurationen liegen in `deploy/`. Grundsätzlich geht jeder Reverse-Proxy mit HTTPS, der den Stand auf Port 8080 erreicht.

Dann in der Administration die **öffentliche Adresse** eintragen, z. B. `https://drinks.example.org/m`. Wichtig:

* Über diesen Hostnamen liefert der Server **nur Gästeseiten**. `/bar`, `/admin`, `/login` und alle Team-Schnittstellen sind dort gesperrt bzw. werden auf `/m` umgeleitet. Weitere öffentliche Hostnamen lassen sich mit `PUBLIC_HOSTS=host1,host2` angeben.
* Der Proxy muss den ursprünglichen Host als `Host` oder `X-Forwarded-Host` weitergeben (Caddy macht das automatisch). Zusätzlich `PUBLIC_PEERS` setzen, dann ist alles aus dem Tunnel öffentlich, egal welcher Host.
* Schutz gegen Missbrauch: pro Handy höchstens eine offene Bestellung (einstellbar) und höchstens 20 Handybestellungen je IP in 10 Minuten. Bei Bedarf schaltet die Bar die Handybestellung unter „Verfügbarkeit“ sofort ab.

### Einstellungen für den Betrieb hinter Tunnel oder Proxy

Ohne diese Variablen läuft alles wie bisher lokal. Sie werden beim Start gesetzt (unter Windows z. B. `set TRUST_PROXY=loopback` vor `start.bat`).

| Variable | Bedeutung |
|---|---|
| `PUBLIC_BASE_URL` | Öffentliche Adresse, z. B. `https://drinks.example.org`. Muss `https://` sein. Ihr Hostname gilt automatisch als öffentlicher Host (nur Gästeseiten). |
| `PUBLIC_HOSTS` | Weitere öffentliche Hostnamen, durch Komma getrennt. |
| `PUBLIC_PEERS` | IP-Adressen, deren Anfragen immer als öffentlich gelten (nur Gästeseiten), z. B. die Tunnel-Adresse des vServers `10.77.0.1`. Zweite Sperre unabhängig vom Host-Header. |
| `TRUST_PROXY` | Wem die Weiterleitungs-Header (`X-Forwarded-For`, `CF-Connecting-IP`, `X-Forwarded-Proto`) geglaubt werden: `loopback` (Proxy läuft auf demselben Rechner), eine Liste von IPs (bei WireGuard: `10.77.0.1`) oder `true` für alle. Ohne die Variable werden diese Header ignoriert, sonst könnte jeder das Bestell-Limit pro IP umgehen. |
| `COOKIE_SECURE` | `auto` (Standard): Team-Sitzungen über HTTPS bekommen ein sicheres Cookie `__Host-cb_staff`, dazu HSTS. `true`/`false` erzwingt es. |
| `DATA_DIR` | Ordner für Daten (Standard `data/`). |
| `BACKUP_DIR2` | Zweiter Ordner für Sicherungskopien, z. B. ein USB-Stick (`E:\cocktail-sicherung`). Jede Kopie aus `data/backups/` geht zusätzlich dorthin. Standard: aus. |
| `STORAGE` | Speicherart: `auto` (Standard, SQLite ab Node 22.13, sonst JSON), `sqlite` oder `json`. Liegen die Daten schon in `db.sqlite`, startet `json` nicht (sonst wäre die App leer). |
| `MAX_JSON_KB` | Höchstgröße normaler Anfragen in KB (Standard 1024). |
| `MAX_IMPORT_MB` | Höchstgröße für Veranstaltungs- und Mitgliederimporte in MB (Standard 20). |
| `MAX_UPLOAD_MB` | Höchstgröße für Bilder und Videos in MB (Standard 300). |
| `MAX_SSE_PER_IP` | Gleichzeitige Live-Verbindungen je IP-Adresse (Standard 50). Hinter einem Tunnel ohne `TRUST_PROXY` teilen sich alle Geräte eine Adresse, dann höher setzen oder `TRUST_PROXY` richtig einstellen. |
| `MAX_SSE_TOTAL` | Gleichzeitige Live-Verbindungen insgesamt (Standard 1000). |
| `RATE_LIMIT_FACTOR` | Faktor auf alle Ratenbegrenzungen (Bestellungen, Login, Codes), z. B. `0.5` strenger, `2` großzügiger. Standard 1. |
| `SUMUP_API_KEY`, `SUMUP_MERCHANT_CODE`, `SUMUP_ACCOUNTS`, `SUMUP_ACCOUNTS_FILE` | Kartenzahlung mit SumUp-Terminals und Bezahlen am Handy, siehe docs/SUMUP.md. |
| `FAILOVER`, `FAILOVER_NAME`, `FAILOVER_PARTNER`, `FAILOVER_SCHIEDSRICHTER`, `FAILOVER_SCHLUESSEL`, `FAILOVER_ADRESSE_AN`, `FAILOVER_ADRESSE_AUS`, `FAILOVER_FRIST_MS` | Automatische Übernahme auf einen Ersatzserver, siehe [FAILOVER.md](FAILOVER.md). Standard: aus. |
| `MACHINE_TOKEN`, `MACHINE_SIM_MS`, `COCKTAILBERRY_PASSWORD`, `COCKTAILBERRY_AUTH_HEADER` | Cocktailmaschine, siehe docs/MASCHINE.md. |

Die **Stand-iPads bleiben immer der lokale Bestellweg**, auch wenn Internet oder Tunnel ausfallen.

## Während der Messe

* **Annahmepause**: Schalter „Annahme offen“ oben in der Bar. Gäste sehen den Pausentext, der Monitor zeigt ihn ebenfalls. Thekenbestellungen gehen weiter.
* **Ausverkauft**: Bar → „Verfügbarkeit“. Wirkt sofort auf allen Gäste-Geräten, ohne neues Veröffentlichen. Optional einen Bestand eintragen; bei 0 ist der Drink automatisch ausverkauft.
* **Thekenbestellung** (+ oben in der Bar): für Gäste ohne Gerät oder wenn ein Gäste-iPad ausfällt. Ergibt eine normale Nummer mit Sponsortext. Ist die Mitgliederbestellung aktiv, lässt sie sich hier als ★ Mitglied markieren (eigene M-Nummer, oben in der Liste).
* **Mitgliederbestellungen** (★, Nummern M-…) stehen in „Zubereitung“ immer oben. Bitte zuerst zubereiten. Missbrauchsverdacht (Code weitergegeben): Administration → ★ Mitglieder → „Sperren“ oder „Neuer Code“.
* **Mitgliederlinks verschicken**: Für Links, die per E-Mail rausgehen, die öffentliche HTTPS-Adresse (Variante B) verwenden. Ein Link mit der WLAN-Adresse funktioniert nur am Stand.
* **Storno** und **Rückgängig**: Jede Karte hat „Stornieren“ (mit Rückfrage). „Doch nicht ausgegeben“ und „Storno zurücknehmen“ stehen im Verlauf.
* **Bezahlung** (nur wenn in der Administration eingeschaltet): kostenpflichtige Bestellungen zeigen Betrag und Zahlstatus, nach der Kartenzahlung „Karte bezahlt“ (bzw. „Karte anderes Gerät“) tippen, sonst „Erlassen“. **Kein Bargeld annehmen**, auch nicht nebenbei über die App. Storno einer bezahlten Bestellung und „Geld erstattet? Festhalten …“ brauchen einen Grund; Geld zuerst im SumUp-Konto bzw. am Kartengerät zurückbuchen. Mit „Vor der Zubereitung“ lässt sich eine unbezahlte Bestellung nicht weiterschalten, sonst ist „Ausgegeben“ bis zur Zahlung ausgegraut. „Karte anderes Gerät“ fragt vor dem Buchen nach. Ab zwei Stationen filtert „Station“ oben die Karten.
* **Pfand zurück** (ab 1.16.0): nur gegen Beleg oder Bestellnummer und **nur auf die Karte der Bestellung, nie bar**. Beleg-QR oder Nummer ins Feld „🔎 Scannen oder Nr.“ oben in der Bar scannen oder tippen, Stückzahl wählen. Mit dem SumUp-Terminal bezahlt: „Auf die Karte erstatten (SumUp)“. Lehnt SumUp ab oder wurde anders bezahlt: erst in der SumUp-App bzw. im SumUp-Konto erstatten, dann „Am Kartengerät erstattet“. Becher ohne Beleg: kein Geld zurück, gern als Spende behalten.
* **Pfand schneller** (ab 1.17.0): Gäste zeigen den **Pfand-QR** von ihrer Bestellseite am Handy (Knopf „♻️ Pfand zurückholen“ oben). Ohne Handy: in der Bar oben **♻️ Pfand** tippen und nach Rufname oder Nummer suchen. Wer einen Becher abgibt und neu bestellt: an der neuen Bestellung **♻️ Becher getauscht**, dann kostet sie kein neues Pfand. Nach der Rückgabe sieht der Gast am Handy die Bestätigung mit Link zum Beleg.
* **Selbstbedienung und Spende** (ab 1.17.0): Gäste können die Rückgabe am Handy anmelden; die Bar sieht „♻️ Pfand · 1 angemeldet“ und bestätigt. Mit dem Schalter „Pfand spenden“ können Gäste ihr Pfand dem Stand überlassen. Der ganze Ablauf: [PFAND.md](PFAND.md).
* **Rückgabe vermerken, später erstatten** (ab 1.17.0): Antwortet SumUp bei einer Pfandrückgabe nicht oder ist viel los, wird die Rückgabe nur vermerkt und die Bar arbeitet weiter. Oben steht dann „♻️ Pfand · 1 später prüfen“. Diese Liste in einer ruhigen Minute und spätestens vor dem Schließen der Veranstaltung abarbeiten (erstatten oder nach Blick ins SumUp-Konto festhalten). Ab 1.18.1 zeigt die Administration unter „Übersicht & Öffnen“ diese Bestellungen im Kasten „♻️ Pfand“ und warnt beim Beenden.
* **Vor dem ersten Einsatz mit Pfand prüfen:** SumUp erstattet nur aus noch nicht ausgezahltem Guthaben. Für mehrtägige Veranstaltungen die Auszahlung im SumUp-Konto so einstellen, dass genug Guthaben für Rückgaben am Folgetag bleibt, und einmal zwei Teil-Erstattungen auf dieselbe Zahlung im Testkonto ausprobieren. Aushang am Stand: „Pfand nur auf die Karte zurück, Gutschrift nach einigen Tagen“.
* **Beleg**: Gäste am Handy sehen nach der Zahlung „Beleg ansehen“. Für Gäste vom iPad oder der Theke: Bestellung öffnen, „Beleg-QR zeigen“, Gast scannt.
* **Barcode-Scanner** (USB oder Bluetooth, arbeitet als Tastatur): ins Feld „🔎 Scannen oder Nr.“ scannen. Ein Artikel-Barcode öffnet die Thekenbestellung, weitere Scans in deren Feld „Barcode scannen“ legen Artikel dazu. Für Beleg-QR-Codes braucht es einen 2D-Scanner.
* **Terminal hakt** (ab 1.26.0): in der Bar oben **🛠 Terminal** tippen. Die Hilfe zeigt, welches Terminal offline ist und ob der Laptop SumUp erreicht, und führt durch WLAN, Neustart und Neu-Koppeln. WLAN-Passwörter, SumUp-Anmeldung und PINs vorher unter Administration → „🔑 Zugangsdaten“ hinterlegen, das WLAN mit dem Ort der Veranstaltung (ab 1.27.0, Ort unter Grunddaten wählen).
* **Zwei Geräte gleichzeitig**: Wenn ein anderes Gerät die Bestellung inzwischen geändert hat, erscheint ein Hinweis und die Ansicht lädt neu. Nichts wird doppelt verbucht.

## Netzprobleme: was passiert und was tun

| Situation | Was die App macht | Was das Team tut |
|---|---|---|
| WLAN fällt genau beim Absenden aus | Das iPad zeigt „Verbindung unterbrochen. Wir prüfen, ob deine Bestellung angekommen ist.“ und wiederholt mit **demselben Bestellschlüssel**. Der Server liefert eine bereits angenommene Bestellung unverändert zurück, es entsteht keine Doppelbestellung. Der automatische Rücksprung ist in diesem Zustand gesperrt. | Abwarten. Bricht der Gast ab, steht die Bestellung, falls angekommen, trotzdem an der Bar. |
| Bar-iPad verliert kurz die Verbindung | Roter Hinweis „Keine Verbindung“, die Ansicht hält den letzten Stand und lädt nach Wiederverbindung automatisch neu. | Weiterarbeiten, sobald „Verbunden“ erscheint. |
| Monitor verliert die Verbindung | Kleiner Hinweis „Verbindung unterbrochen · letzter Stand“, automatischer Neuaufbau. | Nichts. |
| Server stürzt ab oder hängt | Jede Bestellung ist vor der Bestätigung dauerhaft gespeichert (`data/db.sqlite`). Der **Wächter** startet den Server nach einem Absturz oder nach 15 Sekunden ohne Antwort neu, es geht mit denselben Daten und Nummern weiter. | Nichts. Nur wenn der Wächter aufgibt (mehr als 5 Ausfälle in 2 Minuten, steht groß im Fenster): Rechner neu starten, solange Papierbetrieb. |
| Laptop wird neu gestartet oder war aus | Wie oben, nichts geht verloren. | Mit Autostart: an Windows anmelden. Sonst `start.bat` erneut starten. Geräte verbinden sich selbst wieder. |
| Laptop fällt endgültig aus (Platte, Wasser, Sturz) | Mit `BACKUP_DIR2` liegt die letzte Sicherungskopie (höchstens 5 Minuten alt) auf dem USB-Stick. | Siehe „Ausfallsicherung“ unten: Stick ins Ersatzgerät, Kopie einsetzen, starten, Adresse umstellen. |
| Router/WLAN fällt komplett aus | Keine Bestellung über Geräte möglich. | **Papierbetrieb**: Bestellungen auf Zetteln mit Nummern **P-01, P-02 …** notieren und dabei den Sponsor nennen. Nach der Störung optional als Thekenbestellung nachtragen, damit die Auswertung stimmt. |
| Internet weg mit „Bezahlen am Handy“ | Kein QR-Code zum Bezahlen, offene Bezahlseiten werden erst nach der Rückkehr abgefragt. | Gäste an der Theke bezahlen lassen. Zeigt ein Gast eine SumUp-Erfolgsseite, die Bar aber „offen“: ausgeben und die Bestellung später prüfen (sie springt auf „bezahlt“, sobald das Netz zurück ist). |
| Internet weg (Variante B) | Handybestellung über Mobilfunk geht nicht, alles andere läuft lokal weiter. | Gäste an die iPads verweisen; in der Bar ggf. Handybestellung ausschalten. |

## Sicherung und Umzug

* Die Daten liegen in `data/db.sqlite` (SQLite, ab Node.js 22.13; ältere Versionen nutzen `data/db.json`). Beim ersten Start mit SQLite wird eine vorhandene `db.json` automatisch übernommen, vorher kopiert nach `backups/db-vor-sqlite-…json` und danach umbenannt in `db.json.uebernommen-…`.
* Alle 5 Minuten (bei Änderungen) entsteht eine vollständige Kopie in `data/backups/` (`db-….sqlite`, die letzten 60 bleiben). Diese Kopien sind auch im laufenden Betrieb konsistent. Der Server überträgt den Schreibpuffer `db.sqlite-wal` spätestens nach einer Minute und beim Beenden (auch beim Schließen des Fensters) in `db.sqlite`. Eine Kopie von `db.sqlite` allein ist damit vollständig bis auf höchstens die letzte Minute; ganz sicher ist sie bei ausgeschaltetem Server.
* Die **Planung** (seit 1.18.0) ist ein eigenes Programm mit eigener Datei `data/planung/planung.sqlite` und eigenen Sicherungen in `data/planung/backups/` (beim Start und alle 30 Minuten bei Änderungen, die letzten 30). Start mit `planung.bat` bzw. `./planung.sh`, Seite `http://127.0.0.1:8090/`. Sie startet nicht, solange der Veranstaltungsserver läuft, und umgekehrt (gemeinsame Sperre, Port 47613, änderbar mit `SPERRE_PORT`). Für den Stand: Veranstaltungspaket vor der Eröffnung importieren, danach die Planung nicht mehr nötig.
* Zum Hineinschauen: [DB Browser for SQLite](https://sqlitebrowser.org/) oder `sqlite3 data/backups/db-….sqlite`. Die Lesehilfen `v_rezepte` und `v_bestellpositionen` zeigen Rezepte und Bestellungen als Tabelle (ohne Rufnamen). Bitte nur Kopien öffnen und nichts direkt in der Datenbank ändern, während der Server läuft.
* **Auswertung & Export**: Bestellungen als CSV (Excel-tauglich, Semikolon) und die Veranstaltung als JSON.
* Umzug auf einen anderen Rechner: entweder den ganzen Ordner `data/` kopieren (mit Bestellungen) oder die JSON-Exportdatei unter „Veranstaltungen → Exportdatei importieren“ einlesen (ohne Bestellungen, als neuer Entwurf).

## Ausfallsicherung

* **Wächter:** `start.bat`, `start.sh` und der Raspberry-Pi-Dienst starten `server/waechter.js`. Er fragt alle 5 Sekunden `/api/health` (liest dabei einmal aus der Datenbank) und startet den Server nach einem Absturz oder nach 3 Fehlversuchen (15 Sekunden) neu. Startfehler werden nicht wiederholt. Nach mehr als 5 Neustarts in 2 Minuten gibt er auf. Wer den Server ohne `start.bat` startet (eigene `.cmd`-Datei), ersetzt dort `node server\index.js` durch `node server\waechter.js`; alle Schalter bleiben gleich.
* **Protokoll:** `data/logs/server-<Datum>.log` enthält alles, was im Fenster steht, mit Uhrzeit.
* **Rückmeldungen** aus dem Rückmelde-Knopf stehen zusätzlich in `data/rueckmeldungen.md` (wird bei jeder neuen oder geänderten Rückmeldung neu geschrieben; ohne Rückmeldungen gibt es die Datei nicht).
* **Windows-Fenster:** Ein Klick ins Konsolenfenster schaltet sonst „Markieren“ ein, und der Server bleibt stehen, sobald er etwas ausgeben will. `start.bat` schaltet das mit `deploy/windows/markieren-aus.ps1` nur für sein Fenster ab (keine Windows-Einstellung).
* **Autostart unter Windows:** `deploy\windows\autostart-einrichten.bat` einmal ausführen (ohne Adminrechte). Es legt die Aufgabe „Thekenwerk Server“ in der Aufgabenplanung an, die bei jeder Anmeldung dieses Benutzers `deploy\windows\server-starten.cmd` startet.
  * Vor der Anmeldung läuft der Server nicht. Wird das Fenster geschlossen, startet er erst bei der nächsten Anmeldung wieder oder mit `server-starten.cmd`.
  * Eigene Einstellungen (`SUMUP_API_KEY`, `BACKUP_DIR2` …) als `set NAME=Wert` in `data\umgebung.cmd`; Änderungen in `start.bat` gelten für den Autostart nicht.
  * Die Planung startet nicht, solange der Server läuft: vorher das Serverfenster schließen.
  * Wurde der Programmordner verschoben, das Einrichten dort wiederholen. Abschalten: `autostart-einrichten.bat -Entfernen`.
* **Zweite Sicherungskopie:** In `start.bat` vor dem Start z. B. `set BACKUP_DIR2=E:\cocktail-sicherung` eintragen (auf dem Pi in `/etc/cocktailbestellung.env`, der Dienst darf dafür nur in `ReadWritePaths` schreiben, also diesen Pfad dort ergänzen). Die Kopie entsteht alle 5 Minuten, sobald sich etwas geändert hat.
* **Laptop fällt aus, Ersatzgerät übernimmt von Hand:** Auf dem Ersatzgerät dieselbe Programmversion. Die neueste `db-….sqlite` vom Stick als `data/db.sqlite` einsetzen, Ordner `media/` vom alten Rechner falls möglich, `start.bat` starten. Damit die Geräte den Server finden: dem Ersatzgerät im Router die Adresse des alten geben (alten Rechner vorher vom Netz) oder auf jedem Gerät die neue Adresse öffnen (Bar meldet sich dann neu an). Danach unter ♻️ Pfand und in den Zahlungen der letzten Minuten mit dem SumUp-Konto abgleichen; die Pfand-Erstattung prüft selbst bei SumUp, ob schon erstattet wurde.
* **Automatische Übernahme** auf ein zweites Gerät (Schalter `FAILOVER`, Standard aus): Aufbau, Einrichtung und Verhalten im Ernstfall in [FAILOVER.md](FAILOVER.md).

## Medien

Logos, Drinkbilder und Einstiegsvideos am besten in der Administration **hochladen**. Sie liegen dann in `data/media/` und kommen ohne Internet vom Laptop. Externe Adressen funktionieren nur mit Internet; die Prüfung vor dem Öffnen weist darauf hin. Videos als MP4 (H.264) einbinden, stumm verständlich (Begleittext oder WebVTT-Untertitel). Blockiert ein Browser die automatische Wiedergabe, erscheint das Standbild mit Startknopf; die Schaltfläche „Zur Getränkekarte“ bleibt immer sichtbar.

## Nach einer Veranstaltung mit Verkauf

1. Veranstaltung beenden.
2. In der Administration unter „Auswertung & Export“ **Umsätze je Position** und **Umsatzsummen je Verkäufer** herunterladen, falls die Steuerberatung DATEV nutzt zusätzlich je Verkäufer die **DATEV-Datei** (Berater- und Mandantennummer einmal eintragen).
3. Beide Dateien an die Buchhaltung beider Verkäufer geben (je Verkäufer die eigenen Zeilen). Dort 10 Jahre aufbewahren, zusammen mit den Tagesberichten aus dem SumUp-Konto.
4. Die Veranstaltung bleibt in der App erhalten und lässt sich nicht löschen. Die Datenschutz-Löschung entfernt nur Rufnamen und Kennungen, die Verkaufsdaten bleiben.
