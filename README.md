# Thekenwerk

Planen, bestellen, ausgeben: lokal betriebene Browser-Anwendung für Veranstaltungen mit kostenlosen, gesponserten Drinks oder mit Verkauf (Snacks, Speisen, Fanartikel, Kartenzahlung). Vorher wird mit Rezepten und Einkauf geplant (eigenes Programm, siehe Planung). Gäste bestellen in der Schlange auf einem iPad oder per QR-Code am eigenen Handy. Das Barteam mixt und gibt aus, ein Monitor zeigt die Abholnummern. Auf Karte, Bestätigung und Barkarte steht immer, **wer den Drink ausgibt**.

Erster Einsatz: Messestand von **verdigado eG** und **netzbegrünung e.V.** Die Anwendung lässt sich für weitere Organisationen und Veranstaltungen duplizieren.

Die Software hieß bis Version 1.20.0 „Cocktailbestellung“. Repository (`cocktailorder`), Ordnernamen, der Raspberry-Pi-Dienst `cocktailbestellung.service`, Datenpfade und gespeicherte Schlüssel heißen weiter wie bisher, damit bestehende Installationen ohne Umbau weiterlaufen.

## Schnellstart

Voraussetzung: [Node.js](https://nodejs.org) 20 oder neuer (LTS). Weitere Pakete braucht es nicht, auch kein Internet.

```bash
# Windows: Doppelklick auf start.bat
# macOS/Linux:
./start.sh
# oder direkt:
node server/index.js --seed
```

`start.bat` und `start.sh` starten den Server über einen **Wächter** (`server/waechter.js`), der ihn nach einem Absturz oder Hänger selbst neu startet; Protokoll in `data/logs/`. Eine zweite Sicherungskopie, z. B. auf einem USB-Stick, gibt es mit `BACKUP_DIR2`, siehe [docs/BETRIEB.md](docs/BETRIEB.md#ausfallsicherung). Mit zwei Servern und einem Schiedsrichter übernimmt bei einem Ausfall der zweite Server von selbst (`FAILOVER=an`, Standard aus): [docs/FAILOVER.md](docs/FAILOVER.md).

Autostart unter Windows bei der Anmeldung: `deploy\windows\autostart-einrichten.bat`, siehe [docs/BETRIEB.md](docs/BETRIEB.md#ausfallsicherung).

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
| `/m?gruppe=CODE` | Handy einer bevorzugten Gruppe | Bevorzugte Bestellung per Gruppenlink |
| `/hilfe` | alle | Hilfeseiten |
| `/kiosk` | Gäste-iPad | Einstieg, Getränkekarte, Detail mit Zutaten und Sponsor, Rufname, Bestellung, Bestätigung mit Nummer und QR-Angeboten, automatischer Rücksprung ab der letzten Berührung mit Rückfrage „Noch da?“ |
| `/m` | Gästehandy | Dieselbe Bestellung mobil. Der Status der eigenen Bestellung aktualisiert sich live, Angebote erscheinen als Links |
| `/bar` | Bar- und Ausgabe-iPads (Bar- oder Admin-Passwort) | Tabs „Zubereitung“, „Ausgabe“, „Alle offenen“, „Verfügbarkeit“ (Ausverkauft, Bestand, Annahmepause, Handybestellung), „Verlauf“. Dazu Thekenbestellung |
| `/monitor` | Bildschirm für Gäste | Vollbild mit Nummern „In Zubereitung“ und „Abholbereit“. Farben, Headergrafik, Überschriften und Fußzeile pro Veranstaltung unter „Abholmonitor gestalten“ (mit Live-Vorschau). Rufnamen nur, wenn ausdrücklich eingeschaltet |
| `/admin` | Standorganisation (Admin-Passwort) | Veranstaltungen anlegen, duplizieren, importieren. Organisationen, Sponsorregel, Drinks, Angebote, freiwillige Spende, Einstieg mit iPad-Vorschau, Gästezugang mit Mitgliederbestellung, Texte, Prüfen und Öffnen, Auswertung und Export. Dazu „★ Mitglieder“ (für alle Veranstaltungen) |
| `/poster` | Drucker | Stand-Poster mit WLAN-QR-Code und Bestell-QR-Codes |
| `/beleg/<code>` | Gästehandy | Beleg einer bezahlten Bestellung (Verkäufer mit Anschrift, Artikel, Steuersätze, Pfand, SumUp-Transaktion), Adresse zufällig |

## Zwischen den Ansichten wechseln

* Jedes Gerät öffnet einmal seine Adresse (am besten als Lesezeichen bzw. auf dem iPad „Zum Home-Bildschirm“). Die Übersicht `/` listet alle Ansichten.
* In Bar und Administration gibt es oben rechts **„Ansicht wechseln“**: Zubereitung, Ausgabe, Verfügbarkeit & Pause, Abholmonitor, Gäste-iPad, Administration und Abmelden. Der Wechsel passiert im selben Fenster.
* **Vollbild beim Wechseln** (im Menü, standardmäßig an): Nach dem Wechsel erscheint „Antippen für Vollbild“. Ein Tippen blendet Browserleisten aus. Browser erlauben Vollbild nur nach einem Antippen und beenden es bei jedem Seitenwechsel, deshalb dieser eine Tipp. Auf iPad und iPhone gibt es echtes Vollbild nur als Home-Bildschirm-App (Teilen → „Zum Home-Bildschirm“), dort ist die Seite immer randlos.
* **Monitor und Gäste-iPad** zeigen keine Wechselleiste. Für das Team gibt es ein verstecktes Menü: **oben links 2 Sekunden gedrückt halten** (am Rechner auch Taste **M**). Ohne Anmeldung führt es nur zur Anmeldung. Es schließt sich nach 20 Sekunden von selbst.
* **Eigene Adressen pro Veranstaltung**: `/e/<kurzname>/kiosk`, `/e/<kurzname>/m`, `/e/<kurzname>/monitor` und `/e/<kurzname>/bar` zeigen immer diese Veranstaltung, auch wenn eine andere aktiv ist. Den Kurznamen und die Links gibt es unter „Gästezugang & QR-Codes“. Gäste erreichen nur die aktive und geöffnete Veranstaltungen, Entwürfe sieht nur das angemeldete Team. Die bisherigen Adressen ohne `/e/…` zeigen weiterhin die aktive Veranstaltung.
* Bar und Ausgabe sind dieselbe Seite mit Tabs. Direkt aufrufbar sind sie auch über `/bar?view=prep`, `/bar?view=pickup` und `/bar?view=avail`.
* **💬 Rückmelde-Knopf (ab 1.23.0, Grundentscheidung, Standard aus):** zum Ausprobieren der App am Handy oder iPad. Lasche rechts am Rand, Notiz diktieren oder tippen, die App hält die Stelle (Ansicht, Reiter, Abschnitt, zuletzt angetippter Knopf) selbst fest. Sammlung unter Administration → 💬 Rückmeldungen und als Datei `data/rueckmeldungen.md`.

## Bevorzugte Gruppen (Mitglieder, Ehrengäste, Zeitfenster)

* **Administration → ★ Bevorzugte Gruppen** (pro Veranstaltung): beliebig viele Gruppen mit denselben Einstellungen. Bevorzugte Gruppen bestellen am Handy, auch wenn die Handybestellung für andere aus ist, bekommen eigene Nummern (M-001, E-001 …), stehen an der Bar oben und sind mit „★ Markierung · Organisation/Gruppe“ markiert.
* **Zugang:** *persönliche Codes* aus den Mitgliederlisten (Link `…/m?mitglied=CODE`), eingeschränkt auf bestimmte Organisationen und optional nur mit Zusage, oder ein *Gruppenlink* `…/m?gruppe=CODE` für alle, z. B. eine BAG, die sich am Stand trifft.
* **Wann:** ganze Veranstaltung oder ein Zeitfenster, optional *exklusiv* (dann bestellen am iPad und Handy nur bevorzugte Gruppen; andere sehen einen Hinweis, der Monitor kündigt es an). Zusätzlich eigene exklusive Zeitfenster. Die Theke kann immer bestellen.
* **Mengen:** Drinks pro Bestellung (z. B. 2 für einen Gesprächsgast), Höchstzahl pro Person bzw. Handy, Bestellen während der Pause.
* **Rabatt (ab 1.22.0):** mit der Grundentscheidung „Rabatte für bevorzugte Gruppen“ je Gruppe ein Rabatt in % (z. B. 25 % für Vereinsmitglieder), optional nur für bestimmte Artikelarten und Verkäufer. Gilt im Zeitfenster der Gruppe, nie auf Pfand, wird beim Bestellen festgeschrieben und erscheint in Umsatz-Export, Summen, Beleg und SumUp-Beschreibung.
* **★ Mitgliederlisten** (für alle Veranstaltungen): Personen mit Organisation, Mitgliedsnummer und Code anlegen oder per CSV importieren (Abgleich Organisation + Mitgliedsnummer), Zusagen pro Veranstaltung, Export „Nur Zusagen mit Links“ für die Serienmail, Mailvorlagen mit Hinweis „nicht übertragbar“. Sperren oder „Neuer Code“ wirkt sofort.
* Alte Einstellungen (Mitgliederbestellung, Ehrengäste) werden beim Start automatisch in Gruppen umgewandelt.

## Ablauf an der Bar

Ohne Abholmonitor: Handys melden „abholbereit“ mit Signalton, solange die Bestellseite offen ist. Die Bestätigung am Gäste-iPad zeigt dazu den QR-Code „Bestellung am Handy verfolgen“ (abschaltbar unter „Gästezugang & QR-Codes“).

Unter „Grunddaten & Einstieg → Ablauf an der Bar“ (neue Veranstaltungen starten mit *Einfacher Ablauf*): *Ausführlich* (Übernehmen, Abholbereit, Ausgegeben), *Einfacher Ablauf* (Fertig ruft die Nummer auf, Ausgegeben) oder *Sehr einfach* (nur Ausgegeben, ohne Monitor-Aufruf).

## Snacks und Bezahlung

Snacks, Speisen und Fanartikel werden wie Drinks angelegt (Art „Snack“, „Speise“ oder „Fanartikel“, mit vorgeschlagenem Steuersatz). Ab 2 Artikeln pro Bestellung gibt es am iPad und Handy einen Warenkorb, „davon höchstens Drinks“ begrenzt die Getränke. Artikel können Preis, MwSt., Verkäufer, Station, Höchstmenge, Anfangsbestand und Allergene haben (Administration, „Drinks & Kategorien“). Die Bezahlung ist standardmäßig **aus**. Bezahlt wird **nur mit Karte**, die App nimmt kein Bargeld an (sonst bräuchte sie eine TSE). Mit „Karte an eigenem Gerät, an der Bar bestätigen“ zeigt die Bar Betrag und die Knöpfe „Karte bezahlt“/„Erlassen“. Mit „SumUp-Kartenterminal (Solo)“ startet die Bar die Kartenzahlung direkt aus der App, siehe [docs/SUMUP.md](docs/SUMUP.md). Hakt ein Terminal, führt die **🛠 Terminal-Hilfe** (Bar oben) Schritt für Schritt durch Koppeln, Neustart und Störungssuche, mit den unter Administration → „🔑 Zugangsdaten“ hinterlegten WLAN-Passwörtern, SumUp-Anmeldungen und PINs (ab 1.26.0). Zusätzlich lässt sich **Bezahlen am Handy** einschalten (ab 1.25.0): Gäste bezahlen auf der Bezahlseite von SumUp mit Apple Pay, Google Pay oder Karte, per QR-Code vom iPad oder direkt am eigenen Handy. Dafür braucht der Stand Internet, aber keine Domain. Für die Buchhaltung gibt es unter „Auswertung & Export“ die Umsätze je Position und die Summen je Verkäufer und Steuersatz; Veranstaltungen mit bezahlten Verkäufen lassen sich nicht löschen. Details in docs/ANNAHMEN.md.

## Planung: Rezepte und Kalkulation

Die **Planung** ist ein eigenes Programm mit eigener Datenbank (`data/planung/planung.sqlite`): Start mit `planung.bat` bzw. `./planung.sh`, dann `http://127.0.0.1:8090/` (nur auf diesem Rechner). Sie läuft **nie gleichzeitig** mit dem Veranstaltungsserver; beide belegen beim Start dieselbe Sperre. Sie hält Rezepte und Zukaufware mit Kalkulation (Wareneinsatz, Netto, Kartengebühr, Deckungsbeitrag, Quote, Preisvorschlag). Zutaten haben eine Grundeinheit (ml, g, Stück), eigene Portionen wie „Sprühstoß“, mehrere Einkaufsquellen und einen Kalkulationspreis (aus einer Quelle oder von Hand); Preise lassen sich als CSV mit Vorschau importieren. Mit Stückzahlen rechnet die Planung einen Warenkorb in ganzen Gebinden, der mit dem Paket zur Veranstaltung geht; nach der Veranstaltung werden dort die Reste gezählt, und die Verbrauchsdatei zeigt in der Planung Verbrauch gegen Bedarf laut Verkäufen. Rezepte haben Zubereitung, Werkzeug und zwei Eiszeilen (im Glas, zum Mixen; nur für Bar und Kalkulation). Aus Allergenen, Zusatzstoff-Hinweisen (z. B. „chininhaltig“) und % vol der Zutaten rechnet die Planung, was Gäste sehen. Zur Veranstaltung gehen Rezepte nur als Datei: **Veranstaltungspaket** herunterladen und in der Administration unter „Drinks & Kategorien“ importieren, solange die Veranstaltung ein Entwurf ist. Zurück liest die Planung die Datei „Veranstaltung exportieren“. Das Dateiformat steht in `vertrag/paket.js`. Details in der Hilfe („Planung: Rezepte und Kalkulation“) und in docs/ANNAHMEN.md.

## Cocktailmaschine (vorbereitet)

Schalter „Cocktailmaschine und Zutatenbestand“ in den Grunddaten: Warteschlange für eine CocktailBerry-Maschine (oder eine nachgebaute zum Üben), Größe und Stärke für Gäste, Bestand pro Zutat mit Hinweis „Flasche wechseln“, Rangliste auf dem Monitor. Siehe [docs/MASCHINE.md](docs/MASCHINE.md) (dort auch die Anmeldung an der CocktailBerry-Schnittstelle).

## Hilfe und Änderungen

* `/hilfe` erklärt alle Bereiche, verlinkt aus der Administration („? Hilfe zu diesem Bereich“) und dem Menü „Ansicht wechseln“.
* `CHANGELOG.md` listet alle Funktionsänderungen. `npm test` prüft, dass die Hilfe zur obersten Version passt und jeder Bereich und jede Einstellung erklärt ist (Regeln in `CLAUDE.md`).

## Freiwillige Spende

Unter **Freiwillige Spende** lassen sich pro Veranstaltung bis zu zehn Spendenmöglichkeiten anlegen, jeweils einer Organisation zugeordnet:

* **GiroCode**: QR-Code für eine SEPA-Überweisung (Empfänger, IBAN, optional BIC, Verwendungszweck, optional Betragsvorschlag). Kostenlos, ohne Anbieterkonto, das Geld geht direkt aufs Vereinskonto. Die IBAN wird geprüft.
* **PayPal**: Link aus dem PayPal-Spenden-Button (`paypal.com/donate/?hosted_button_id=…`) oder `paypal.me`.
* **SumUp**: Zahlungslink aus dem SumUp-Konto (Karte, Apple Pay, Google Pay).

Gäste sehen die Möglichkeiten nach der Bestellung: auf dem iPad als QR-Codes, am Handy als Links bzw. Bankdaten mit GiroCode. Eine Möglichkeit kann zusätzlich als QR-Code in der Fußzeile des Abholmonitors stehen. Die Spende ist freiwillig; die App wickelt keine Spendenzahlung ab und erfährt keine Beträge. Unter Bestellungen mit Preis oder Pfand steht ein eigener Text („Text nach einem Kauf“) statt „Dein Drink bleibt kostenlos“. Gezählt werden nur Aufrufe der PayPal-/SumUp-Links vom Handy.

## Ablauf in Kurzform

1. **Administration → Veranstaltungen**: Veranstaltung anlegen oder eine bestehende duplizieren.
2. **1. Organisationen** pflegen: Name ist Pflicht, Logo, Kurzname, Website und Kurzvorstellung sind optional.
3. **2. Sponsorregel** wählen: eine Organisation, gemeinsam oder pro Drink. Ein Moduswechsel zeigt vor dem Speichern eine Vorschau je Drink.
4. **Drinks**, **Anschlussangebote**, **Einstieg** und **Texte** pflegen.
5. **Übersicht & Öffnen**: Die Prüfung zeigt, was fehlt. Mit der Gäste-Vorschau Testbestellungen (T-001 …) aufgeben und an der Bar durchspielen.
6. **Veranstaltung öffnen**: Testbestellungen werden gelöscht, die echten Nummern starten bei A-001.
7. Nach der Messe **beenden**, unter „Auswertung & Export“ CSV und Kennzahlen sichern und für die nächste Veranstaltung **duplizieren**.

Betrieb, Netzwerk, Notfallablauf und öffentlicher Zugang: [docs/BETRIEB.md](docs/BETRIEB.md). Handybestellung übers Internet mit WireGuard + Caddy: [docs/INTERNET.md](docs/INTERNET.md). Betrieb auf dem Raspberry Pi mit Autostart: [docs/RASPBERRYPI.md](docs/RASPBERRYPI.md).
Annahmen und Entscheidungen: [docs/ANNAHMEN.md](docs/ANNAHMEN.md). Aktueller Pfand-Ablauf (Arbeitsstand): [docs/PFAND.md](docs/PFAND.md).

## Tests

```bash
npm test                      # Fachlogik und kompletter API-Ablauf (node:test, ohne Abhängigkeiten)
node test/e2e.browser.js      # Browser-Durchlauf mit Playwright (vorher: npm i -D playwright && npx playwright install chromium)
node test/e2e.mitglieder.browser.js   # Mitgliederbestellung im Browser
node test/e2e.spende.browser.js       # Spendenanzeige auf iPad, Handy und Monitor
node test/e2e.ehrengaeste.browser.js  # Ehrengäste und exklusive Zeitfenster
node test/e2e.abholung.browser.js     # QR-Code „Bestellung am Handy verfolgen“ und Signalton
node test/e2e.maschine.browser.js     # Cocktailmaschine (nachgebaut): Auswahl, Warteschlange, Flaschenwechsel, Rangliste
node test/e2e.warenkorb.browser.js    # Warenkorb: Drink und Snack in einer Bestellung
node test/e2e.sumup.browser.js       # SumUp-Terminal (nachgebaute SumUp-API): koppeln und kassieren
node test/e2e.terminalhilfe.browser.js # Geführte Terminal-Hilfe: Zugangsdaten, Störung, Koppeln von der Bar
node test/e2e.planung.browser.js     # Planung (eigenes Programm): CSV-Preise, Zutat mit Portion, Rezept, Paket, Import mit Vorschau
```

Der Browser-Durchlauf deckt Einrichten, Sponsor-Vorschau, Öffnen, iPad-Bestellung, Bar, Monitor, Ausgabe, Handybestellung mit Live-Status, Ausverkauft, Netzabbruch beim Absenden ohne Doppelbestellung, Annahmepause, Auswertung und Duplizieren ab.

## Aufbau

```
server/
  index.js     Start, Kommandozeile
  app.js       HTTP-Server, API, Live-Updates (Server-Sent Events), Auslieferung
  domain.js    Fachlogik ohne I/O: resolveSponsors (zentrale Sponsorauflösung), Prüfung, Texte, Nummern, Duplizieren, Kennzahlen
  config.js    Einstellungen aus Umgebungsvariablen (siehe docs/BETRIEB.md)
  repository.js Speicherschicht: alle Zugriffe auf die Daten laufen über diese Schnittstelle
  sqlite-repository.js  Speicherung in data/db.sqlite (Standard ab Node 22.13, mit Sicherungskopien)
  store.js     Speicherung in data/db.json (ältere Node-Versionen, Übernahme nach SQLite)
  seed.js      Beispielveranstaltung
  vendor/      qrcode-generator (MIT, Kazuhiko Arase) für QR-Codes ohne Internet
public/        Seiten, CSS und JavaScript ohne Build-Schritt
data/          Laufzeitdaten (nicht im Repository): db.sqlite (bzw. db.json), backups/, media/
```

## Sicherheit

Sicherheitslücken bitte privat melden, nicht als öffentliches Issue: siehe [SECURITY.md](SECURITY.md).

## Lizenz

Copyright (C) 2026 Max Lindemann

Dieses Programm ist freie Software: Es darf unter den Bedingungen der **GNU General Public License**, Version 3 oder (nach Wahl) jeder späteren Version, weitergegeben und verändert werden. Es wird ohne jede Gewährleistung bereitgestellt. Den vollständigen Text enthält [LICENSE](LICENSE).

Die GPLv3 passt zu [CocktailBerry](https://github.com/AndreWohnsland/CocktailBerry), das ebenfalls unter GPLv3 steht. Damit dürfen beide Projekte Code austauschen. Die mitgelieferte Bibliothek `server/vendor/qrcode-generator.js` steht weiter unter ihrer MIT-Lizenz.
