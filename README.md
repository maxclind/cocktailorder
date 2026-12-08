# Cocktailbestellung

Lokal betriebene Browser-Anwendung für die kostenlose Ausgabe von Cocktails und Longdrinks auf Veranstaltungen. Gäste bestellen in der Schlange auf einem iPad oder per QR-Code am eigenen Handy. Das Barteam mixt und gibt aus, ein Monitor zeigt die Abholnummern. Auf Karte, Bestätigung und Barkarte steht immer, **wer den Drink ausgibt**.

Erster Einsatz: Messestand von **verdigado eG** und **netzbegrünung e.V.** Die Anwendung lässt sich für weitere Organisationen und Veranstaltungen duplizieren.

## Schnellstart

Voraussetzung: [Node.js](https://nodejs.org) 20 oder neuer (LTS). Weitere Pakete braucht es nicht, auch kein Internet.

```bash
# Windows: Doppelklick auf start.bat
# macOS/Linux:
./start.sh
# oder direkt:
node server/index.js --seed
```

`--seed` legt beim allerersten Start die Beispielveranstaltung mit drei Drinks an (Gartenfizz von verdigado eG, Netzwerk-Mule von netzbegrünung e.V., Grüne Brause von beiden). Ist schon eine Veranstaltung vorhanden, passiert nichts.

Beim allerersten Start erzeugt der Server zwei Passwörter und zeigt sie **einmalig** im Serverfenster an: das **Admin-Passwort** (Administration und Bar) und das **Bar-Passwort** (nur Bar & Ausgabe). Bitte notieren und danach in der Administration unter „Passwörter & Netzwerk“ durch eigene ersetzen (mindestens 10 Zeichen). Danach zeigt das Fenster die Adressen im Netz, zum Beispiel:

```
  Übersicht      http://192.168.1.10:8080/
  Gäste-iPad     http://192.168.1.10:8080/kiosk
  Gästehandy     http://192.168.1.10:8080/m
  Bar & Ausgabe  http://192.168.1.10:8080/bar
  Abholmonitor   http://192.168.1.10:8080/monitor
  Administration http://192.168.1.10:8080/admin
```

Optionen: `--port 8080`, `--host 0.0.0.0`, `--data ./data`, `--admin-password …` und `--bar-password …` (setzen das jeweilige Passwort neu, z. B. wenn es vergessen wurde: `start.bat --admin-password NEUES-PASSWORT`). Dieselben Werte gehen auch als Umgebungsvariablen `PORT`, `HOST`, `DATA_DIR`, `ADMIN_PASSWORD`, `BAR_PASSWORD`. `PUBLIC_HOSTS=drinks.example.org` markiert zusätzliche öffentliche Hostnamen, auf denen nur die Gästeseiten erreichbar sind.

## Ansichten

| Adresse | Gerät | Zweck |
|---|---|---|
| `/kiosk` | Gäste-iPad | Einstieg, Getränkekarte, Detail mit Zutaten und Sponsor, Rufname, Bestellung, Bestätigung mit Nummer und QR-Angeboten, automatischer Rücksprung |
| `/m` | Gästehandy | Dieselbe Bestellung mobil. Der Status der eigenen Bestellung aktualisiert sich live, Angebote erscheinen als Links |
| `/bar` | Bar- und Ausgabe-iPads (Bar- oder Admin-Passwort) | Tabs „Zubereitung“, „Ausgabe“, „Alle offenen“, „Verfügbarkeit“ (Ausverkauft, Bestand, Annahmepause, Handybestellung), „Verlauf“. Dazu Thekenbestellung |
| `/monitor` | Bildschirm für Gäste | Vollbild mit Nummern „In Zubereitung“ und „Abholbereit“. Farben, Headergrafik, Überschriften und Fußzeile pro Veranstaltung unter „Abholmonitor gestalten“ (mit Live-Vorschau). Rufnamen nur, wenn ausdrücklich eingeschaltet |
| `/admin` | Standorganisation (Admin-Passwort) | Veranstaltungen anlegen, duplizieren, importieren. Organisationen, Sponsorregel, Drinks, Angebote, Einstieg mit iPad-Vorschau, Gästezugang, Texte, Prüfen und Öffnen, Auswertung und Export |
| `/poster` | Drucker | Stand-Poster mit WLAN-QR-Code und Bestell-QR-Codes |

## Zwischen den Ansichten wechseln

* Jedes Gerät öffnet einmal seine Adresse (am besten als Lesezeichen bzw. auf dem iPad „Zum Home-Bildschirm“). Die Übersicht `/` listet alle Ansichten.
* In Bar und Administration gibt es oben rechts **„Ansicht wechseln“**: Zubereitung, Ausgabe, Verfügbarkeit & Pause, Abholmonitor, Gäste-iPad, Administration und Abmelden. Der Wechsel passiert im selben Fenster.
* **Vollbild beim Wechseln** (im Menü, standardmäßig an): Nach dem Wechsel erscheint „Antippen für Vollbild“. Ein Tippen blendet Browserleisten aus. Browser erlauben Vollbild nur nach einem Antippen und beenden es bei jedem Seitenwechsel, deshalb dieser eine Tipp. Auf iPad und iPhone gibt es echtes Vollbild nur als Home-Bildschirm-App (Teilen → „Zum Home-Bildschirm“), dort ist die Seite immer randlos.
* **Monitor und Gäste-iPad** zeigen keine Wechselleiste. Für das Team gibt es ein verstecktes Menü: **oben links 2 Sekunden gedrückt halten** (am Rechner auch Taste **M**). Ohne Anmeldung führt es nur zur Anmeldung. Es schließt sich nach 20 Sekunden von selbst.
* Bar und Ausgabe sind dieselbe Seite mit Tabs. Direkt aufrufbar sind sie auch über `/bar?view=prep`, `/bar?view=pickup` und `/bar?view=avail`.

## Ablauf in Kurzform

1. **Administration → Veranstaltungen**: Veranstaltung anlegen oder eine bestehende duplizieren.
2. **1. Organisationen** pflegen: Name ist Pflicht, Logo, Kurzname, Website und Kurzvorstellung sind optional.
3. **2. Sponsorregel** wählen: eine Organisation, gemeinsam oder pro Drink. Ein Moduswechsel zeigt vor dem Speichern eine Vorschau je Drink.
4. **Drinks**, **Anschlussangebote**, **Einstieg** und **Texte** pflegen.
5. **Übersicht & Öffnen**: Die Prüfung zeigt, was fehlt. Mit der Gäste-Vorschau Testbestellungen (T-001 …) aufgeben und an der Bar durchspielen.
6. **Veranstaltung öffnen**: Testbestellungen werden gelöscht, die echten Nummern starten bei A-001.
7. Nach der Messe **beenden**, unter „Auswertung & Export“ CSV und Kennzahlen sichern und für die nächste Veranstaltung **duplizieren**.

Betrieb, Netzwerk, Notfallablauf und öffentlicher Zugang: [docs/BETRIEB.md](docs/BETRIEB.md).
Annahmen und Entscheidungen: [docs/ANNAHMEN.md](docs/ANNAHMEN.md).

## Tests

```bash
npm test                      # Fachlogik und kompletter API-Ablauf (node:test, ohne Abhängigkeiten)
node test/e2e.browser.js      # Browser-Durchlauf mit Playwright (vorher: npm i -D playwright && npx playwright install chromium)
```

Der Browser-Durchlauf deckt Einrichten, Sponsor-Vorschau, Öffnen, iPad-Bestellung, Bar, Monitor, Ausgabe, Handybestellung mit Live-Status, Ausverkauft, Netzabbruch beim Absenden ohne Doppelbestellung, Annahmepause, Auswertung und Duplizieren ab.

## Aufbau

```
server/
  index.js     Start, Kommandozeile
  app.js       HTTP-Server, API, Live-Updates (Server-Sent Events), Auslieferung
  domain.js    Fachlogik ohne I/O: resolveSponsors (zentrale Sponsorauflösung), Prüfung, Texte, Nummern, Duplizieren, Kennzahlen
  store.js     Dauerhafte Speicherung in data/db.json (atomar, mit Sicherungskopien)
  seed.js      Beispielveranstaltung
  vendor/      qrcode-generator (MIT, Kazuhiko Arase) für QR-Codes ohne Internet
public/        Seiten, CSS und JavaScript ohne Build-Schritt
data/          Laufzeitdaten (nicht im Repository): db.json, backups/, media/
```
