# Änderungen

Jede Funktionsänderung bekommt hier einen Eintrag (neueste oben). Die oberste Version muss mit `version` in `public/js/help-content.js` übereinstimmen; `npm test` prüft das. Siehe CLAUDE.md.

## 1.27.0 – 2026-12-17
Zugangsdaten nach Ort, verdeckt, geprüft vor dem Öffnen (Max 2026-12-17: „Ok, dann A“).
- **Ort je Zugangsdaten-Eintrag** (leer = überall) und **„Ort (für Zugangsdaten)“** in den Grunddaten der Veranstaltung (`settings.zugangOrt`). Die Terminal-Hilfe zeigt die Einträge „überall“ und die des Orts, ohne Ort wie bisher alle. Terminal-PINs und SumUp-Anmeldung pflegt man so nur einmal; beim Duplizieren wandert nur der Ort mit, keine Passwörter.
- **Verdeckt in der Administration:** Passwörter und PINs unter „🔑 Zugangsdaten“ stehen als ••• da, „Zeigen“ je Eintrag.
- **Vor dem Öffnen** (nur mit SumUp-Terminal): Kasten „🔑 Zugangsdaten am Stand“ unter „Übersicht & Öffnen“ mit Hinweis, wenn für den Ort kein WLAN hinterlegt ist, und beim Öffnen die Frage „Stimmen die Zugangsdaten noch?“ mit „Stimmt so“, „Ändern“ und „Später prüfen“. Blockiert nie.

## 1.26.0 – 2026-12-16
Geführte Terminal-Hilfe (Max 2026-12-16: „häufiger Probleme, SumUp-Terminals zu pairen oder neu zu starten“).
- **🛠 Terminal-Hilfe** in der Bar (oben, nur mit SumUp-Terminal; außerdem an jeder Fehlermeldung der Kartenzahlung) und in der Administration (Kartenterminals, Zugangsdaten). Vier Wege: **Terminal geht nicht** (6 Schritte: an und geladen, Internet am Terminal, Internet am Server, Neustart, noch gekoppelt, Notlösung), **Terminal koppeln**, **Terminal neu starten**, **Zugangsdaten zeigen**.
- **Zustand live:** Oben in der Hilfe steht für jedes Terminal online/offline mit Akku und ob der Server SumUp erreicht; „↻ Zustand prüfen“ fragt neu.
- **Koppeln auch von der Bar:** Code vom Terminal eintippen, wahlweise als Ersatz für ein vorhandenes Terminal (Name, Verkäufer und Station bleiben) oder als neues. Bisher ging das nur in der Administration.
- **Neuer Bereich „🔑 Zugangsdaten“** in der Administration (für alle Veranstaltungen): WLAN, SumUp-Anmeldung, PIN / Code, Sonstiges, je mit Netzname/Benutzer, Passwort/PIN, Hinweis und „An der Bar zeigen“. Die Hilfe blendet sie in dem Schritt ein, in dem man sie braucht, verdeckt mit „Zeigen“ und „Kopieren“. SumUp-Anmeldungen sind neu angelegt nicht für die Bar freigegeben.
- Gespeichert in der Konfiguration der Datenbank (Schlüssel `zugaenge`), lesbar, weil man sie abtippen muss. Nicht über die öffentliche Internetadresse.
- **Behoben:** Der Hinweis „Hier läuft gerade die Zahlung von …“ am belegten Terminal-Knopf zeigte nur „Hier“.
- Neue Tests `test/terminal-hilfe.test.js` und `test/e2e.terminalhilfe.browser.js`.

## 1.25.1 – 2026-12-16
- **Bar: belegte Terminals erkennbar** (Max 2026-12-16): Läuft an einem SumUp-Terminal gerade eine Zahlung, ist sein Knopf bei anderen Bestellungen gestrichelt und zeigt „belegt (A-001)“. Er bleibt antippbar, weil SumUp ein beschäftigtes Terminal ohnehin mit Meldung ablehnt. `test/e2e.sumup.browser.js` prüft das.

## 1.25.0 – 2026-12-16
Bezahlen am Handy (Max 2026-12-16 per Karte „Sandbox-Probe, dann bauen“).
- **Neue Einstellung „Bezahlen am Handy“** (`settings.payment.online`, nur mit SumUp-Kartenterminal, Standard aus): Gäste bezahlen auf der Bezahlseite von SumUp (Hosted Checkout) mit Apple Pay, Google Pay oder Karte. Die Theke bleibt immer möglich.
- **iPad:** Die Bestätigung zeigt den QR-Code „📱 Mit dem Handy bezahlen“ und wechselt nach der Zahlung auf „✓ Bezahlt“. **Handy:** „Zahlungspflichtig bestellen“, danach „📱 Jetzt am Handy bezahlen“; die Erfolgsseite führt zurück zur Bestellung, wenn das Handy die App erreicht.
- **Kein https und keine Domain nötig:** Der Server legt die Zahlung an und fragt das Ergebnis selbst ab (die ersten 5 Minuten alle 4 Sekunden, dann alle 20 Sekunden, bis 40 Minuten). Er braucht nur ausgehendes Internet.
- **Bar:** „📱 am Handy bezahlt“, Hinweis bei offener Bezahlseite. Terminal, „Karte anderes Gerät“, „Erlassen“ und Storno schließen die Bezahlseite; ist schon am Handy bezahlt, startet das Terminal nicht. Lässt sich die Seite nicht schließen und der Gast zahlt doppelt, zeigt die Bar „Zusätzlich am Handy bezahlt“ zum Erstatten.
- **Pfand** über SumUp zurück wie beim Terminal (Zahlart `sumup_online`). Umsatz-Export: „Karte online (SumUp, Handy)“ mit Checkout-ID.
- Sandbox-Probe 2026-12-16 (Laptop): Anlegen ohne Freischaltung, Schließen (DELETE → EXPIRED), redirect_url mit http-Adresse angenommen.
- Der Abgleich nach einem unklaren Terminal-Start übergeht Onlinezahlungen (`payment_type` ECOM), die SumUp in derselben Zahlungsliste führt (Sandbox 2026-12-16).
- **Behoben:** „Pfand spenden“ ging beim Speichern in der Administration verloren (seit 1.17.0 nur über Datenimport wirksam).
- Neue Tests `test/onlinezahlung.test.js` und `test/e2e.onlinezahlung.browser.js`, nachgebaute SumUp-API um Checkouts erweitert.

## 1.24.1 – 2026-12-16
- **Neue Veranstaltungen starten mit dem einfachen Ablauf an der Bar** (2 Tipps: Fertig, Ausgegeben). Max 2026-12-16 per Karte, Anlass war die Frage aus der Führung, wozu „Übernehmen“ gut ist. Bestehende Veranstaltungen behalten ihren Ablauf; Exportdateien ohne Angabe werden mit dem ausführlichen Ablauf importiert wie bisher. Umschalten weiter unter Grunddaten → „Ablauf an der Bar“.

## 1.24.0 – 2026-12-16
Punkte aus der gemeinsamen Führung am 2026-12-14 (Max 2026-12-16 per Karte „Führungsnotizen umsetzen“).
- **Gäste-iPad, Bestätigung beginnt oben:** Nach „Jetzt bestellen“ blieb die Scrollstelle des Warenkorbs stehen, man sah zuerst einen QR-Code statt der Bestellnummer.
- **Rücksprung mit „Noch da?“:** Die Bestätigung zählt ab der letzten Berührung, Lesen und Scrollen halten sie offen. Auf Bestätigung und Karte fragt 10 Sekunden vor dem Rücksprung ein großer Hinweis „Noch da?“ mit „Ich lese noch“. Die Zeiten bleiben in den Grunddaten einstellbar.
- **/kiosk auf einem Handy:** unter dem Verfolgen-QR-Code zusätzlich „Auf diesem Handy öffnen“ (den QR-Code kann man am selben Handy nicht scannen).
- **Bezahlhinweis für Gäste deutlicher:** Warenkorb „Bezahlt wird nicht hier, sondern an der Theke am Kartenterminal“, Bestätigung mit Betrag „Bitte an der Theke mit Karte oder Handy bezahlen“.
- **Handy:** Kopieren-Knöpfe (IBAN, Verwendungszweck, Links in der Administration) funktionieren auch über http im Stand-WLAN. Der Warenkorb übersteht Neuladen; fehlt beim Absenden ein Artikel, sagt die Seite das statt ihn still wegzulassen (Anlass: Bestellung A-009 kam ohne den SumUp-Test an, Ursache nicht sicher geklärt).
- **Bar ohne Übergabe-Kasten:** „Bei der Übergabe sagen · so sah es der Gast“ ist von der Barkarte weg („nimmt sehr viel Platz ein“). Die Thekenbestellung zeigt den Satz weiter.
- **Bar ohne „⚙ Maschine offline“,** wenn die Anbindung auf „Keine Maschine“ steht; Bestandswarnungen bleiben.
- **„Karte anderes Gerät“ mit Pfand:** Die Rückfrage sagt dazu, dass das Pfand dann am selben Kartengerät erstattet werden muss.
- **„Übernehmen“ erklärt:** kurzer Hinweis über der Zubereitung und am Knopf, dass „Abholbereit“ auch direkt geht.
- **Terminal je Bar-Gerät:** Unter „Verfügbarkeit“ merkt sich ein Bar-iPad „sein“ SumUp-Terminal; dann zeigt es nur dessen Knopf.
- **Administration zeigt, welche Veranstaltung bearbeitet wird:** gelber Hinweis über jedem Bereich, wenn sie nicht aktiv auf den Geräten ist, mit „Zur aktiven“ und „Diese auf Geräten aktivieren“. In der Liste ist die bearbeitete Zeile markiert statt eines grünen Knopfs.
- Neuer Browser-Test `test/e2e.fuehrung.browser.js`.

## 1.23.0 – 2026-12-16
Rückmelde-Knopf zum Ausprobieren (Max 2026-12-16: am Handy oder iPad lässt sich schlecht ein Bildschirmfoto schicken; per Karte „Ja, Knopf bauen“).
- **Neue Grundentscheidung „💬 Rückmelde-Knopf zum Testen“** (Standard aus). Dann sitzt in allen Ansichten (Gäste-iPad, Gästehandy, Bar, Monitor, Administration, Hilfe, Anmeldung, Beleg) rechts am Rand eine kleine Lasche 💬. Nicht über die öffentliche Internetadresse.
- **Antippen, sprechen, senden:** Das Notizfeld öffnet sich mit Tastatur; zum Sprechen das Mikrofon der Bildschirmtastatur nutzen. Der Text bleibt auf dem Gerät, bis er gesendet ist.
- **Die Stelle kommt von selbst mit:** Ansicht, Adresse, aktiver Reiter, Abschnitt auf dem Bildschirm, offenes Fenster, zuletzt angetippter Knopf, Gerät, Bildschirmgröße, Anmeldung, Programmversion und die letzten Fehlermeldungen des Browsers.
- **Administration → 💬 Rückmeldungen:** Liste über alle Veranstaltungen, erledigt markieren, löschen, Download als Markdown und CSV. Zusätzlich schreibt der Server alles nach `data/rueckmeldungen.md`.
- Die Prüfung warnt, solange der Knopf an ist (Gäste sehen ihn auch). Keine Tonaufnahme: Browser erlauben das Mikrofon nur über HTTPS.
- Speicher: neue Tabelle `feedback` in SQLite bzw. `feedback` in db.json; bestehende Daten bleiben unverändert.

## 1.22.1 – 2026-12-16
Autostart für den Windows-Laptop (Max 2026-12-16; am 2026-12-14 war der Server zweimal weg, sobald die Fernsteuerung endete).
- **`deploy/windows/autostart-einrichten.bat`** legt eine Aufgabe in der Windows-Aufgabenplanung an: Der Server startet bei jeder Anmeldung in einem minimierten Fenster, auch im Akkubetrieb, und hängt an keiner anderen Anwendung. Ohne Adminrechte. Abschalten mit `-Entfernen`.
- **`deploy/windows/server-starten.cmd`** startet den Server über den Wächter, ohne Beispielveranstaltung. Eigene Einstellungen stehen in `data/umgebung.cmd` (nicht im Repository).
- **Tests laufen unter Windows durch:** Das Aufräumen der Testordner scheiterte dort an noch offenen Datenbanken. Geprüft wird dasselbe wie vorher; nur das Ausführen-Recht von `install.sh` wird unter Windows nicht geprüft.

## 1.22.0 – 2026-12-14
Rabatte für bevorzugte Gruppen (Etappe 2 des Produktkatalog-Konzepts; Max 2026-12-14: „Rabatte bitte bauen“).
- **Neue Grundentscheidung „Rabatte für bevorzugte Gruppen“** (braucht „Auch kostenpflichtige Artikel“ und „★ Bevorzugte Gruppen“). Aus = kein Rabatt, Einstellungen bleiben gespeichert.
- **Rabatt in % je Gruppe**, wahlweise nur für bestimmte Artikelarten und nur für Artikel bestimmter Verkäufer (der Verkäufer trägt den Rabatt). Artikel lassen sich mit „Rabattfähig“ ausnehmen.
- **Berechnung beim Bestellen** je Position, nur im Zeitfenster der Gruppe, nie auf Pfand oder kostenlose Artikel. Die Position speichert den gezahlten Preis und dazu Listenpreis, Rabatt, Prozentsatz, Bezeichnung und Gruppe. Spätere Änderungen wirken nicht zurück. Auch an der Theke, wenn die Gruppe gewählt ist.
- **Gäste** mit Code oder Gruppenlink sehen den rabattierten Preis mit „statt“ und Grund, auch im Warenkorb und beim Bestätigen. Die Bar zeigt beim Betrag den Rabatt mit Grund („−25 % Mitglied: 1,50 € weniger“).
- **Umsatz-Export** mit drei neuen Spalten am Ende: Listenpreis brutto, Rabatt brutto, Rabattgrund. **Summen** mit neuer letzter Spalte „Gewährte Rabatte brutto“. Beleg zeigt Listenpreis und Rabatt; die SumUp-Beschreibung beginnt mit „M-001 (−25 % Mitglied):“. DATEV bucht wie bisher den gezahlten Betrag. Auswertung: gewährte Rabatte je Gruppe.
- **Prüfung:** Fehler bei Rabatt außerhalb 0–100 %, Hinweis, wenn kein Artikel zum Rabatt passt, und wenn der Preis nach Rabatt netto unter dem Einkaufspreis liegt (§ 10 Abs. 5 UStG, Steuerberatung).

## 1.21.1 – 2026-12-14
Befunde aus der Prüfung im SumUp-Sandbox-Konto (Max 2026-12-14):
- **Abgleich nach einem Abbruch beim Kassieren findet Terminal-Zahlungen:** Der Server fragt dafür jetzt die Zahlungsliste des Händlerkontos (`/v2.1/merchants/…/transactions/history`) ab. Die bisher genutzte Liste (`/v0.1/me/transactions/history`) enthielt in der Sandbox keine einzige Terminal-Zahlung. Zahlungen, deren Terminal-Vorgang zu einer anderen Bestellung gehört, werden nie zugeordnet; Erstattungen in der Liste zählen nicht.
- **Storniert, aber bezahlt:** Kommt eine Kartenzahlung erst nach dem Storno an, zeigt die Bar an der stornierten Bestellung „Storniert, aber bezahlt: Geld erstatten, dann festhalten“. Vorher stand dort nur „bezahlt“.
- Bestätigt: Die Prüfung vor jeder Pfanderstattung (wie viel SumUp schon erstattet hat) rechnet mit den Daten der Sandbox richtig, auch bei zwei Teilerstattungen auf dieselbe Zahlung.

## 1.21.0 – 2026-12-14
Planung, Etappe 3: Warenkorb und Verbrauch (Max 2026-12-13: hin Kalkulation und Warenkorb, zurück Restmengen zählen und mit dem Warenkorb vergleichen, als Datei; Stückzahl von Hand mit Vorschlag aus Verkaufszahlen; Max 2026-12-14: „PR 25 mergen, dann Etappe 3“).
- **Warenkorb in der Planung:** Unter „Veranstaltungspaket und Warenkorb“ je ausgewähltem Rezept eine **Stückzahl** eintragen. Die Planung rechnet den Bedarf je Zutat, Material (auch Mehrweg-Gläser, die mitmüssen) und Zukaufware, schlägt eine **Reserve** (Standard 10 %) und beim Eis einen **Eis-Zuschlag** für Schmelzen (Standard 20 %) auf und rundet auf **ganze Gebinde** auf („7 × 700 ml“, „12 × 2 kg“). Dazu die Einkaufskosten. Der Warenkorb geht mit ins Paket.
- **Vorschlag für die Stückzahl:** zuletzt verkaufte Menge aus der neuesten Verbrauchsdatei, sonst der Startbestand.
- **Veranstaltung:** Ein Paket mit Warenkorb legt ihn an der Veranstaltung ab (die Vorschau sagt es; ein neues Paket mit Warenkorb ersetzt den alten). Unter „Auswertung & Export“ → **🧺 Warenkorb und Restbestand** nach der Veranstaltung die Reste zählen, in Gebinden (2,5 = zweieinhalb Flaschen). Das geht auch, wenn die Veranstaltung beendet ist. **Verbrauch für die Planung herunterladen** schreibt eine Datei mit Warenkorb, Resten, Verbrauch und Verkaufszahlen (ohne Storno und Test, „ohne Alkohol“ getrennt).
- **Verbrauch in der Planung:** „Verbrauch aus Veranstaltungen“ liest die Datei und zeigt je Ware mitgenommen, Rest, Verbrauch, Bedarf laut Verkäufen und die Abweichung (über 10 % rot). Dieselbe Veranstaltung noch einmal ersetzt den alten Stand.
- Neue Datei im Vertrag: `vertrag/verbrauch.js` (Verbrauchsdatei, Format 1). Das Paket bleibt Format 1; der Warenkorb war dort schon vorgesehen.
- Fehler behoben: Die Zusatzstoff-Hinweise eines Artikels werden beim Speichern der Veranstaltung jetzt auch geprüft (unbekannte Kennungen fallen weg).

## 1.20.1 – 2026-12-14
- **Neuer Name: Thekenwerk** (Max 2026-12-13), weil die Software nicht mehr nur Cocktails ausgibt. Geändert sind sichtbare Titel (Übersicht, Administration, Hilfe, Planung), die Meldung im Serverfenster, die Seite des Ersatzservers in Bereitschaft, die Quelle im CocktailBerry-Export und die Doku. Repository, Ordner, Raspberry-Pi-Dienst, Datenpfade und gespeicherte Schlüssel bleiben unverändert; bestehende Installationen laufen ohne Umbau weiter.

## 1.20.0 – 2026-12-13
Planung, Etappe 2: Zutaten und Gebinde (Max 2026-12-13: Einheiten ml, g und Stück mit Umrechnung; mehrere Einkaufsquellen je Zutat; Preis aus Recherche per Importdatei oder einmal fest gesetzt). Nur das Planungsprogramm ändert sich; der Veranstaltungsserver und das Format des Veranstaltungspakets bleiben gleich.
- **Grundeinheit je Zutat:** ml, g oder Stück. Gebinde, Portionen und Rezeptzeilen werden darin gerechnet (cl und l zu ml, kg zu g).
- **Eigene Portionen:** z. B. „Sprühstoß = 0,1 ml“ oder „Dash = 0,8 ml“, einmal ausgemessen und im Rezept als Einheit nutzbar.
- **Einkaufsquellen:** beliebig viele je Zutat mit Händler, Gebinde, Preis, Link, Stand und Notiz. **Kalkulationspreis** aus einer gewählten Quelle oder von Hand.
- **Rezeptzeilen mit Menge und Einheit** („4 cl“, „2 Sprühstoß“, „0,5 Stück“, „10 g“). Passt die Einheit nicht zur Zutat, zeigt die Kalkulation das an. Der Mengentext für die Bar entsteht aus den Zeilen. Die Kalkulation im Formular rechnet das Planungsprogramm selbst (eine Rechnung statt zwei).
- **Preise aus CSV importieren** (`Zutat;Händler;Gebinde;Einheit;Preis;Link;Datum;Notiz`) mit Vorschau je Zeile: neue Quelle, aktualisiert, unverändert oder Fehler. Gedacht für Preislisten, die Claude im Projekt recherchiert; die Planung selbst geht nicht ins Internet.
- **Material: Gläser, Becher, Strohhalme** (Max 2026-12-13: „Als Material bei den Zutaten“): Zutaten haben eine Art (Zutat oder Material), Gefäße dazu Füllmenge und Mehrweg. Das Rezept wählt sein **Glas oder seinen Becher** aus dem Material; es zählt mit 1 Stück in den Wareneinsatz (Mehrweg nicht), die Kalkulation warnt, wenn das Rezept mehr enthält, als das Gefäß fasst. Die Veranstaltung bekommt den Namen im Feld „Glas“. CSV-Spalte `Art` für neue Einträge.
- Vorhandene Zutaten (Gebinde in ml, Preis) und Rezeptzeilen in ml werden beim Lesen übernommen, ohne Umbau der Datei.

Etappe 2b: was Gäste sehen, was Bar und Planung brauchen (Max 2026-12-13: Eis gehört ins Rezept, nicht in die Beschreibung für Gäste; Wahl „Zwei Eiszeilen, jetzt als 2b“):
- **Eis im Rezept:** zwei feste Zeilen **Eis im Glas** (bleibt im Getränk, zählt bei der Füllmenge des Bechers mit, etwa 1,1 ml je g) und **Eis zum Shaken oder Rühren** (wird weggeworfen). Eis ist Material in g mit Einkaufspreis und Portionen wie „Schaufel = 180 g“. Beide zählen in den Wareneinsatz und kommen als Text zur Bar („Eis im Glas: 1 Schaufel Crushed Ice (ca. 180 g)“), nie zu den Gästen.
- **Zubereitung** (Im Glas bauen, Shaken, Rühren, Blenden, Cocktailmaschine), **Werkzeug** und **Zubereitungszeit** am Rezept. Zubereitung und Werkzeug stehen an der Bar vor den Arbeitsschritten.
- **Zutaten mit Allergenen, Zusatzstoff-Hinweisen und % vol.** Das Rezept sammelt daraus, was Gäste sehen: Allergene, Hinweise wie „chininhaltig“ oder „mit Farbstoff“ (§ 5 LMZDV, Merkblätter der Lebensmittelüberwachung) und einen geschätzten Alkoholgehalt (mit Schmelzwasser je Zubereitung). Neuer Kasten **Für Gäste (geht so ins Paket)** im Rezeptformular, mit Warnung, wenn „alkoholfrei“ und Zutaten nicht zusammenpassen.
- **Zutaten für Gäste als Vorschlag** aus den Rezeptzeilen; je Zeile „Gästen zeigen“ ja/nein (z. B. Zuckersirup nein). Eis, Gefäß und Material erscheinen nie. Eine Liste von Hand hat Vorrang.
- **Veranstaltung:** Artikel haben **Zusatzstoff-Hinweise** (Häkchen unter „Drinks & Kategorien“, aus dem Paket oder von Hand). Gäste sehen sie auf der Karte und im Artikel unter den Allergenen. Das Paket hat dafür das Feld `additiveCodes`; ältere Pakete ohne das Feld bleiben gültig.

## 1.19.0 – 2026-12-13
Ausfallsicherung (Max 2026-12-13: „Failover, falls Hardware oder Software ausfällt“; „bei einer Veranstaltung ungern am Rechner nachsteuern“).

Stufe 2, automatische Übernahme auf einen Ersatzserver (Schalter `FAILOVER`, Standard aus; Anleitung `docs/FAILOVER.md`):
- **Zwei Server und ein Schiedsrichter.** Der Schiedsrichter (`server/failover/schiedsrichter.js`, `schiedsrichter.bat`) vergibt das Buchungsrecht an genau einen Server. Fällt der aktive Server aus, übernimmt der Ersatz nach etwa 10 Sekunden von selbst, mit allen Bestellungen, Zahlungen, Pfandständen und Bar-Anmeldungen. Am Stand ist nichts zu tun; die Bar zeigt eine Stunde lang „Auf Ersatzserver … gewechselt“.
- **Jede Buchung zuerst auf beiden Servern:** Die Speicherschicht schickt jede Änderung an den Ersatz und bestätigt dem Gerät erst danach. Antwortet der Ersatz nicht, meldet der aktive Server das dem Schiedsrichter und bucht allein weiter (Bar: „Ersatzserver nicht bereit“). Kann er weder Ersatz noch Schiedsrichter erreichen, hört er auf, statt womöglich parallel zum Ersatz zu buchen. Zurückkehrende Server holen sich automatisch den aktuellen Stand.
- **Gemeinsame Adresse:** Auf dem Raspberry Pi zieht die Geräteadresse mit dem Buchungsrecht um (`deploy/raspberrypi/adresse.sh`, `failover.conf`). Für reine Windows-Aufbauten kann der Schiedsrichter stattdessen alle Anfragen an den aktiven Server weiterleiten.
- **SumUp-Abgleich statt Wiederholung:** Terminal-Starts werden vor dem Aufruf gespeichert. Ist unklar, ob ein Terminal-Start oder eine Pfanderstattung bei SumUp angekommen ist (Ausfall mitten im Aufruf, Übernahme, verlorene Antwort), sieht der Server bei SumUp nach und bucht die gefundene Zahlung bzw. Erstattung selbst; tippt das Team erneut aufs Terminal, wird vorher nachgesehen. Gilt auch ohne Failover.
- **Anzeige:** Administration → Passwörter & Netzwerk → „Ausfallsicherung“ (Rolle, Ersatz, Schiedsrichter, zweite Kopie). `/api/health` meldet den Zustand.
- Der Schiedsrichter nutzt Port 8070 (8090 gehört der Planung).

Stufe 1:
- **Wächter** (`server/waechter.js`): start.bat, start.sh und der Raspberry-Pi-Dienst starten den Server über den Wächter. Er fragt alle 5 Sekunden `/api/health` und startet den Server nach einem Absturz oder nach 15 Sekunden ohne Antwort (Hänger) neu. Startfehler (z. B. falsche Einstellung) führen nicht zu Endlos-Neustarts; nach mehr als 5 Ausfällen in 2 Minuten gibt er deutlich sichtbar auf. Ohne Fachlogik, fasst keine Daten an.
- **`/api/health` liest einmal aus der Datenbank**, damit auch eine hängende Datenbank auffällt, und meldet den Zustand der zweiten Sicherungskopie (`zweitkopie`: aus, ok, fehler).
- **Protokoll:** Die Ausgabe des Servers steht zusätzlich in `data/logs/server-<Datum>.log`.
- **Windows: Klick ins Fenster hält den Server nicht mehr an.** start.bat schaltet für sein Fenster die Schnellbearbeitung („Markieren“) ab (`deploy/windows/markieren-aus.ps1`) und heißt „Fenster offen lassen, nicht hineinklicken“.
- **Zweite Sicherungskopie** (`BACKUP_DIR2`, z. B. ein USB-Stick): Jede Sicherungskopie aus `data/backups/` geht zusätzlich dorthin (die letzten 60). Fehlt der Stick, läuft alles weiter, die Meldung steht einmal im Fenster.
- **Keine doppelte Pfanderstattung nach einer Störung:** Vor jeder Erstattung über SumUp fragt der Server bei SumUp, wie viel auf diese Zahlung schon erstattet ist. Ist das mehr als die in der App gebuchten Kartenerstattungen, geht nichts an SumUp; die Rückgabe wird mit Hinweis vermerkt (♻️ Pfand, „später prüfen“). Ist SumUp für die Prüfung nicht erreichbar, wird ebenfalls nur vermerkt. Liefert SumUp keine Ereignisse zur Zahlung, wird wie bisher erstattet. Noch im SumUp-Sandbox-Konto zu bestätigen: dass die Ereignisse der Transaktion die Erstattungen zuverlässig enthalten.

## 1.18.1 – 2026-12-13
Pfand-Abschluss (Max 2026-12-13): Seit Rückgaben im Betrieb nur vermerkt werden können, darf am Ende keine Erstattung vergessen werden.
- **Pfand-Übersicht in der Administration:** Unter „Übersicht & Öffnen“ steht bei Veranstaltungen mit Pfand ein Kasten **♻️ Pfand**: verkauft, erstattet, gespendet, noch draußen. Stehen Becher als zurückgegeben vermerkt, deren Erstattung noch aussteht, ist der Kasten gelb und listet die Bestellungen mit Nummer, Rufname, Becherzahl und Betrag (mit Hinweis, wenn die Erstattung bei SumUp ungeklärt ist).
- **Warnung beim Beenden:** „Veranstaltung beenden“ weist auf offene Erstattungen hin und beendet erst nach einem weiteren Tipp auf „Trotzdem beenden“. Die Erstattungen lassen sich auch danach noch an der Bar unter „♻️ Pfand“ erledigen, solange die Veranstaltung auf den Geräten aktiv ist.
- **Späte Rückgaben:** Bringt jemand den Becher erst nach dem Ende zurück, findet die Bar die Bestellung trotzdem: Die Suche unter „♻️ Pfand“ (Rufname oder Nummer) und das Scanfeld (Beleg-QR oder iPad-QR) suchen auch in beendeten Veranstaltungen. Solche Treffer tragen den Namen der Veranstaltung („beendet: …“). Erstattet wird wie sonst; nimmt SumUp die Erstattung nicht mehr an, wird die Rückgabe vermerkt. Gelöschte Rufnamen (Löschfrist) lassen sich nicht mehr suchen, Nummer und Beleg schon.

## 1.18.0 – 2026-12-13
Planung, Etappe 1, als **eigenes Programm** (Max 2026-12-13: möglichst stabile Software, keine Abhängigkeiten zwischen Planung und Veranstaltung, weder im Code noch in der Datenbank; Prüfung durch Codex, Variante B):
- **Planung als eigenes Programm:** Start mit `planung.bat` (Windows) bzw. `./planung.sh`, Seite `http://127.0.0.1:8090/`, nur auf diesem Rechner erreichbar. Eigene Datenbank `data/planung/planung.sqlite` mit eigenen Sicherungen. Der Veranstaltungsserver enthält keine Planung mehr (keine Seite, keine Schnittstelle, kein Schalter, keine Tabelle).
- **Nie gleichzeitig:** Planung und Veranstaltungsserver belegen beim Start dieselbe Sperre. Läuft das eine Programm, startet das andere nicht und sagt, welches zuerst zu beenden ist.
- **Rezepte und Kalkulation:** Rezepte und Zukaufware mit Name, Art, Steuersatz (Vorschlag nach Art, je Rezept änderbar), Kategorie, Beschreibung, Zutaten, Allergenen, Menge, Barcode, Rezept mit ml sowie Vorschlägen für Preis, Pfand, Verkäufer, Startbestand und Höchstmenge. Einkaufspreise der Zutaten je Gebinde, Einkaufspreis je Stück für Zukaufware, Verpackung. Die Planung rechnet Wareneinsatz, Netto, Kartengebühr (Standard 1,39 %), Deckungsbeitrag, Wareneinsatzquote und einen Preisvorschlag aus einer Zielquote.
- **Veranstaltungspaket (Datei):** In der Planung Rezepte ankreuzen und **Paket herunterladen**. In der Administration der Veranstaltung unter „Drinks & Kategorien“ **Veranstaltungspaket importieren**: Vorschau mit neuen und geänderten Artikeln, Allergen-Änderungen und Warnungen, dann **Übernehmen und speichern**. Nur solange die Veranstaltung ein **Entwurf** ist: Rezepte, Allergene, Steuersätze und Wareneinsatz stehen ab der Eröffnung fest. Dasselbe Paket zweimal ändert nichts; Zuordnung nur über Kennungen, nie über den Namen. Preis, Pfand, Sponsoren, Verkäufer, Station, Sichtbarkeit und Bestand der Veranstaltung bleiben unverändert; neue Artikel kommen ausgeblendet dazu.
- **Aus einer Veranstaltung in die Planung:** Die Planung liest die Datei „Veranstaltung exportieren“ und legt Rezepte für Artikel an, die noch keins haben. Die Veranstaltung selbst bleibt unverändert; ein späteres Paket findet diese Artikel über ihre Kennung wieder.
- **Wareneinsatz am Artikel:** fest aus dem Paket oder von Hand bei Artikeln ohne Rezept. Die Bestellung hält ihn je Position fest. **Auswertung:** Wareneinsatz (auch für gesponserte Artikel) und Rohertrag der verkauften Artikel. Nie für Gäste, nicht in Umsatz- oder DATEV-Export.
- **Fehler behoben (Befund aus der Codex-Prüfung):** Aufträge an die Cocktailmaschine und die Rücknahme eines Stornos nutzen jetzt das Rezept, das beim Bestellen galt, nicht ein später geändertes. Direkt an der Maschine gewählte Drinks halten den Wareneinsatz fest.

## 1.17.0 – 2026-12-12
Pfand-Rückgabe schneller und nachweisbar (Max 2026-12-12: „Handy-QR plus Becher-Tausch“):
- **Becher-Tausch:** Bringt ein Gast einen Becher zurück und bestellt neu, tippt die Bar an der offenen Zahlung **♻️ Becher getauscht** und wählt die Stückzahl. Für so viele Becher entfällt das neue Pfand, der Betrag sinkt; ist sonst nichts zu zahlen, ist die Bestellung kostenlos und braucht keine Kartenzahlung. Das Pfand der früheren Bestellung bleibt offen und gilt für den neuen Becher. Geht nur vor dem Bezahlen und lässt sich bis dahin zurücknehmen; steht im Zahlungsverlauf.
- **Pfand-QR am Handy:** Die Bestellseite am Handy zeigt nach dem Bezahlen den Pfand-QR (Beleg-Adresse), den die Bar ins Scanfeld scannt. Solange Pfand offen ist, steht oben fest der Knopf **♻️ Pfand zurückholen (Anzahl)**, auch nach dem Abholen, nach weiteren Bestellungen und nach dem Schließen des Browsers (gleiches Handy, kein Privatmodus).
- **Bestätigung der Rückgabe:** Nach jeder Rückgabe zeigt das Handy „✓ 1 Becher zurückgegeben, Uhrzeit, Betrag auf die Karte erstattet“ mit Link zum Beleg als Nachweis; der Eintrag bleibt stehen.
- **♻️ Pfand an der Bar:** neuer Knopf oben in der Bar mit allen bezahlten Bestellungen, für die noch Becher fehlen, und Suche nach Rufname oder Nummer. Für Gäste ohne Handy und ohne Beleg.
- **Selbstbedienung „Rückgabe anmelden“:** Nach der Ausgabe kann der Gast am Handy die Rückgabe anmelden (Stückzahl wählbar) und die Becher an die Rückgabe stellen. Die Bar zeigt oben „♻️ Pfand · 1 angemeldet“, die Anmeldung steht in der Liste ganz oben, die Stückzahl ist vorgewählt; erstattet wird erst, wenn das Team bestätigt.
- **Schlange der Anmeldungen in der Bar** (Max 2026-12-13): Am Handy angemeldete Rückgaben stehen als gelber Kasten oben in jeder Bar-Ansicht, die neueste zuerst (der Gast steht meist noch da), mit Nummer, Rufname, Becherzahl, Betrag und Wartezeit. Nach 15 Minuten läuft eine Anmeldung von selbst ab, damit falsch getippte nicht im Weg stehen; das Pfand bleibt offen und der Gast kann neu anmelden. Ein Tipp auf **✓ Becher da, erstatten** bestätigt; ohne SumUp-Zahlung oder wenn SumUp gerade nicht antwortet, wird die Rückgabe vermerkt. **Andere Zahl** öffnet die Bestellung, **Keine Becher da** verwirft die Anmeldung (das Pfand bleibt offen). Mit eingeschaltetem Ton piept die Bar bei einer neuen Anmeldung.
- **Pfand spenden** (neuer Schalter unter „Drinks & Kategorien“, Bezahlung; Standard aus): Gäste können am Handy nach der Ausgabe „💚 Pfand spenden“ tippen, die Bar hat „💚 Gast spendet das Pfand“. Es wird nichts erstattet, das Pfand bleibt Umsatz des Verkäufers, der Beleg nennt es. Keine Spendenquittung.
- **Hinweis zur Gutschrift:** Im Bestelldialog steht bei Artikeln mit Pfand „Pfand gibt es nur auf die Karte zurück, die Gutschrift kann einige Tage dauern“, ebenso im Pfand-Fenster, auf dem Beleg und in der Meldung an der Bar.
- **Erster Tipp am Handy geht nicht mehr verloren:** Zeichnete die Bestellseite gerade neu (neuer Status, Ton freigeschaltet), verschluckte sie den Tipp auf einen Knopf. Jetzt wartet sie, bis der Finger wieder oben ist. Eine späte Antwort zur alten Bestellung verdrängt außerdem nicht mehr die Bestätigung einer neuen.
- **Ablauf dokumentiert:** `docs/PFAND.md` beschreibt den aktuellen Pfand-Ablauf Schritt für Schritt mit Sonderfällen, Testfällen und offenen Fragen. Es ist ein Arbeitsstand, der mit der Entwicklung weiterwächst, keine endgültige Regel.
- **Keine doppelte Erstattung:** Tippen zwei Geräte gleichzeitig auf die Pfandrückgabe derselben Bestellung, geht nur eine Erstattung an SumUp; das zweite Gerät bekommt einen Hinweis.
- **Rückgabe vermerken, Erstattung später prüfen** (Max 2026-12-13: keine Verzögerung im Barbetrieb; Anlass war ein Befund aus der Prüfung durch Codex): Antwortet SumUp auf eine Erstattung nicht oder lehnt sie gerade ab, hält die Bar nicht an. Der Becher gilt als zurückgegeben und ist vermerkt, das Fenster schließt, oben steht „♻️ Pfand · 1 später prüfen“. Weitere Becher derselben Bestellung werden dann ebenfalls nur vermerkt, es geht kein zweiter Aufruf an SumUp. Bei Andrang geht das auch von Hand: **Rückgabe vermerken, später erstatten**. Später in der Liste „♻️ Pfand“ (🕓 oben): **Jetzt auf die Karte erstatten (SumUp)** oder **Am Kartengerät erstattet**; hatte SumUp nicht geantwortet, vorher im SumUp-Konto nachsehen und **Steht bei SumUp: erstattet** oder **Steht nicht dort** festhalten. So wird nichts doppelt erstattet, auch nach einem Neustart. Das Handy zeigt „✓ 1 Becher zurückgegeben und vermerkt. Die Erstattung auf deine Karte folgt“.
- **Becher-Tausch mit einem Tipp und abgesichert:** Hat die Bestellung einen Becher mit Pfand, tauscht ein Tipp auf **♻️ Becher getauscht** sofort; bei mehreren genügt ein Tipp auf die Zahl. Der Tausch lässt sich nicht ändern, während am Terminal eine Zahlung angefordert wird, solange SumUp eine eben abgebrochene Zahlung noch nicht als abgebrochen meldet, und nicht mehr nach der Ausgabe.
- **Rückgabe-Modus am Scanner:** Ist nach einer Rückgabe nichts mehr offen, schließt das Fenster von selbst und das Scanfeld ist sofort bereit für den nächsten Beleg. Sind mehrere Becher draußen, wählt das Team die Stückzahl ausdrücklich (keine Vorbelegung mehr mit „alle“).
- **iPad-QR als Pfand-Nachweis:** Die Bar erkennt im Scanfeld auch den QR „Bestellung am Handy verfolgen“ von der iPad-Bestätigung, zum Beispiel als Foto.
- **Rückgabe anmelden** geht erst nach der Ausgabe; eine Teilrückgabe kürzt die Anmeldung nur um die zurückgegebenen Becher, statt sie ganz zu löschen.

## 1.16.4 – 2026-12-12
Kleine Befunde der Generalprobe:
- **Pfand im Bestelldialog:** Bei Artikeln mit Preis und Pfand steht die Summe da („Zu zahlen: 5,00 € (3,00 € + 2,00 € Pfand)“).
- **Beleg:** Nach einer Pfandrückgabe zeigt der Beleg den **Endbetrag nach Pfandrückgabe**.
- **Bar, Erstattung:** Der Knopf heißt jetzt „Geld erstattet? Festhalten …“, das Grundfeld ist leer statt mit dem Stornogrund vorbefüllt. Die Hilfe sagt, wo im SumUp-Konto erstattet wird.
- **Bar, Ausgabe:** „Ausgegeben“ ist ausgegraut mit „Erst bezahlen lassen“, solange die Bestellung nicht bezahlt ist (wie die Sperre im Server). „Karte anderes Gerät“ fragt vor dem Buchen nach.
- **Bar, Artikel:** Ohne Zutaten (z. B. Fanartikel) entfällt die leere Zeile „Zutaten:“. Snacks und Speisen zeigen ihre Allergene.
- **Wörter bei Speisen und Fanartikeln:** In der Administration entfallen Glas, Garnitur und Rezeptmengen bei allem außer Getränken („Hinweise zur Ausgabe“ statt „Arbeitsschritte“), Geschichte und Löschen sagen „Artikel“, mit Bezahlung heißt der Knopf „+ Artikel hinzufügen“. Am iPad heißt der Startknopf „Zur Karte“, sobald es nicht nur Getränke gibt, und der Hinweis „ab 18“ erscheint nur, wenn der gewählte Reiter alkoholische Drinks zeigt. Bestell-CSV: Spalte „Artikel“ statt „Drink“.
- **Texte:** Standard-Sponsorsatz ohne „Dein“ („Grüne Brause geht aufs Haus. Gesponsert von …“); der alte, unveränderte Standard wird beim Start umgestellt. Gruppenlinks für die ganze Veranstaltung begrüßen mit „Schön, dass ihr da seid!“ statt „Während eures Treffens“ (nur beim Standardtext).
- **Bestell-CSV:** Zeiten in Ortszeit („2026-12-12 23:32:16“), Status und Zahlstatus auf Deutsch, wie in der Umsatz-Datei.
- **DATEV:** Fehlen Berater- oder Mandantennummer (oder ist nicht gespeichert), erscheint ein Hinweis statt einer rohen Fehlerseite.
- **Kopie einer Veranstaltung:** Beim Umbenennen einer nie geöffneten Kopie folgt der Kurzname in der Adresse dem neuen Namen, solange er noch der automatisch gebildete ist. Unbenutzte Kategorien „Neue Kategorie“ werden nicht mitkopiert.

## 1.16.3 – 2026-12-12
Befunde der Generalprobe am Laptop:
- **Erstattung bleibt erstattet:** Wurde eine am SumUp-Terminal bezahlte Bestellung kurz danach (innerhalb von 10 Minuten) storniert und als „Erstattet“ erfasst, setzte der SumUp-Abgleich sie wieder auf „bezahlt“. Dadurch zählten Umsatz-Export, Summen und DATEV den Betrag als Umsatz. Der Abgleich lässt erstattete Bestellungen jetzt in Ruhe, und am Terminal lassen sie sich nicht erneut kassieren.
- **Mehrere Verkäufer am Terminal:** Bestellungen mit Artikeln verschiedener Verkäufer (z. B. Thekenbestellung Brezel + Tasche) lassen sich jetzt am Terminal kassieren, wenn alle Verkäufer über ein gemeinsames SumUp-Konto laufen (Terminal ohne festen Verkäufer). Mit eigenen Konten je Verkäufer zeigt die Bar statt eines fehlenden Knopfs einen Hinweis, wie zu kassieren ist; ebenso, wenn für einen Verkäufer kein Terminal gekoppelt ist.
- **Spendentext bei Bestellungen mit Preis:** Unter Bestellungen mit Preis oder Pfand steht nicht mehr „Dein Drink ist und bleibt kostenlos“, sondern der neue **Text nach einem Kauf** (Freiwillige Spende, nur mit kostenpflichtigen Artikeln). Der Abholmonitor lässt „der Drink bleibt kostenlos“ weg, sobald es Artikel mit Preis oder Pfand gibt (nur beim Standardtext).
- **Adresse der Bestellseite:** Die Prüfung vor dem Öffnen warnt, wenn die WLAN- oder öffentliche Adresse nicht auf „/m“ endet. Sonst führen Verfolgen-QR, Mitglieder- und Gruppenlinks auf die Geräteauswahl.

## 1.16.2 – 2026-12-12
- **Bestelltexte je Artikelart:** Am Gäste-iPad und Handy heißt der Bestellknopf nur bei einem Drink „Drink bestellen“, bei Snacks, Speisen und Fanartikeln „Jetzt bestellen“ (seit 1.15.0, jetzt mit Browser-Test abgesichert). Neu: Die Bestätigung am Handy sagt bei Bestellungen mit Snack, Speise oder Fanartikel „Deine Bestellung wird vorbereitet / ist abholbereit“ statt „Dein Drink“, der Hinweis zum Signalton ebenso. Die Überschrift zur Geschichte lautet ohne Drink „Warum gibt es das bei uns?“. Der Browser-Tab heißt „Bestellen“. Der Standard-Abholhinweis sagt „wann deine Bestellung bereit ist“; Veranstaltungen mit dem alten, unveränderten Standardtext werden beim Start umgestellt, eigene Texte bleiben.

## 1.16.1 – 2026-12-12
- **Hilfe Spenden:** Klickweg für einen SumUp-Spendenlink mit frei wählbarem Betrag (Zahlungslinks → Offener Betrag, damit automatisch wiederverwendbar), auch als Hinweis am Feld „SumUp-Zahlungslink“ in der Administration.

## 1.16.0 – 2026-12-12
- **Pfand:** neues Artikelfeld „Pfand in € je Stück“ (z. B. Becherpfand), auch bei gesponserten Drinks. Gäste sehen „zzgl. 2,00 € Pfand“, der Betrag kommt zur Bestellung dazu, SumUp zeigt „Pfand“ in der Beschreibung. **Pfandrückgabe nur auf die Karte der Bestellung, nie bar:** Mit dem SumUp-Terminal bezahlt, erstattet die Bar das Pfand über SumUp (Teil-Erstattung); sonst wird die Erstattung am Kartengerät festgehalten. Pfand und Rückgaben stehen im Umsatz-Export als eigene Zeilen. Eine volle Erstattung ist nach einer Pfandrückgabe gesperrt.
- **Beleg für Gäste:** Jede bezahlte Bestellung hat einen Beleg unter einer zufälligen Adresse (/beleg/…) mit Verkäufer, Anschrift, Steuernummer, Artikeln, Steuersätzen, Pfand und SumUp-Transaktion. Am Handy „Beleg ansehen“, an der Bar „Beleg-QR zeigen“. Neue Felder „Anschrift“ und „Steuernummer oder USt-IdNr.“ bei den Organisationen; die Prüfung warnt, wenn ein Verkäufer keine Anschrift hat. Über den Internetzugang ist der Beleg ebenfalls erreichbar (Caddyfile ergänzt).
- **DATEV-Export:** unter „Auswertung & Export“ je Verkäufer ein Buchungsstapel im DATEV-Format (EXTF 700) mit Kontenrahmen SKR 03/04, einstellbaren Konten sowie Berater- und Mandantennummer je Verkäufer.
- **Barcode-Scanner an der Bar:** Feld „🔎 Scannen oder Nr.“ oben in der Bar. Artikel-Barcode öffnet die Thekenbestellung mit dem Artikel, Beleg-QR oder Bestellnummer öffnet die Bestellung mit Pfandrückgabe und Beleg. Neues Artikelfeld „Barcode“. Die Thekenbestellung nimmt jetzt mehrere Artikel auf (bis zu 10, die Drink-Grenze gilt weiter).

## 1.15.0 – 2026-12-12
- **Nur Kartenzahlung:** Die App nimmt kein Bargeld mehr an, damit sie keine Kasse mit TSE-Pflicht ist (§ 146a AO). An der Bar heißt „Bezahlt“ jetzt **💳 Karte bezahlt** bzw. neben dem SumUp-Terminal **Karte anderes Gerät** (statt „Bar bezahlt“); gespeichert wird die Zahlart „Karte (anderes Gerät)“. Hinweis „Nur Kartenzahlung, kein Bargeld annehmen“ an jeder offenen Zahlung.
- **Bezahlte Verkäufe bleiben erhalten:** Veranstaltungen mit bezahlten Verkäufen lassen sich nicht mehr löschen. Storno einer bezahlten Bestellung nur mit Grund. Neu **Erstattet …** mit Pflichtgrund; mit SumUp bezahlte Bestellungen lassen sich nicht mehr „zurück auf offen“ setzen, erlassen nur offene. Jede Änderung steht mit Zeit, Station und Grund im Zahlungsverlauf.
- **Umsatz-Export für die Buchhaltung** unter „Auswertung & Export“: „Umsätze je Position“ (Datum, Bestellnummer, Verkäufer, Artikel, Menge, Einzelpreis, Steuersatz, Brutto, Netto, Umsatzsteuer, Zahlart, SumUp-Transaktionscode, SumUp-Transaktions-ID und Client-Transaktions-ID, Erstattung, Storno; ohne Test, Rufnamen und Erlassenes) und „Umsatzsummen je Verkäufer“ je Steuersatz.
- **Preisangaben:** neues Artikelfeld **Menge für die Preisangabe** (z. B. „0,3 l“). Gäste sehen Preis und Menge auf der Karte, im Drink und im Warenkorb, dazu „Bezahlung nur mit Karte oder Handy, kein Bargeld“. Die Prüfung meldet fehlende Menge (Getränke mit Preis) und fehlenden Steuersatz.
- **Artikelliste bei SumUp:** Die Kartenzahlung am Terminal trägt jetzt Bestellnummer und Artikel mit Preis als Beschreibung (z. B. „A-001: 2× Mule 4,50; 1× Brezel 2,50“, höchstens 100 Zeichen). So steht auch im SumUp-Konto neben jeder Zahlung, was verkauft wurde. Steuersätze und Netto stehen weiter nur im Umsatz-Export der App.
- **Neue Artikelarten Speise und Fanartikel** neben Getränk und Snack. Beim Wählen der Art setzt die Administration den üblichen Steuersatz, wenn noch keiner gewählt ist (Getränke und Fanartikel 19 %, Snacks und Speisen 7 %). Fanartikel brauchen keine Zutaten und zeigen keine Allergene. Gäste sehen eigene Symbole (🍽️, 🎁) und bei Snacks und Speisen die angekreuzten Allergene mit Namen. Die Prüfung warnt, wenn bei einer Speise oder einem Snack weder Allergene angekreuzt noch „keine“ eingetragen sind. Snacks und Speisen zeigen nicht mehr fälschlich „Enthält Alkohol“. Der Bestellknopf heißt ohne Drink „Jetzt bestellen“.
- **Jugendschutz:** Hinweis „Alkoholische Drinks nur ab 18 Jahren“ über der Karte, „nur ab 18 Jahren“ im Drink, Marke **ab 18** an der Bar.

## 1.14.0 – 2026-12-11
- **Kartenzahlung mit SumUp Solo:** Terminals in der Administration koppeln (Kopplungscode) oder von SumUp übernehmen, Zustand und Akku prüfen. An der Bar „💳 Karte am Terminal“: Betrag erscheint auf dem Solo, die Bestellung steht nach der Zahlung von selbst auf „bezahlt“. Abgelehnt, abgebrochen oder ohne Karte nach 2,5 Minuten → „fehlgeschlagen“ mit Grund. Der Server fragt das Ergebnis selbst ab und braucht keine öffentliche Adresse. Von Hand kassieren geht immer.
- Zugang nur über Umgebungsvariablen (`SUMUP_API_KEY`, `SUMUP_MERCHANT_CODE` oder `SUMUP_ACCOUNTS` je Verkäufer), nie in der Datenbank. Anleitung docs/SUMUP.md.
- Prüfung vor dem Öffnen: Hinweis, wenn kein Terminal gekoppelt ist oder ein Verkäufer keins hat.

## 1.13.0 – 2026-12-11
- **Warenkorb für Snacks:** Ist unter „Drinks & Kategorien“ mehr als ein Artikel pro Bestellung erlaubt, sammeln Gäste am iPad und Handy Drinks und Snacks in einem Warenkorb und bestellen alles mit einer Nummer. Neue Einstellung „davon höchstens Drinks“ (Standard 1), damit es bei einem Drink pro Gast bleibt. Mit 1 Artikel pro Bestellung ändert sich nichts.
- Snacks haben auf der Karte ein eigenes Symbol und eigene Sponsortexte („Spendiert von …“, „… geht aufs Haus“), einstellbar unter „Texte“.
- Bar: Bestellungen mit mehreren Positionen zeigen „Artikel 1 von 2“.

## 1.12.1 – 2026-12-11
- **SQLite-Datei immer vollständig:** Der Server überträgt den Schreibpuffer (`db.sqlite-wal`) spätestens nach einer Minute, beim Start und beim Beenden in `db.sqlite`, auch wenn das Serverfenster einfach geschlossen wird. Bisher konnten alle Daten im Puffer stehen und eine Kopie von `db.sqlite` allein war leer.

## 1.12.0 – 2026-12-11
- **Cocktailmaschine vorbereitet** (Schalter „Cocktailmaschine und Zutatenbestand“ in den Grunddaten, neuer Bereich „Maschine & Zutaten“): Warteschlange, die immer nur einen Drink an die Maschine schickt (bevorzugte Gruppen zuerst), Live-Stand an der Bar (wartet, mixt mit Prozent, fertig, Fehler) mit „Nochmal an Maschine“, „Von Hand mixen“ und „Maschine stoppen“, automatisch „abholbereit“, sobald die Maschine fertig meldet. Drei Anschlusswege: nachgebaute Maschine zum Üben, CocktailBerry-Addon, das Aufträge abholt (`/api/machine/…`, Schlüssel `MACHINE_TOKEN`), und direkte Anbindung an die CocktailBerry-Schnittstelle (Gerüst, noch ohne echte Maschine geprüft). Webhook zum Mitzählen von Drinks, die direkt an der Maschine gewählt wurden. Details docs/MASCHINE.md.
- **Größe, Stärke und „ohne Alkohol“** am iPad und Handy, sichtbar an der Bar und in der Bestätigung.
- **Zutatenbestand:** Verfügbarkeit nach Gesamtbestand pro Zutat (Lager, angebrochen, Maschine), Abbuchung nach Rezept, Rückgabe beim Storno, Hinweise „Flasche wechseln“, „wird knapp“ und „leer“, Knopf „Flasche gewechselt“ und Nachschub an der Bar.
- **Rangliste** der Sponsoren auf dem Abholmonitor (abschaltbar).
- **Bezahlung an genau einer Stelle:** Einstellung, ob die App oder die Maschine kassiert; die Prüfung meldet, wenn beide kassieren würden.

## 1.11.0 – 2026-12-09
- **Raspberry Pi mit Autostart:** Anleitung docs/RASPBERRYPI.md und Installationsskript `deploy/raspberrypi/install.sh`. Es installiert bei Bedarf Node.js, richtet einen abgesicherten Dienst ein, der beim Einschalten startet und sich nach einem Absturz neu startet, fragt beim ersten Mal die Passwörter ab und sichert die Datenbank vor jedem Update. Optional Port 80 und Abholmonitor direkt am Pi.
- Hinweis in Bar und Administration, wenn die Uhr des Servers mehr als 5 Minuten falsch geht (z. B. Pi ohne Internet und ohne Uhr-Batterie).
- `node server/index.js --nur-passwoerter` speichert Admin- und Bar-Passwort aus `ADMIN_PASSWORD`/`BAR_PASSWORD`, ohne den Server zu starten.

## 1.10.0 – 2026-12-09
- **Speicherung in SQLite** (`data/db.sqlite`), wie bei CocktailBerry, mit dem in Node.js eingebauten SQLite (ab Node 22.13, keine Installation). Beim ersten Start übernimmt der Server die bisherige `db.json` automatisch: vorher Kopie nach `backups/db-vor-sqlite-…json`, danach heißt die Datei `db.json.uebernommen-…`. Ältere Node-Versionen arbeiten wie bisher mit `db.json`.
- Sicherungskopien alle 5 Minuten als vollständige Datenbank (`backups/db-….sqlite`), auch im laufenden Betrieb konsistent.
- Lesehilfen `v_rezepte` (Zutaten mit ml, Alkohol, „von Hand“) und `v_bestellpositionen` (ohne Rufnamen) für Auswertungen und den Abgleich mit CocktailBerry, z. B. mit „DB Browser for SQLite“.
- Neue Einstellung `STORAGE`: `auto` (Standard), `sqlite` oder `json`.

## 1.9.0 – 2026-12-09
- **Handybestellung übers Internet, parallel zum Stand** (WireGuard + Caddy auf einem eigenen vServer, ohne externe Tunneldienste): Anleitung docs/INTERNET.md und fertige Beispielkonfigurationen in `deploy/` (Caddyfile mit HTTPS und Liste der Gäste-Pfade, WireGuard für vServer und Stand). Der Stand baut den Tunnel selbst auf, am Messe-WLAN muss nichts geöffnet werden; fällt das Internet aus, läuft der Stand lokal weiter.
- Neue Einstellung `PUBLIC_PEERS`: Alles, was vom vServer durch den Tunnel kommt, gilt als öffentlich (nur Gästeseiten), egal welcher Host-Header mitkommt. Damit sperren Caddy und App Bar und Administration unabhängig voneinander.

## 1.8.0 – 2026-12-09
- **Rezepte mit CocktailBerry austauschen** (Schalter in den Grunddaten): Zutaten mit Mengen in ml, Alkohol und „von Hand“ pro Drink, Mengentext für die Bar wird daraus erzeugt. Export und Import im Format der CocktailBerry-Schnittstelle; beim Import werden Drinks nach Namen ergänzt, neue kommen ausgeblendet dazu.

## 1.7.0 – 2026-12-09
- **Datenschutz & Löschfrist** (neuer Bereich): Frist pro Veranstaltung, Standard 30 Tage nach dem Beenden. Danach löscht der Server Rufnamen, Browser-Kennungen und Mitgliederbezug automatisch, die Auswertung bleibt. Knopf „Personenbezogene Daten jetzt löschen“. Datenschutzhinweis mit eigenem Text, auf iPad und Handy unter „Datenschutz“.
- Vorbereitung Onlinebetrieb: Mandanten-ID an Veranstaltungen, Sitzungen, Mitgliedern und Medien (lokal ein Mandant „local“), Speicherformat mit Versionsnummer und automatischer Umstellung beim Start (mit Sicherungskopie).
- Schutzgrenzen: Höchstgröße für Anfragen, Importe und Uploads, Höchstzahl gleichzeitiger Live-Verbindungen je IP, Ratenbegrenzung über eine eigene Schnittstelle (einstellbar, siehe docs/BETRIEB.md).

## 1.6.0 – 2026-12-08
- **Signalton am Handy:** Wird eine Bestellung abholbereit, spielt das Handy einen Signalton (und vibriert auf Android), solange die Bestellseite offen ist. Browser erlauben Ton erst nach einem Antippen: Nach „Drink bestellen“ ist er an, sonst gibt es den Knopf „🔔 Ton einschalten“.
- **Bestellung am Handy verfolgen:** Die Bestätigung am Gäste-iPad zeigt einen QR-Code. Wer ihn scannt, sieht den Status der iPad-Bestellung am eigenen Handy, mit Signalton. Funktioniert auch, wenn die Handybestellung aus ist. Abschaltbar unter „Gästezugang & QR-Codes“ (Standard: an).
- Damit lässt sich die Abholung auch ohne Abholmonitor organisieren.

## 1.5.0 – 2026-12-08
- **Grundentscheidungen pro Veranstaltung** ganz oben unter „Grunddaten & Einstieg“: auch kostenpflichtige Artikel (sonst alles kostenlos), bevorzugte Gruppen, freiwillige Spende, mehrere Ausgabestationen. Was aus ist, wird in Administration, Bar und Auswertung ausgeblendet und wirkt nicht; die Daten bleiben erhalten. Bestehende Veranstaltungen bekommen die Schalter passend zum bisherigen Stand.

## 1.4.0 – 2026-12-08
- **Snacks und Bezahlung vorbereitet:** Artikel haben Art, Preis, MwSt.-Satz, Verkäufer, Station, Höchstmenge pro Bestellung, Anfangsbestand und Allergene. Bestellungen speichern Betrag und Zahlstatus, jede Position hat einen eigenen Status. Neue Einstellungen: Stationen, Artikel pro Bestellung, Bezahlung (Standard „Aus“, Ablauf unverändert) mit Zeitpunkt.
- Bar: bei eingeschalteter Bezahlung Betrag, Zahlstatus und Knöpfe „Bezahlt“/„Erlassen“; Stationsfilter ab zwei Stationen.
- Storno gibt den Bestand zurück, „Storno zurücknehmen“ zieht ihn wieder ab.
- Auswertung und CSV mit Snacks, Einnahmen pro Verkäufer, Summe und Zahlstatus.
- Die Bezahlung per SumUp-Kartenleser ist noch nicht eingebaut.

## 1.3.0 – 2026-12-08
- **Bevorzugte Gruppen:** Mitglieder und Ehrengäste sind zu einem Bereich zusammengeführt. Jede Gruppe hat dieselben Einstellungen: Zugang per persönlichem Code (aus den Mitgliederlisten, wählbar nach Organisation, optional nur mit Zusage) oder per Gruppenlink, Vorzug für die ganze Veranstaltung oder ein Zeitfenster (optional exklusiv), Drinks pro Bestellung, Höchstzahl pro Person bzw. Handy, Bestellung während der Pause, Begrüßung. Bestehende Einstellungen werden beim Start automatisch umgewandelt, Nummern laufen weiter.
- **Einfacher Ablauf an der Bar:** wählbar 3 Tipps (Übernehmen, Abholbereit, Ausgegeben), 2 Tipps (Fertig, Ausgegeben) oder 1 Tipp (nur Ausgegeben, ohne Monitor-Aufruf).
- **Hilfeseiten** unter /hilfe, aus Administration und Bar-Menü erreichbar, mit Thema passend zum Bereich.
- Bereich „★ Mitglieder“ heißt jetzt „★ Mitgliederlisten“.

## 1.2.0 – 2026-12-08
- Prüfmeldungen verlinken mit „Zur Stelle →“ direkt auf das betroffene Feld.
- Ehrengäste mit Gruppenlink und Zeitfenster, exklusive Zeitfenster mit Hinweis auf iPad, Handy und Monitor.
- Vorbereitung Onlinebetrieb: Speicherschicht, Adressen pro Veranstaltung (/e/<kurzname>/…), Einstellungen für Tunnel/Proxy (TRUST_PROXY, sichere Cookies).
- Mitglieder mehrerer Organisationen (Schlüssel Organisation + Mitgliedsnummer).

## 1.1.0 – 2026-12-08
- Mitglieder bestellen bevorzugt mit persönlichem Code, CSV-Import/Export, Zusagen pro Veranstaltung, Gast-Drink und Kontingent.
- Freiwillige Spende nach der Bestellung (GiroCode, PayPal, SumUp).
- Ansicht wechseln im selben Fenster mit Vollbild, verstecktes Team-Menü.
- Abholmonitor pro Veranstaltung gestaltbar.
- Bar- und Admin-Passwort statt Team-PIN.

## 1.0.0 – 2026-12-07
- Erste Version: Bestellung am iPad und Handy, Sponsorregel, Bar und Ausgabe, Abholmonitor, Auswertung.
