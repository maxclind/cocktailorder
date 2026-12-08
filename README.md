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
| `/m?gruppe=CODE` | Handy von Ehrengästen | Bevorzugte Bestellung nur im Zeitfenster der Gruppe |
| `/kiosk` | Gäste-iPad | Einstieg, Getränkekarte, Detail mit Zutaten und Sponsor, Rufname, Bestellung, Bestätigung mit Nummer und QR-Angeboten, automatischer Rücksprung |
| `/m` | Gästehandy | Dieselbe Bestellung mobil. Der Status der eigenen Bestellung aktualisiert sich live, Angebote erscheinen als Links |
| `/bar` | Bar- und Ausgabe-iPads (Bar- oder Admin-Passwort) | Tabs „Zubereitung“, „Ausgabe“, „Alle offenen“, „Verfügbarkeit“ (Ausverkauft, Bestand, Annahmepause, Handybestellung), „Verlauf“. Dazu Thekenbestellung |
| `/monitor` | Bildschirm für Gäste | Vollbild mit Nummern „In Zubereitung“ und „Abholbereit“. Farben, Headergrafik, Überschriften und Fußzeile pro Veranstaltung unter „Abholmonitor gestalten“ (mit Live-Vorschau). Rufnamen nur, wenn ausdrücklich eingeschaltet |
| `/admin` | Standorganisation (Admin-Passwort) | Veranstaltungen anlegen, duplizieren, importieren. Organisationen, Sponsorregel, Drinks, Angebote, freiwillige Spende, Einstieg mit iPad-Vorschau, Gästezugang mit Mitgliederbestellung, Texte, Prüfen und Öffnen, Auswertung und Export. Dazu „★ Mitglieder“ (für alle Veranstaltungen) |
| `/poster` | Drucker | Stand-Poster mit WLAN-QR-Code und Bestell-QR-Codes |

## Zwischen den Ansichten wechseln

* Jedes Gerät öffnet einmal seine Adresse (am besten als Lesezeichen bzw. auf dem iPad „Zum Home-Bildschirm“). Die Übersicht `/` listet alle Ansichten.
* In Bar und Administration gibt es oben rechts **„Ansicht wechseln“**: Zubereitung, Ausgabe, Verfügbarkeit & Pause, Abholmonitor, Gäste-iPad, Administration und Abmelden. Der Wechsel passiert im selben Fenster.
* **Vollbild beim Wechseln** (im Menü, standardmäßig an): Nach dem Wechsel erscheint „Antippen für Vollbild“. Ein Tippen blendet Browserleisten aus. Browser erlauben Vollbild nur nach einem Antippen und beenden es bei jedem Seitenwechsel, deshalb dieser eine Tipp. Auf iPad und iPhone gibt es echtes Vollbild nur als Home-Bildschirm-App (Teilen → „Zum Home-Bildschirm“), dort ist die Seite immer randlos.
* **Monitor und Gäste-iPad** zeigen keine Wechselleiste. Für das Team gibt es ein verstecktes Menü: **oben links 2 Sekunden gedrückt halten** (am Rechner auch Taste **M**). Ohne Anmeldung führt es nur zur Anmeldung. Es schließt sich nach 20 Sekunden von selbst.
* **Eigene Adressen pro Veranstaltung**: `/e/<kurzname>/kiosk`, `/e/<kurzname>/m`, `/e/<kurzname>/monitor` und `/e/<kurzname>/bar` zeigen immer diese Veranstaltung, auch wenn eine andere aktiv ist. Den Kurznamen und die Links gibt es unter „Gästezugang & QR-Codes“. Gäste erreichen nur die aktive und geöffnete Veranstaltungen, Entwürfe sieht nur das angemeldete Team. Die bisherigen Adressen ohne `/e/…` zeigen weiterhin die aktive Veranstaltung.
* Bar und Ausgabe sind dieselbe Seite mit Tabs. Direkt aufrufbar sind sie auch über `/bar?view=prep`, `/bar?view=pickup` und `/bar?view=avail`.

## Bevorzugte Bestellung für Mitglieder

* **Administration → ★ Mitglieder**: Namen eintragen (eine Zeile pro Mitglied). Jedes Mitglied bekommt einen persönlichen Code wie `K7QP-3MXA` und einen Link `…/m?mitglied=K7QP-3MXA`. „Link & QR“ zeigt beides zum Weitergeben oder Drucken, die CSV-Liste enthält alle Links für eine Serienmail. Die Liste gilt für alle Veranstaltungen.
* **Gästezugang & QR-Codes → Bevorzugte Bestellung für Mitglieder** pro Veranstaltung einschalten. Präfix (Standard `M`), Bezeichnung, Begrüßung und „auch während der Annahmepause“ sind einstellbar.
* Mitglieder öffnen ihren Link am Handy, werden mit Vornamen begrüßt und bestellen, ohne sich anzustellen, auch wenn die Handybestellung für andere Gäste aus ist. Ihre Bestellungen haben eigene Nummern (M-001 …), stehen in der Bar **ganz oben** und sind mit ★ markiert. Wer den Link nicht dabei hat, tippt den Code über „Mitglied? Code eingeben“ ein.
* An der Theke kann das Team eine Bestellung als Mitglied anlegen (mit oder ohne Code).
* **Sperren** oder **Neuer Code** wirkt sofort, z. B. wenn ein Link weitergegeben wurde. Pro Mitglied gilt dasselbe Limit offener Bestellungen wie pro Handy.
* **Gast einladen**: Unter „Drinks pro Mitgliederbestellung“ z. B. 2 einstellen. Dann kann das Mitglied einen zweiten Drink für einen Gesprächsgast mitbestellen (beide mit eigenem Sponsortext). Optional ein Kontingent pro Mitglied und Veranstaltung.
* **Import/Export**: „CSV importieren …“ zeigt erst eine Vorschau. Erkannte Spalten: Name (oder Vorname + Nachname), Organisation, Mitgliedsnummer, Notiz, Code, Aktiv, Zusage (ja/nein/eingeladen). Abgleich über Code, dann Organisation + Mitgliedsnummer, dann eindeutigen Namen innerhalb der Organisation. Der Export ist wieder importierbar.
* **Mehrere Organisationen** (z. B. netzbegrünung und verdigado an einem Stand): Oben unter „Organisation“ wählen, für wen gerade angelegt oder importiert wird, oder in der CSV eine Spalte „Organisation“ mitgeben. Mitgliedsnummern gelten nur innerhalb ihrer Organisation, Nr. 17 kann es also in beiden Vereinen geben. Eine Zeile mit Mitgliedsnummer, aber ohne Organisation wird übersprungen. Liste und Export lassen sich nach Organisation filtern, so bekommt jeder Verein seine eigene Link-Mail-Liste. Bar und Bestellexport zeigen die Organisation des Mitglieds.
* **Einladen und zusagen** (über euer Mail-Tool): Mitglieder mit Mitgliedsnummer importieren, Einladung aus eurem Tool verschicken, Zusagen als CSV mit Spalte „Zusage“ zurückspielen (oder in der Liste setzen), „Nur Zusagen mit Links“ exportieren und als Serienmail verschicken. Vorlagen für beide Mails mit Hinweis „nicht übertragbar“ stehen unter „★ Mitglieder“. Optional dürfen nur Mitglieder mit Zusage als Mitglied bestellen.

## Ehrengäste und exklusive Zeitfenster

* **Administration → ★ Ehrengäste & Zeitfenster**: Gruppe anlegen (z. B. „BAG Digitales und Medien“) mit Zeitfenster (z. B. 18:30 bis 19:30). Nach dem Speichern gibt es einen **Gruppenlink** `…/m?gruppe=CODE` mit QR-Code zum Weiterschicken.
* Wer den Gruppenlink öffnet, bestellt **nur im Zeitfenster** bevorzugt: am Handy, auch wenn die Handybestellung sonst aus ist, mit eigenen Nummern (E-001 …), an der Bar oben und mit „★ Ehrengast · Gruppenname“ markiert. Vorher und danach ist man ein normaler Gast. Pro Handy gilt das übliche Limit offener Bestellungen. „Neuer Code“ macht einen weitergegebenen Link ungültig.
* An der Theke lässt sich eine Bestellung einer Gruppe zuordnen.
* **Exklusive Zeitfenster**: In diesen Zeiten bestellen am iPad und am Handy nur Mitglieder und Ehrengäste in ihrem Fenster. Andere Gäste sehen am iPad, am Handy und auf dem Monitor den Hinweis (Text unter „Texte“), der Monitor kündigt das Fenster eine Stunde vorher an. Die Theke kann immer bestellen. Ein Haken an der Gruppe macht ihr Zeitfenster automatisch exklusiv.
* Uhrzeiten sind die Ortszeit des Laptops. Die Geräte rechnen mit der Uhr des Servers, eine falsch gestellte iPad-Uhr verschiebt also nichts.

## Freiwillige Spende

Unter **Freiwillige Spende** lassen sich pro Veranstaltung bis zu zehn Spendenmöglichkeiten anlegen, jeweils einer Organisation zugeordnet:

* **GiroCode**: QR-Code für eine SEPA-Überweisung (Empfänger, IBAN, optional BIC, Verwendungszweck, optional Betragsvorschlag). Kostenlos, ohne Anbieterkonto, das Geld geht direkt aufs Vereinskonto. Die IBAN wird geprüft.
* **PayPal**: Link aus dem PayPal-Spenden-Button (`paypal.com/donate/?hosted_button_id=…`) oder `paypal.me`.
* **SumUp**: Zahlungslink aus dem SumUp-Konto (Karte, Apple Pay, Google Pay).

Gäste sehen die Möglichkeiten nach der Bestellung: auf dem iPad als QR-Codes, am Handy als Links bzw. Bankdaten mit GiroCode. Eine Möglichkeit kann zusätzlich als QR-Code in der Fußzeile des Abholmonitors stehen. Der Drink bleibt immer kostenlos; die App wickelt keine Zahlung ab und erfährt keine Beträge. Gezählt werden nur Aufrufe der PayPal-/SumUp-Links vom Handy.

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
node test/e2e.mitglieder.browser.js   # Mitgliederbestellung im Browser
node test/e2e.spende.browser.js       # Spendenanzeige auf iPad, Handy und Monitor
node test/e2e.ehrengaeste.browser.js  # Ehrengäste und exklusive Zeitfenster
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
  store.js     Dauerhafte Speicherung in data/db.json (atomar, mit Sicherungskopien)
  seed.js      Beispielveranstaltung
  vendor/      qrcode-generator (MIT, Kazuhiko Arase) für QR-Codes ohne Internet
public/        Seiten, CSS und JavaScript ohne Build-Schritt
data/          Laufzeitdaten (nicht im Repository): db.json, backups/, media/
```
