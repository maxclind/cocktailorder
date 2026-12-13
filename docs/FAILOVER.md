# Ausfallsicherung mit Ersatzserver (Failover)

Fällt der Server am Stand aus (Absturz, Hardware, Kabel), übernimmt ein zweiter Server von selbst, ohne dass jemand am Rechner etwas tun muss. Bestellungen, Zahlungen und Pfandstände gehen dabei nicht verloren, und nichts wird doppelt gebucht oder erstattet. Die Geräte am Stand sehen etwa 10 Sekunden „Keine Verbindung“ und arbeiten dann weiter.

**Standard: aus.** Ohne `FAILOVER=an` läuft die App wie immer auf einem einzigen Gerät, auch unter Windows. Der Wächter (Neustart bei Absturz oder Hänger, siehe [BETRIEB.md](BETRIEB.md#ausfallsicherung)) gilt in beiden Fällen.

## Aufbau

Drei Geräte, alle per **Netzwerkkabel** am Stand-Router:

| Gerät | Rolle | Beispieladresse |
|---|---|---|
| Server A (Raspberry Pi 5 mit USB-SSD) | bucht im Normalbetrieb | 192.168.178.21 |
| Server B (Raspberry Pi 5 mit USB-SSD) | Ersatz in Bereitschaft | 192.168.178.22 |
| Schiedsrichter (der Laptop oder ein kleiner Pi) | entscheidet, wer buchen darf | 192.168.178.10, Port 8070 |
| **Gemeinsame Adresse** | gehört immer dem Server, der gerade bucht | **192.168.178.250** |

iPads, Bar, Monitor und Handys nutzen nur die gemeinsame Adresse, z. B. `http://192.168.178.250:8080/kiosk`. Beim Wechsel zieht sie zum anderen Server um, die Geräte merken davon nur die kurze Pause. Bar-Anmeldungen bleiben gültig.

Warum drei Geräte: Mit zwei Servern allein lässt sich „der andere ist aus“ nicht von „die Verbindung zum anderen ist gestört“ unterscheiden. Dann würden im zweiten Fall beide buchen. Der Schiedsrichter ist die dritte Stimme. Er hat keine Fachdaten.

## Einrichten

1. **Router:** Den drei Geräten feste Adressen geben (DHCP-Reservierung). Die gemeinsame Adresse muss **außerhalb des DHCP-Bereichs** liegen (Fritz!Box: Heimnetz → Netzwerk → Netzwerkeinstellungen → IPv4-Einstellungen, z. B. DHCP nur bis .199, gemeinsame Adresse .250).
2. **Beide Pis:** wie in [RASPBERRYPI.md](RASPBERRYPI.md) einrichten (gleiche Programmversion), dann die Rechte für die gemeinsame Adresse einspielen:
   ```sh
   sudo apt install -y iputils-arping
   sudo install -D -m 0644 deploy/raspberrypi/failover.conf /etc/systemd/system/cocktailbestellung.service.d/failover.conf
   ```
3. **Einstellungen** in `/etc/cocktailbestellung.env`, auf A so (auf B `FAILOVER_NAME=b` und als Partner die Adresse von A):
   ```sh
   FAILOVER=an
   FAILOVER_NAME=a
   FAILOVER_PARTNER=http://192.168.178.22:8080
   FAILOVER_SCHIEDSRICHTER=http://192.168.178.10:8070
   FAILOVER_SCHLUESSEL=ein-langer-gemeinsamer-schluessel
   FAILOVER_ADRESSE_AN=/opt/cocktailbestellung/deploy/raspberrypi/adresse.sh an 192.168.178.250/24 eth0
   FAILOVER_ADRESSE_AUS=/opt/cocktailbestellung/deploy/raspberrypi/adresse.sh aus 192.168.178.250/24 eth0
   ```
   Der Schlüssel ist auf allen drei Geräten gleich, mindestens 16 Zeichen. Danach `sudo systemctl daemon-reload && sudo systemctl restart cocktailbestellung`.
4. **Schiedsrichter auf dem Laptop:** in `schiedsrichter.bat` den Schlüssel eintragen und starten. Windows fragt einmal nach der Firewall: für private Netzwerke erlauben. Auf einem kleinen Pi geht es auch als Dienst (`deploy/raspberrypi/schiedsrichter.service`).
5. **Prüfen:** Administration → Passwörter & Netzwerk → „Ausfallsicherung“ zeigt „Ersatzserver: aktuell, übernimmt bei Ausfall“ und „Schiedsrichter: erreichbar“.

Beim allerersten Start wartet der Schiedsrichter bis zu 12 Sekunden auf beide Server und gibt das Buchungsrecht dem mit dem neueren Datenstand (bei Gleichstand A). Der andere holt sich eine vollständige Kopie und bleibt in Bereitschaft. Die Daten des Ersatzes werden dabei ersetzt; die vorige Datei liegt in `backups/db-vor-abgleich-….sqlite`.

### Nur mit Windows-Laptops

Unter Windows lässt sich die gemeinsame Adresse nicht zuverlässig umziehen (Administratorrechte, feste Adresse nötig, Verhalten bei Adresskonflikt nicht steuerbar). Stattdessen kann der Schiedsrichter alle Anfragen der Geräte **weiterleiten**:

* Im `schiedsrichter.bat` die Zeilen `WEITERLEITUNG_PORT=8080` und `FAILOVER_KNOTEN=a=http://…:8080,b=http://…:8080` aktivieren.
* Auf beiden Servern `FAILOVER_ADRESSE_AN/_AUS` weglassen und `TRUST_PROXY=<Adresse des Schiedsrichters>` setzen, damit die Grenzen je Gerät weiter stimmen.
* Die Geräte nutzen dann die Adresse des Schiedsrichters, z. B. `http://192.168.178.10:8080/kiosk`.

Nachteil: Alles läuft durch den Schiedsrichter. Fällt er aus, steht der Stand, bis er wieder läuft. Darum ist der Mischbetrieb (zwei Pis, Laptop als Schiedsrichter) die Empfehlung.

## Was im Ernstfall passiert

| Zeit | Was passiert |
|---|---|
| 0 s | Server A fällt aus. |
| bis 4 s | Lebt A noch, ist aber abgeschnitten, hört er spätestens jetzt auf zu buchen und gibt die gemeinsame Adresse ab. |
| etwa 8 bis 10 s | B bekommt vom Schiedsrichter das Buchungsrecht, übernimmt die gemeinsame Adresse und startet den normalen Server. |
| danach | Geräte verbinden sich selbst. Gäste-iPads, die gerade abgeschickt hatten, wiederholen mit demselben Bestellschlüssel, es entsteht keine Doppelbestellung. Die Bar zeigt eine Stunde lang „Auf Ersatzserver B gewechselt um …“. |
| später | Kommt A zurück (Strom, Neustart), wird er automatisch der neue Ersatz und holt sich den aktuellen Stand. |

**Am Stand ist nichts zu tun.** Nur nach dem ausgefallenen Gerät schauen und es wieder einschalten.

| Fällt aus | Folge |
|---|---|
| der aktive Server | Ersatz übernimmt (siehe oben). |
| der Ersatz | Der aktive Server meldet das dem Schiedsrichter und bucht allein weiter. Bar: „Ersatzserver nicht bereit“. Kommt der Ersatz zurück, holt er auf. |
| der Schiedsrichter | Der aktive Server bucht weiter, solange der Ersatz jede Buchung bestätigt. Eine Übernahme ist in dieser Zeit nicht möglich. |
| zwei der drei | Der verbleibende Server hört auf zu buchen, weil er nicht sicher sein kann, dass nicht doch der andere bucht. Papierbetrieb (P-Nummern), bis ein zweites Gerät wieder läuft. |

## Die Regeln dahinter

* **Buchungsrecht mit Frist:** Der Schiedsrichter vergibt es für 6 Sekunden (`FAILOVER_FRIST_MS`), der aktive Server verlängert jede Sekunde. Der Ersatz bekommt es erst, wenn die Frist plus 2 Sekunden abgelaufen ist und er zuletzt als „aktuell“ gemeldet war. Jede Übergabe erhöht die Amtszeit.
* **Jede Buchung zuerst auf beiden Servern:** Alle Schreibzugriffe laufen in der Speicherschicht durch eine Stelle. Dort wird jede Änderung (SQLite-Änderungssatz) an den Ersatz geschickt. Erst wenn er sie gespeichert hat, bekommt das Gerät die Bestätigung. Antwortet der Ersatz nicht innerhalb einer Sekunde, meldet der aktive Server dem Schiedsrichter „Ersatz nicht aktuell“ und bucht allein weiter. Gelingt diese Meldung nicht, bestätigt er nichts mehr und hört auf.
* **Aufhören heißt:** gemeinsame Adresse abgeben und den Prozess beenden (Code 75). Der Wächter startet ihn neu, er kommt als Ersatz zurück und holt sich den Stand des neuen aktiven Servers. Was er zuletzt allein gespeichert, aber nie bestätigt hatte, wird dabei verworfen; die Geräte haben es ohnehin wiederholt.
* **Bucht ein Server ohne Schiedsrichter**, dann nur, solange der Ersatz ihn hört. Ein Ersatz, der den aktiven Server hört, fragt nie nach dem Buchungsrecht.
* **SumUp:** Vor jedem Terminal-Start und jeder Pfanderstattung wird der Vorgang gespeichert (und damit gespiegelt). Bricht der Server mitten im Aufruf weg, sieht der nächste Server bei SumUp nach: passende Zahlung gefunden → gebucht; Erstattung bei SumUp angekommen → gebucht, sonst bleibt der Becher vermerkt. Vor jeder Erstattung prüft der Server zusätzlich, wie viel SumUp schon erstattet hat. Nur wenn SumUp keine eindeutige Antwort gibt, erscheint der Vorgang an der Bar unter „♻️ Pfand · später prüfen“ bzw. als Hinweis an der Bestellung.
* **Die Fachlogik weiß davon nichts.** Bestellungen, Bar und Pfand sind unverändert. Die Planung ist nicht betroffen.

## Grenzen

* Ein Server, der neu startet, braucht den Schiedsrichter, um wieder buchen zu dürfen.
* Kartenzahlung und Erstattung brauchen Internet, unabhängig von der Ausfallsicherung.
* Getestet mit echten Prozessen und nachgestellten Netzunterbrechungen (`test/failover.test.js`). Auf echten Pis und dem echten Router steht der Test noch aus: in der nächsten Generalprobe einmal dem aktiven Server den Stecker ziehen und einmal sein Netzwerkkabel.
* Bilder und Videos kommen alle 30 Sekunden auf den Ersatz. Ein eben hochgeladenes Logo kann nach einem Wechsel kurz fehlen.

## Für Entwickler

`server/failover/knoten.js` (Rollen bereit/aktiv), `server/failover/schiedsrichter.js` (Buchungsrecht, Weiterleitung), Spiegelung in `server/sqlite-repository.js` (`#tx`) und `server/repository.js` (wartet nach jedem Aufruf auf die Bestätigung). Abgleich mit SumUp: `terminalKlaeren`, `erstattungKlaeren` in `server/app.js`. Tests: `test/failover.test.js`, `test/schiedsrichter.test.js`, `test/sumup-abgleich.test.js`.
