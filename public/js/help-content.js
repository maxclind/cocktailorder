'use strict';
// Inhalt der Hilfeseiten (/hilfe). Wird mit jeder Funktionsänderung im selben Commit gepflegt:
// - version muss der obersten Version in CHANGELOG.md entsprechen (Test prüft das),
// - jeder Bereich der Administration braucht ein Thema (sections),
// - jede Einstellung der Veranstaltung (settings.<name>) muss in einem Thema stehen (covers).
// Format von text: Absätze, Zeilen mit „- “ als Liste, „## “ als Zwischenüberschrift, **fett**.
(function (root) {
  const HELP = {
    version: '1.27.0',
    topics: [
      {
        id: 'start',
        title: 'Erste Schritte und Ansichten',
        sections: ['events'],
        covers: [],
        text: `Thekenwerk (bis Version 1.20.0 „Cocktailbestellung“) läuft auf einem Laptop oder Raspberry Pi am Stand. Alle Geräte (iPads, Monitor, Handys im Stand-WLAN) öffnen sie im Browser, Internet ist nicht nötig.

## Starten
- Windows: **start.bat** doppelklicken, das Fenster offen lassen. Beim ersten Start erscheinen Admin- und Bar-Passwort einmalig im Fenster.
- Windows, ohne Doppelklick: **deploy\\windows\\autostart-einrichten.bat** einmal ausführen, dann startet der Server bei jeder Anmeldung selbst (siehe „Passwörter, Netzwerk, Sicherung“).
- Die Adressen für die Geräte stehen unter „Passwörter & Netzwerk“.

## Die Ansichten
- **/kiosk** Gäste-iPad: Getränkekarte, Bestellung, Bestätigung mit Nummer.
- **/m** Gästehandy: dieselbe Bestellung mobil, mit Live-Status.
- **/bar** Bar und Ausgabe (Bar- oder Admin-Passwort).
- **/monitor** Abholmonitor für Gäste.
- **/admin** Administration (Admin-Passwort).
- **/hilfe** diese Hilfe.

## Mehrere Veranstaltungen
Unter „Veranstaltungen“ legst du Veranstaltungen an, duplizierst oder importierst sie. Die aktive Veranstaltung erscheint unter den normalen Adressen. Jede Veranstaltung hat zusätzlich eigene Adressen wie /e/messe-2027/m (unter „Gästezugang & QR-Codes“).

## Ansicht wechseln
In Bar und Administration oben rechts „Ansicht wechseln“. Auf Monitor und Gäste-iPad gibt es ein verstecktes Team-Menü: oben links 2 Sekunden gedrückt halten (am Rechner Taste M).`,
      },
      {
        id: 'einrichten',
        title: 'Veranstaltung einrichten und öffnen',
        sections: ['overview', 'basics', 'orgs', 'sponsor', 'drinks', 'offers', 'texts'],
        covers: ['features', 'hostLabel', 'orderPrefix', 'kioskResetSeconds', 'idleResetSeconds', 'intro', 'texts'],
        text: `Die Bereiche links arbeitest du von oben nach unten ab. Gespeichert wird mit der Leiste unten.

## Zuerst: Was gibt es bei dieser Veranstaltung?
Ganz oben unter „Grunddaten & Einstieg“ legst du fest, welche Möglichkeiten die Veranstaltung braucht:
- **Auch kostenpflichtige Artikel** (aus = alles kostenlos und gesponsert)
- **★ Bevorzugte Gruppen** (Mitglieder, Ehrengäste, Zeitfenster)
- **Rabatte für bevorzugte Gruppen** (z. B. 25 % für Vereinsmitglieder; nur mit kostenpflichtigen Artikeln und bevorzugten Gruppen)
- **Freiwillige Spende**
- **Mehrere Ausgabestationen** (z. B. Bar und Snacktheke)
- **Rezepte mit CocktailBerry austauschen** (Zutaten mit Mengen in ml, Import und Export)
- **💬 Rückmelde-Knopf zum Testen** (Notizen zur App per Sprache oder Tastatur, siehe „Rückmeldungen beim Ausprobieren“)

Was aus ist, verschwindet aus Navigation, Formularen, Bar und Auswertung. Eingetragene Daten bleiben erhalten und sind beim Wiedereinschalten wieder da. Neue Veranstaltungen starten mit allem aus; ältere bekommen die Schalter passend zu dem, was schon eingerichtet war.

## Welche Veranstaltung bearbeite ich?
Zwei Dinge sind zu unterscheiden: **„aktiv auf den Geräten“** ist die Veranstaltung, die Gäste-iPads, Handys, Bar und Monitor zeigen. **„Wird gerade bearbeitet“** ist die, die links in der Administration offen ist. Das kann eine andere sein. Ist die bearbeitete nicht aktiv, steht über jedem Bereich ein gelber Hinweis mit den Knöpfen „Zur aktiven“ und „Diese auf Geräten aktivieren“. In der Liste der Veranstaltungen ist die bearbeitete Zeile markiert.

## Rücksprung am Gäste-iPad
- **Nach der Bestätigung** (Standard 45 Sekunden): Die Zeit läuft ab der letzten Berührung. Wer liest, scrollt oder etwas antippt, bleibt auf der Seite.
- **Auf der Karte** (Standard 120 Sekunden): zurück zum Start, wenn so lange niemand etwas angetippt hat.
- In beiden Fällen erscheint 10 Sekunden vorher groß **„Noch da?“** mit dem Knopf **„Ich lese noch“**.

## Reihenfolge
- **Grunddaten & Einstieg:** Name, Gastgeberzeile, Präfix der Bestellnummer, Rücksprungzeiten des iPads, Ablauf an der Bar und was das iPad vor der Karte zeigt (Text, Bild oder Video).
- **1. Organisationen:** wer am Stand dabei ist, mit Logo und Website.
- **2. Sponsorregel:** eine Organisation sponsert alles, alle gemeinsam oder pro Drink festgelegt.
- **Drinks & Kategorien:** Name, Kurzbeschreibung, Zutaten (Pflicht), Rezept für die Bar, veröffentlichen.
- **Anschlussangebote:** Links nach der Bestellung, z. B. Mitgliedsantrag.
- **Texte:** alle Texte für Gäste, mit Platzhaltern wie {drink}, {sponsoren}, {name}.

## Rezepte mit CocktailBerry austauschen
[CocktailBerry](https://github.com/AndreWohnsland/CocktailBerry) ist eine freie Software für Cocktailmaschinen. Ist der Schalter an, hat jeder Drink unter „Für das Barteam“ eine Tabelle **Zutaten mit Mengen**: Zutat, Menge in ml (4 cl = 40 ml), Alkohol in Vol.-% und „von Hand“ (z. B. Eis, Minze). Daraus entsteht der Mengentext für die Bar automatisch.

Unter „Drinks & Kategorien“ unten:
- **Rezepte exportieren** lädt eine Datei im Format der CocktailBerry-Schnittstelle herunter (gespeicherter Stand).
- **Rezepte importieren** liest eine solche Datei oder die Antwort der CocktailBerry-Schnittstelle (/api/cocktails). Drinks mit gleichem Namen bekommen Zutaten, Mengen und „alkoholfrei“; neue Drinks kommen ausgeblendet dazu. Beschreibung, Sponsor, Bild, Garnitur und Arbeitsschritte bleiben. Danach prüfen und speichern.

## Prüfen und öffnen
„Übersicht & Öffnen“ listet, was noch fehlt. Jede Meldung hat den Link **Zur Stelle →**, der direkt zum Feld springt. Erst ohne Fehler lässt sich die Veranstaltung öffnen. Vorher kannst du am iPad testen: Bestellungen in Entwürfen bekommen T-Nummern und lassen sich wieder löschen.`,
      },
      {
        id: 'bar',
        title: 'Bar und Ausgabe',
        sections: [],
        covers: ['workflow', 'acceptingOrders'],
        text: `Mehrere iPads können gleichzeitig arbeiten, alle sehen sofort dieselben Bestellungen. Bevorzugte Gruppen (★) stehen immer oben.

## Ablauf an der Bar
Einstellbar unter Grunddaten („Ablauf an der Bar“), jederzeit änderbar. Neue Veranstaltungen starten mit **Einfach (2 Tipps)**:
- **Ausführlich (3 Tipps):** Übernehmen, Abholbereit, Ausgegeben. Gut, wenn mehrere mixen: „Übernehmen“ zeigt den anderen, wer welchen Drink macht. „Abholbereit“ geht auch direkt, ohne zu übernehmen.
- **Einfacher Ablauf (2 Tipps):** Fertig (ruft die Nummer auf dem Monitor auf), Ausgegeben.
- **Sehr einfach (1 Tipp):** nur Ausgegeben, wenn der Gast an der Theke wartet. Der Monitor zeigt dann keine Abholnummern.

## Tabs
- **Zubereitung:** neue und laufende Bestellungen mit Rezept.
- **Ausgabe:** abholbereite Bestellungen. Den Sponsor nennst du bei der Übergabe einfach so („geht aufs Haus, gesponsert von …“). Die Barkarte zeigt den Satz nicht, um Platz zu sparen.
- **Alle offenen, Verlauf:** Überblick, Storno und Storno zurücknehmen.
- **Verfügbarkeit:** Drink ausverkauft, Restbestand, **Annahme pausieren** (Gäste sehen den Pausentext) und Handybestellung an/aus.

## Thekenbestellung
„+ Thekenbestellung“ legt eine Bestellung für einen Gast ohne iPad an, auf Wunsch für eine bevorzugte Gruppe oder mit persönlichem Code.`,
      },
      {
        id: 'gruppen',
        title: 'Bevorzugte Gruppen: Mitglieder, Ehrengäste, Zeitfenster',
        sections: ['groups'],
        covers: ['priorityGroups', 'exclusiveWindows'],
        text: `Bevorzugte Gruppen bestellen am Handy, auch wenn die Handybestellung für andere aus ist, bekommen eigene Nummern (z. B. M-001), stehen an der Bar oben und sind mit ★ markiert. Alle Gruppen haben dieselben Einstellungen.

Der Bereich erscheint, sobald unter „Grunddaten“ **★ Bevorzugte Gruppen** eingeschaltet ist. Ausgeschaltet wirken die Gruppen nicht, bleiben aber gespeichert.

## Zugang
- **Persönliche Codes:** jede Person hat einen eigenen Link aus der Mitgliederliste. Du wählst, aus welchen Organisationen die Personen kommen (z. B. nur netzbegrünung e.V.) und ob nur Personen mit Zusage bevorzugt werden. Einzeln sperrbar.
- **Gruppenlink:** ein Link bzw. QR-Code für alle, z. B. für eine BAG, die sich am Stand trifft. Keine Namensliste nötig. „Neuer Code“ macht einen weitergegebenen Link ungültig.

## Wann gilt der Vorzug?
Während der ganzen Veranstaltung oder nur in einem Zeitfenster (z. B. 18:30 bis 19:30). Außerhalb des Fensters bestellt man wie alle Gäste.

## Exklusiv
Mit dem Haken „In diesem Zeitfenster bestellen nur bevorzugte Gruppen“ oder als eigenes exklusives Zeitfenster: Dann bestellen am iPad und Handy nur bevorzugte Gruppen. Alle anderen sehen einen Hinweis (Text unter „Texte“), der Monitor kündigt das eine Stunde vorher an. Die Theke kann immer bestellen.

## Mengen
- **Drinks pro Bestellung:** z. B. 2, damit jemand einen Gast zum Gespräch einladen kann.
- **Höchstzahl:** pro Person (persönliche Codes) bzw. pro Handy (Gruppenlink) für die ganze Veranstaltung.
- **Auch während einer Annahmepause** bestellen.

## Rabatt
Mit der Grundentscheidung **Rabatte für bevorzugte Gruppen** hat jede Gruppe ein Feld **Rabatt in %** (z. B. 25 für Vereinsmitglieder, 0 = kein Rabatt). Dazu wählbar: nur bestimmte **Artikelarten** (z. B. nur Getränke) und nur Artikel bestimmter **Verkäufer**. Den Rabatt trägt der Verkäufer des Artikels, also nur Verkäufer ankreuzen, die zugestimmt haben.
- Der Rabatt gilt nur, solange die Gruppe bevorzugt ist (im Zeitfenster), nur auf Artikel mit Preis und nie auf das **Pfand**. Einzelne Artikel lassen sich unter „Drinks & Kategorien“ mit **Rabattfähig** ausnehmen.
- Gäste mit Code oder Gruppenlink sehen am Handy den rabattierten Preis („4,50 € statt 6,00 € (−25 % Mitglied)“). An der Theke gilt der Rabatt, sobald die Gruppe bei der Bestellung gewählt ist.
- Der Server rechnet den Rabatt beim Bestellen je Position aus und schreibt ihn fest. Spätere Änderungen am Prozentsatz ändern bestehende Bestellungen nicht.
- Umsatz ist der **gezahlte Preis**. Der Umsatz-Export zeigt zusätzlich Listenpreis, Rabatt und Rabattgrund, die Summen-Datei die gewährten Rabatte je Verkäufer und Steuersatz. DATEV bucht den gezahlten Betrag. Beleg und SumUp-Beschreibung nennen den Rabatt.
- Die Prüfung warnt, wenn der Preis nach Rabatt netto unter dem Einkaufspreis liegt: Bei Mitgliedern kann dann die Mindestbemessungsgrundlage (§ 10 Abs. 5 UStG) greifen. Rabatte für Mitglieder bitte mit der Steuerberatung abstimmen, auch wegen der Gemeinnützigkeit.`,
      },
      {
        id: 'mitglieder',
        title: 'Mitgliederlisten, Einladung und Zusage',
        sections: ['members'],
        covers: [],
        text: `Die Mitgliederlisten gelten für alle Veranstaltungen. Jede Person hat einen persönlichen Code und Link. Die App speichert keine E-Mail-Adressen.

## Anlegen und importieren
- Oben die **Organisation** wählen, für die du anlegst oder importierst, oder in der CSV eine Spalte „Organisation“ mitgeben.
- Eindeutig ist **Organisation + Mitgliedsnummer**. Die Nr. 17 kann es also bei zwei Vereinen geben.
- Der Import zeigt immer zuerst eine Vorschau. Spalten: Name (oder Vorname + Nachname), Organisation, Mitgliedsnummer, Notiz, Code, Aktiv, Zusage.

## Einladen und zusagen
- Einladung mit eurem Mail-Tool verschicken, Zusagen dort sammeln.
- Zusagen als CSV mit Spalte „Zusage“ importieren oder in der Liste setzen.
- „Nur Zusagen mit Links“ exportieren und als Serienmail verschicken. Vorlagen mit dem Hinweis „nicht übertragbar“ stehen unten auf der Seite.
- Für Links per E-Mail oben die öffentliche Adresse wählen.

## Sperren
„Sperren“ oder „Neuer Code“ wirkt sofort, z. B. wenn ein Link weitergegeben wurde.`,
      },
      {
        id: 'gaeste',
        title: 'Gästezugang, Handybestellung und Poster',
        sections: ['access'],
        covers: ['guestAccess', 'mobileOrdering', 'mobileMaxActiveOrders', 'trackOnPhone'],
        text: `Gäste können per QR-Code am eigenen Handy bestellen.

## Zwei Wege
- **Stand-WLAN:** Gäste verbinden sich mit dem WLAN und öffnen die Bestellseite auf dem Laptop. Funktioniert ohne Internet.
- **Öffentliche HTTPS-Adresse (Handy übers Internet):** über einen eigenen vServer mit WireGuard-Tunnel zum Stand und Caddy für HTTPS. Dort sind nur Gästeseiten erreichbar, nie Bar oder Administration. Der Stand läuft parallel lokal weiter, auch wenn das Internet ausfällt. Einrichtung siehe docs/INTERNET.md.

## Einstellungen
- **Handybestellung erlauben:** für alle Gäste. Bevorzugte Gruppen dürfen auch ohne.
- **Offene Bestellungen pro Handy:** neue Bestellung erst nach der Abholung.
- **QR-Code „Bestellung am Handy verfolgen“:** steht auf der Bestätigung am Gäste-iPad. Wer ihn scannt, sieht den Status seiner iPad-Bestellung am Handy. Das geht auch, wenn die Handybestellung aus ist. Der Code führt zur öffentlichen Adresse, sonst zur WLAN-Adresse, sonst zur Adresse des iPads.
- **Adresse der Bestellseite:** muss auf **/m** enden, z. B. „http://192.168.1.10:8080/m“ bzw. „https://drinks.example.org/m“. Ohne /m führen Verfolgen-QR, persönliche Links und Gruppenlinks auf die Geräteauswahl; die Prüfung vor dem Öffnen warnt dann.
- **Poster:** druckbare Seite mit WLAN- und Bestell-QR-Code.
- **Gäste-iPad-Seite auf einem Handy:** Wer /kiosk am Handy öffnet, sieht unter dem Verfolgen-QR-Code zusätzlich **„Auf diesem Handy öffnen“**. Für Gäste am eigenen Handy ist aber /m gedacht.
- **Warenkorb am Handy** übersteht Neuladen. Fehlt ein Artikel beim Absenden (nicht mehr im Angebot), sagt die Seite das, statt ihn still wegzulassen.
- **Im Stand-WLAN (http)** funktionieren die Kopieren-Knöpfe (IBAN, Verwendungszweck) über einen Ersatzweg; die übliche Zwischenablage gibt es im Browser nur über https.

## Signalton am Handy
Wird eine Bestellung abholbereit, zeigt das Handy das groß an, spielt einen Signalton und vibriert (nur Android). Das klappt nur, solange die Bestellseite offen und der Bildschirm an ist; bei gesperrtem Handy kommt nichts an. Browser spielen Ton erst nach einem Antippen ab: Wer am Handy bestellt hat, hat schon getippt. Wer per QR-Code vom iPad kommt, tippt „🔔 Ton einschalten“. Beim iPhone ist der Ton stumm, wenn der Stummschalter an ist.`,
      },
      {
        id: 'monitor',
        title: 'Abholmonitor',
        sections: ['monitor'],
        covers: ['monitor', 'monitorShowNames', 'monitorReadyMinutes'],
        text: `Der Monitor zeigt die Nummern „In Zubereitung“ und „Abholbereit“, auf Wunsch mit Rufnamen.

- Farben, Headergrafik, Überschriften und Fußzeile stellst du unter „Abholmonitor gestalten“ ein, mit Live-Vorschau.
- Bei einer Pause und in exklusiven Zeitfenstern erscheint ein Hinweis.
- Ein Spenden-QR-Code kann in der Fußzeile stehen (Bereich „Freiwillige Spende“).
- Vollbild: einmal auf den Bildschirm tippen bzw. klicken.

## Ohne Monitor
Die Abholung geht auch ohne Monitor: Handys melden „abholbereit“ mit Signalton (auch iPad-Bestellungen über den QR-Code „Bestellung am Handy verfolgen“), und mit dem einfachen Ablauf an der Bar ruft das Team Nummer oder Rufnamen aus.`,
      },
      {
        id: 'spende',
        title: 'Freiwillige Spende',
        sections: ['donation'],
        covers: ['donation'],
        text: `Nach der Bestellung sehen Gäste, wie sie die Vereinsarbeit unterstützen können. Die Spende ist freiwillig, die App erfährt nichts über Spendenzahlungen. Eingeschaltet wird die Spende unter „Grunddaten“ (oder hier im Bereich).

- **Text** steht unter Gratis-Bestellungen (Standard: „Dein Drink ist und bleibt kostenlos …“). **Text nach einem Kauf** (nur mit kostenpflichtigen Artikeln) steht stattdessen, wenn die Bestellung etwas kostet (Preis oder Pfand), Standard: „Danke für deinen Einkauf! …“. Dort also nicht „kostenlos“ schreiben.
- Auf dem Abholmonitor ersetzt die App den Standardtext „… der Drink bleibt kostenlos“ durch „Ganz freiwillig.“, sobald es Artikel mit Preis oder Pfand gibt. Ein eigener Monitortext bleibt unverändert.

- **GiroCode:** QR-Code für die Banking-App mit Empfänger, IBAN und Verwendungszweck. Am Handy stehen die Bankdaten zum Kopieren.
- **PayPal-Link** und **SumUp-Link:** öffnen die Seite des Anbieters.
- **SumUp-Link anlegen:** im SumUp-Dashboard (me.sumup.com) unter **Zahlungslinks → Zahlungslink erstellen**. Bei „Zahlungsmethode“ **Offener Betrag** wählen: Dann gibt die spendende Person den Betrag selbst ein, und der Link ist automatisch wiederverwendbar (ein Link für alle Spenden, ohne Steuersatz). Beschreibung z. B. „Spende Cocktailbar“, unter „Weitere Link-Optionen“ Ablaufdatum und Trinkgeld aus lassen. Den Link (pay.sumup.com/r/s/…) unter „Wiederverwendbare Links“ kopieren und hier eintragen. Das Geld geht auf das SumUp-Konto, in dem der Link angelegt wurde.
- Gezählt werden nur Aufrufe der Links vom Handy (Auswertung).`,
      },
      {
        id: 'artikel',
        title: 'Snacks, Warenkorb, Preise und Bezahlung',
        sections: [],
        covers: ['stations', 'currency', 'maxItemsPerOrder', 'maxDrinksPerOrder', 'payment'],
        text: `Neben kostenlosen Drinks kann die Karte auch Snacks und kostenpflichtige Artikel führen. Bezahlt wird **nur mit Karte**, am gekoppelten SumUp-Terminal oder an einem anderen Kartengerät. Die App nimmt kein Bargeld an (siehe „Nur Kartenzahlung“ unten).

Preise, Verkäufer und Bezahlung erscheinen erst, wenn unter „Grunddaten“ **Auch kostenpflichtige Artikel** eingeschaltet ist, Stationen erst mit **Mehrere Ausgabestationen**. Ist „kostenpflichtig“ aus, gelten alle Artikel als kostenlos, auch wenn früher ein Preis eingetragen war; sie brauchen dann einen Sponsor.

## Snacks und Warenkorb
- Unter „Drinks & Kategorien“ bei **Art** „Snack“ wählen. Snacks bekommen auf der Karte ein eigenes Symbol und eigene Sponsortexte (unter „Texte“, sobald es einen Snack gibt). Am besten eine Kategorie „Snacks“ anlegen.
- **Artikel pro Bestellung** ab 2: Gäste legen am iPad und Handy mehrere Artikel in einen **Warenkorb** und bestellen alles mit einer Nummer. Unten erscheint eine Leiste „Weiter zur Bestellung“, dort lässt sich jeder Artikel wieder entfernen.
- **davon höchstens Drinks** (Standard 1): So bleibt es bei einem Drink pro Gast, der Rest sind Snacks. Bevorzugte Gruppen haben ihre eigene Drink-Zahl, Snacks wie alle.
- Mit 1 Artikel pro Bestellung bleibt alles wie bisher: ein Drink, direkt bestellen.
- An der Bar stehen alle Artikel auf einer Karte („Artikel 1 von 2“). Mit mehreren Stationen sieht jede Station ihre Artikel.

## Felder pro Artikel (unter „Drinks & Kategorien“)
- **Art:** Getränk, Snack, Speise oder Fanartikel. Beim Wählen setzt die App den üblichen Steuersatz, wenn noch keiner gewählt ist: Getränke und Fanartikel 19 %, Snacks und Speisen 7 % (Stand 2026, mit der Steuerberatung abstimmen). Fanartikel haben statt Zutaten optionale Details (z. B. Material, Größen) und keine Allergene.
- **Allergene:** Bei Snacks und Speisen Pflicht (LMIV). Die angekreuzten Allergene sehen Gäste mit Namen auf der Karte und im Artikel. Ohne Allergene bei „Hinweise zu Allergenen“ „keine“ eintragen, sonst warnt die Prüfung.
- **Zusatzstoff-Hinweise:** z. B. Chinin bei Tonic, Farbstoff bei Blue Curaçao, Koffein bei Cola. Gäste sehen „chininhaltig“, „mit Farbstoff“ usw. unter den Allergenen. Kommen mit dem Veranstaltungspaket aus der Planung oder werden hier angekreuzt.
- Gäste sehen bei Artikeln ohne Drink keine Drink-Wörter: Der Knopf heißt „Auswählen“ und „Jetzt bestellen“, am Handy steht „Deine Bestellung ist abholbereit“. Nur reine Drink-Bestellungen heißen „Drink bestellen“ und „Dein Drink“.
- Für Fanartikel und Speisen am besten eigene Kategorien anlegen (z. B. „Essen“, „Fanartikel“), damit Gäste sie oben als Reiter finden. Sponsortexte für alles außer Getränken stehen unter „Texte“.
- **Preis** in Euro, leer = kostenlos. Kostenpflichtige Artikel brauchen einen **Verkäufer** (die Organisation, die einnimmt) und werden nicht gesponsert, außer bei der Sponsorregel „pro Drink“.
- **Menge für die Preisangabe**, z. B. „0,3 l“ oder „1 Stück“. Gäste sehen sie neben dem Preis. Bei Getränken mit Preis meldet die Prüfung, wenn sie fehlt.
- **Pfand in € je Stück**, z. B. Becherpfand. Geht auch bei gesponserten Drinks: Der Drink bleibt kostenlos, nur das Pfand wird bezahlt. Gäste sehen „zzgl. 2,00 € Pfand“ bzw. „2,00 € Pfand“. Artikel mit Pfand brauchen einen **Verkäufer**. Das Pfand hat denselben Steuersatz wie der Artikel (ohne Satz den üblichen der Art).
- **Barcode** (freiwillig), z. B. die EAN vom Etikett eines Fanartikels. Jeder Code darf nur einmal vorkommen.
- **MwSt.-Satz** (für den Umsatz-Export, die Prüfung meldet fehlende Sätze), **Station** (z. B. Bar oder Snacktheke), **höchstens pro Bestellung**, **Anfangsbestand** (wird beim Duplizieren wieder eingesetzt) und **Allergene** (die 14 Hauptallergene).

## Stationen, Mengen und Bezahlung
- **Stationen:** wo Artikel zubereitet bzw. ausgegeben werden. Ab zwei Stationen gibt es an der Bar einen Stationsfilter.
- **Artikel pro Bestellung:** wie viele Artikel Gäste ohne bevorzugte Gruppe auf einmal bestellen dürfen (1 bis 10).
- **Bezahlung:** „Karte an eigenem Gerät, an der Bar bestätigen“ oder SumUp-Kartenterminal (Solo, siehe unten), mit SumUp optional zusätzlich **Bezahlen am Handy** (siehe unten). Zeitpunkt: vor der Zubereitung oder bei der Ausgabe. Mit „vor der Zubereitung“ lässt sich eine unbezahlte Bestellung nicht weiterschalten.
- **Pfand spenden** (Standard aus): Gäste dürfen ihr Pfand dem Stand überlassen, statt es zurückzubekommen. Näheres unter „♻️ Pfand zurück“.
- **Währung** ist Euro.

## Kartenzahlung mit SumUp Solo
- Der SumUp-Zugang wird beim Start des Servers gesetzt (SUMUP_API_KEY und SUMUP_MERCHANT_CODE, oder SUMUP_ACCOUNTS je Verkäufer), nie in der Administration. Anleitung: docs/SUMUP.md.
- Terminal koppeln: Am Solo Menü → Verbindungen → API → Verbinden, den Code unter „Kartenterminals (SumUp Solo)“ eintragen. Jedes Terminal kassiert für einen Verkäufer (oder alle) und optional eine Station. Einfacher geht es mit der **🛠 Terminal-Hilfe** (siehe „Terminal-Hilfe und Zugangsdaten“), auch direkt an der Bar.
- **Mehrere Terminals:** Die Bar zeigt je passendem Terminal einen Knopf mit seinem Namen (am besten nummerieren, z. B. „Solo 1“, „Solo 2“). Läuft an einem Terminal gerade eine Zahlung, ist sein Knopf gestrichelt und zeigt „belegt (A-012)“ mit der Bestellung, die dort gerade zahlt. Er bleibt antippbar; ist das Terminal wirklich noch beschäftigt, lehnt SumUp ab und die Bar sagt das. Bis zu 20 Terminals je Veranstaltung. Unter „Verfügbarkeit“ → **Kartenterminal an diesem Gerät** merkt sich ein Bar-iPad „sein“ Terminal; dann erscheint dort nur dessen Knopf (passt es nicht zum Verkäufer der Bestellung, wieder alle passenden). Zum Testen lassen sich in der Sandbox mehrere virtuelle Solos koppeln.
- **Virtuelles Solo (Sandbox):** ist nur „online“, solange virtual-solo.sumup.com in einem Browser offen ist. Sonst meldet die Bar „Das Terminal ist offline“.
- An der Bar: **💳 Karte am Terminal**, der Betrag erscheint auf dem Solo. Nach der Zahlung steht die Bestellung von selbst auf „bezahlt“. In SumUp steht bei jeder Zahlung die Bestellnummer mit den Artikeln und Preisen. Abgelehnt oder ohne Karte nach 2,5 Minuten: „fehlgeschlagen“, neu starten oder an einem anderen Kartengerät kassieren und **Karte anderes Gerät** tippen.
- Server und Terminal brauchen Internet. Ohne Internet kassiert die Bar an einem anderen Kartengerät (z. B. SumUp-App) und tippt **Karte anderes Gerät**.
- **Artikel verschiedener Verkäufer in einer Bestellung** (z. B. an der Theke): Kassieren alle Verkäufer über ein gemeinsames SumUp-Konto (SUMUP_API_KEY), geht das am Terminal ohne festen Verkäufer („alle Verkäufer“). Haben Verkäufer eigene Konten (SUMUP_ACCOUNTS), zeigt die Bar den Hinweis, je Verkäufer am eigenen Kartengerät zu kassieren und dann **Karte anderes Gerät** zu tippen.

## Bezahlen am Handy (SumUp-Bezahlseite)
- **Bezahlen am Handy** (unter „Stationen, Mengen und Bezahlung“, nur mit SumUp-Kartenterminal, Standard aus): Gäste dürfen zusätzlich am eigenen Handy bezahlen. Die Theke mit dem Terminal bleibt immer möglich.
- **Am iPad** zeigt die Bestätigung einen QR-Code **📱 Mit dem Handy bezahlen**. Der Gast scannt ihn und bezahlt auf der Seite von SumUp mit Apple Pay, Google Pay oder Karte (mit Karte meist mit Bestätigung in der Banking-App). **Am eigenen Handy** heißt der Knopf im Warenkorb **Zahlungspflichtig bestellen**, danach **📱 Jetzt am Handy bezahlen**. Nach der Zahlung führt die Erfolgsseite zurück zur Bestellung, wenn das Handy die App erreicht (Stand-WLAN oder öffentliche Adresse).
- **Was der Stand braucht:** Internet am Server (wie fürs Terminal). Keine eigene Domain, kein https: Die Bezahlseite liegt bei SumUp, das Handy erreicht sie über sein eigenes Netz. Ohne Internet am Stand gibt es keinen QR-Code, Gäste zahlen an der Theke.
- **An der Bar** steht nach der Zahlung von selbst „bezahlt“ mit **📱 am Handy bezahlt**. Solange eine Bezahlseite offen ist, steht darunter ein Hinweis. Kassiert die Theke selbst (Terminal, „Karte anderes Gerät“ oder „Erlassen“), schließt die App die Bezahlseite. Hat der Gast schon am Handy bezahlt, startet das Terminal nicht, die Bestellung ist dann einfach bezahlt.
- **Doppelt bezahlt:** Ließ sich die Bezahlseite nicht schließen (z. B. kein Internet) und der Gast bezahlt trotzdem, zeigt die Bar in Rot **Zusätzlich am Handy bezahlt** mit Betrag und SumUp-Code. Diesen Betrag im SumUp-Konto erstatten.
- **Pfand** geht wie beim Terminal über **Auf die Karte erstatten (SumUp)** zurück auf das Zahlmittel vom Handy.
- **Gebühren:** SumUp nimmt für Onlinezahlungen 2,5 % statt 1,39 % am Terminal (Stand Dezember 2026), auch auf das Pfand; bei einer Erstattung gibt SumUp die Gebühr nicht zurück.
- Eine Bezahlseite gilt 30 Minuten. Bestellungen mit Artikeln mehrerer Verkäufer mit eigenen SumUp-Konten werden an der Theke bezahlt. Technik und Probe in der Sandbox: docs/SUMUP.md.

## An der Bar
Ist die Bezahlung eingeschaltet, zeigt jede kostenpflichtige Bestellung Betrag und Zahlstatus:
- **💳 Karte bezahlt** (bzw. **Karte anderes Gerät** neben dem SumUp-Terminal, mit kurzer Rückfrage „Ja, bezahlt“): Der Gast hat an einem Kartengerät bezahlt. Kein Bargeld annehmen. Mit Pfand sagt die Rückfrage dazu: Die Rückgabe wird weiter der Bestellung zugeordnet, das Pfand aber nicht aus der App erstattet, sondern am selben Kartengerät, dann in der Bar festhalten.
- **Gäste** sehen im Warenkorb und auf der Bestätigung, dass an der Theke am Kartenterminal bezahlt wird. Mit **Bezahlen am Handy** steht dort zusätzlich der Weg zur Bezahlseite (siehe oben).
- **Ausgegeben** ist ausgegraut („Erst bezahlen lassen“), solange eine Bestellung mit Preis noch nicht bezahlt ist.
- **Erlassen:** Der Gast bekommt den Artikel gratis, z. B. ohne Karte. Das ist kein Umsatz.
- **Geld erstattet? Festhalten …:** Erst das Geld im SumUp-Konto (bei SumUp-Terminal-Zahlungen unter Transaktionen → Erstatten) oder am Kartengerät zurückbuchen, dann hier mit eigenem Grund festhalten. Die App bucht dabei selbst nichts zurück, nur das Pfand geht per Knopf über SumUp. Mit dem SumUp-Terminal bezahlte Bestellungen lassen sich nicht „zurück auf offen“ setzen. Eine erfasste Erstattung bleibt bestehen, auch wenn SumUp die Zahlung danach noch einmal meldet.
- **♻️ Pfand zurück:** Pfand gibt es nur gegen Beleg oder Bestellnummer zurück, und zwar **auf die Karte der Bestellung, nie bar**. Den Beleg-QR oder die Nummer ins Feld „🔎 Scannen oder Nr.“ oben scannen oder tippen, Stückzahl wählen. Mit dem SumUp-Terminal bezahlt: **Auf die Karte erstatten (SumUp)** bucht den Betrag über SumUp zurück. Sonst oder wenn SumUp ablehnt: erst im SumUp-Konto bzw. am Kartengerät erstatten, dann **Am Kartengerät erstattet**. Bringt der Gast nur einen Teil der Becher, die kleinere Stückzahl wählen; der Rest bleibt offen und geht später mit demselben Code zurück.
- **Pfand-QR am Handy:** Gäste, die am Handy bestellt haben oder ihre iPad-Bestellung am Handy verfolgen, sehen nach dem Bezahlen den Pfand-QR auf der Bestellseite und dauerhaft oben den Knopf **♻️ Pfand zurückholen**. Diesen Code scannt die Bar. Nach der Rückgabe steht dort „✓ zurückgegeben“ mit Uhrzeit, Betrag und Link zum Beleg: Das ist der Nachweis des Gastes, falls die Gutschrift ausbleibt. Die Gutschrift auf der Karte kann einige Tage dauern.
- **Gast ohne Handy und ohne Nummer:** oben **♻️ Pfand** tippen. Die Liste zeigt alle bezahlten Bestellungen, für die noch Becher fehlen; nach Rufname oder Nummer suchen, Bestellung antippen. Ohne passende Bestellung: kein Geld zurück (sonst wäre Bargeld im Spiel).
- **♻️ Becher getauscht:** Bringt ein Gast einen Becher zurück und bestellt neu, an der offenen Zahlung der neuen Bestellung **♻️ Becher getauscht** tippen und die Zahl der abgegebenen Becher wählen. Dafür entfällt das neue Pfand; ist sonst nichts zu zahlen, braucht die Bestellung keine Kartenzahlung. Das Pfand der früheren Bestellung bleibt offen und gilt für den neuen Becher. Geht nur vor dem Bezahlen; bis dahin lässt sich der Tausch mit „0“ zurücknehmen. Nur tippen, wenn der Becher wirklich abgegeben wurde.
- **Selbstbedienung:** Nach der Ausgabe kann der Gast am Handy **🙋 Rückgabe anmelden** tippen und die Becher an die Rückgabe stellen. Oben in der Bar steht dann „♻️ Pfand · 1 angemeldet“. Antippen, Becher zählen, die Anmeldung in der Liste antippen (steht ganz oben, Stückzahl ist vorgewählt) und erstatten. Erstattet wird nie ohne diese Bestätigung.
- **Schlange der Anmeldungen:** Angemeldete Rückgaben stehen als gelber Kasten oben in der Bar, die neueste zuerst, mit Wartezeit. Nach 15 Minuten läuft eine Anmeldung von selbst ab (das Pfand bleibt offen, der Gast kann neu anmelden), damit falsch getippte nicht im Weg stehen. Becher an der Rückgabe zählen und **✓ Becher da, erstatten** tippen. Stimmt die Zahl nicht: **Andere Zahl**. Steht kein Becher da: **Keine Becher da**, die Anmeldung verschwindet und das Pfand bleibt offen. Ist der Ton an, piept die Bar bei jeder neuen Anmeldung.
- **💚 Pfand spenden:** Ist unter „Stationen, Mengen und Bezahlung“ **Pfand spenden** eingeschaltet, können Gäste nach der Ausgabe am Handy ihr Pfand dem Stand überlassen; an der Bar gibt es dafür **💚 Gast spendet das Pfand**. Es wird nichts erstattet, das Pfand bleibt Umsatz des Verkäufers und steht so auf dem Beleg. Eine Spendenquittung gibt es dafür nicht.
- Der aktuelle Ablauf mit Sonderfällen, Testfällen und offenen Fragen steht in docs/PFAND.md. Er ist ein Arbeitsstand und wird mit den Erfahrungen am Stand weiterentwickelt.
- Tippen zwei Geräte gleichzeitig auf die Rückgabe derselben Bestellung, erstattet nur eines; das andere zeigt einen Hinweis.
- **Rückgabe vermerken, Erstattung später:** Antwortet SumUp nicht oder lehnt gerade ab, geht der Betrieb weiter: Der Becher ist als zurückgegeben vermerkt, das Fenster schließt, oben steht „♻️ Pfand · 1 später prüfen“. Bei Andrang geht das auch von Hand mit **Rückgabe vermerken, später erstatten**. Wenn Zeit ist: **♻️ Pfand** öffnen, die Bestellungen mit 🕓 stehen oben. Dort **Jetzt auf die Karte erstatten (SumUp)** oder **Am Kartengerät erstattet** tippen. Hatte SumUp nicht geantwortet, vorher im SumUp-Konto unter Transaktionen nachsehen und festhalten: **Steht bei SumUp: erstattet** oder **Steht nicht dort**. So wird nichts doppelt erstattet. Vor dem Schließen der Veranstaltung die Liste einmal leeren.
- **Abschluss:** In der Administration unter „Übersicht & Öffnen“ zeigt der Kasten **♻️ Pfand**, wie viele Becher verkauft, erstattet, gespendet und noch draußen sind, und listet die Bestellungen, bei denen die Erstattung noch aussteht. „Veranstaltung beenden“ warnt, solange dort etwas offen ist, und beendet erst nach einem weiteren Tipp.
- **Späte Rückgaben:** Kommt ein Becher erst nach dem Ende zurück, unter **♻️ Pfand** nach Rufname oder Nummer suchen oder den Beleg scannen. Die Suche findet auch Bestellungen aus beendeten Veranstaltungen und zeigt dazu „beendet: Name der Veranstaltung“. Nach der Löschfrist sind Rufnamen gelöscht, dann hilft die Nummer oder der Beleg.
- **Rückgabe-Modus:** Ist nach einer Rückgabe nichts mehr offen, schließt das Fenster von selbst und das Scanfeld ist wieder bereit. Sind mehrere Becher draußen, die Stückzahl ausdrücklich wählen. Das Scanfeld erkennt den Beleg-QR und auch den QR „Bestellung am Handy verfolgen“ vom iPad (zum Beispiel als Foto).
- **Becher getauscht** braucht bei einem Becher nur einen Tipp, bei mehreren einen Tipp auf die Zahl. Ändern lässt es sich nur, solange keine Zahlung am Terminal läuft und die Bestellung noch nicht ausgegeben ist. Nach einem Abbruch am Terminal kurz warten, bis SumUp den Abbruch gemeldet hat.
- **🧾 Beleg:** Bezahlte Bestellungen haben einen Beleg mit Verkäufer, Anschrift, Artikeln, Steuersätzen und SumUp-Transaktion. Am Handy erscheint „Beleg ansehen“, an der Bar zeigt **Beleg-QR zeigen** einen Code zum Scannen. Der Beleg ist freiwillig und braucht keine TSE, weil die App kein Bargeld annimmt. Auf dem Beleg steht die Anschrift aus „Organisationen“; die Prüfung meldet, wenn sie bei einem Verkäufer fehlt.
- **Barcode-Scanner:** Ein USB- oder Bluetooth-Scanner tippt wie eine Tastatur. Ins Feld „🔎 Scannen oder Nr.“ gescannt, öffnet ein Artikel-Barcode die **Thekenbestellung** mit dem Artikel; weitere Scans im Feld „Barcode scannen“ der Thekenbestellung legen weitere Artikel dazu. Ein Beleg-QR (braucht einen 2D-Scanner) oder eine Bestellnummer öffnet die Bestellung. An der Theke gehen bis zu 10 Artikel in eine Bestellung, die Grenze für Drinks gilt weiter.
- **Storno** einer bezahlten Bestellung braucht einen Grund. Die Zahlung bleibt dabei stehen; Geld zurück heißt zusätzlich „Geld erstattet? Festhalten …“. Storniert die Bar eine Bestellung, geht der Bestand wieder hoch. Kommt die Kartenzahlung erst nach dem Storno an (z. B. Karte schon aufgelegt), zeigt die Karte „Storniert, aber bezahlt“: Geld zurückbuchen und festhalten.
- Alkoholische Drinks tragen an der Bar die Marke **ab 18**. Im Zweifel Ausweis zeigen lassen.

## Nur Kartenzahlung und Pflichten beim Verkauf
- **Warum kein Bargeld?** Erfasst ein elektronisches System auch Barzahlungen, ist es eine Kasse und braucht eine zertifizierte TSE, Belege und eine Meldung ans Finanzamt (§ 146a AO, Kassensicherungsverordnung). Ein System nur für Kartenzahlung, getrennt von jeder Bargeldkasse, braucht das laut Bundesfinanzministerium nicht. Bargeld deshalb nie über die App führen.
- **Gäste sehen** über der Karte „Bezahlung nur mit Karte oder Handy, kein Bargeld“, Preise mit Menge und, wenn es alkoholische Drinks gibt, „nur ab 18 Jahren“.
- **Aufbewahrung:** Jeder Verkauf bleibt mit Artikel, Preis, Steuersatz, Zahlart und SumUp-Transaktionscode gespeichert. Veranstaltungen mit bezahlten Verkäufen lassen sich nicht löschen. Die Datenschutz-Löschung entfernt nur Rufnamen und Kennungen.
- Das ist keine Rechtsberatung. Vor dem ersten Verkauf mit der Steuerberatung beider Verkäufer abstimmen.

## Auswertung
Zusätzlich Anzahl Snacks und Einnahmen pro Verkäufer (bezahlt und offen). Für die Buchhaltung gibt es unter „Auswertung & Export“ zwei Dateien:
- **Umsätze je Position:** eine Zeile je verkauftem Artikel mit Datum, Uhrzeit, Bestellnummer, Verkäufer, Menge, Einzelpreis, Steuersatz, Brutto, Netto, Umsatzsteuer, Zahlart, SumUp-Transaktionscode und -ID (zum Abgleich mit dem SumUp-Konto), Erstattung und Storno. Ohne Testbestellungen, Rufnamen und erlassene Artikel.
- **Umsatzsummen je Verkäufer:** Summen je Verkäufer und Steuersatz, Erstattetes getrennt.
Pfand steht als eigene Zeile „Pfand …“, jede Pfandrückgabe als negative Zeile am Tag der Rückgabe. Dazu gibt es je Verkäufer eine **DATEV-Datei** (siehe „Auswertung und Export“).
Beide Dateien nach jeder Veranstaltung an die Buchhaltung beider Verkäufer geben. Dort werden sie 10 Jahre aufbewahrt.`,
      },
      {
        id: 'maschine',
        title: 'Cocktailmaschine und Zutatenbestand',
        sections: ['machine'],
        covers: ['machine'],
        text: `Mit dem Schalter **Cocktailmaschine und Zutatenbestand** in den Grunddaten erscheint der Bereich „Maschine & Zutaten“. Er bereitet die Anbindung einer CocktailBerry-Maschine vor und funktioniert auch ohne Maschine: Bestand pro Zutat, Größe und Stärke für Gäste und die Rangliste.

## Anbindung
- **Keine Maschine:** Die Bar mixt von Hand. Die Bar zeigt dann keine Maschinenanzeige (früher stand dort „offline“), nur Bestandswarnungen.
- **Nachgebaute Maschine:** Ein Simulator im Server mixt jeden Auftrag in einigen Sekunden. Damit lassen sich Warteschlange, Glaserkennung und Fehler am Stand üben. An der Bar gibt es Knöpfe „Glas wegnehmen“, „Ausfall“ und „Nächster Drink scheitert“.
- **CocktailBerry-Addon:** Ein kleines Programm auf der Maschine holt Aufträge hier ab und meldet den Fortschritt. Es braucht den Schlüssel MACHINE_TOKEN (Einrichtung in docs/MASCHINE.md).
- **Direkt:** Die App spricht die Schnittstelle der Maschine an (Adresse eintragen, Passwort als COCKTAILBERRY_PASSWORD). Noch nicht mit echter Maschine geprüft.

## Warteschlange
Die App schickt immer nur einen Drink an die Maschine, bevorzugte Gruppen zuerst. Ist der Drink fertig, wird die Bestellung automatisch „abholbereit“ (abschaltbar). Mit **Glaserkennung** wartet die Maschine, bis ein Glas steht. An der Bar zeigt jede Position den Stand: wartet, mixt mit Prozent, fertig oder Fehler. Bei einem Fehler: **Nochmal an Maschine** oder **Von Hand mixen**. Pro Drink lässt sich im Drink-Editor abschalten, dass die Maschine ihn mixt.

## Größe, Stärke, ohne Alkohol
Gäste wählen am iPad und Handy Größe und Stärke, wenn mehr als ein Eintrag angelegt ist. Menge 0 heißt „wie im Rezept“. Der Alkoholfaktor ändert nur die alkoholischen Zutaten, danach wird auf die Menge aufgefüllt. „Ohne Alkohol“ gibt es nur bei Drinks, die auch alkoholfreie Zutaten haben. Die Bar sieht die Wahl fett unter dem Drinknamen.

## Zutatenbestand
- Verfügbar ist ein Drink, solange der **Gesamtbestand** reicht: volle Flaschen im Lager, angebrochene an der Bar und die Flasche in der Maschine. Die Flasche in der Maschine allein macht nichts „ausverkauft“.
- Jede Bestellung bucht nach Rezept ab (Maschinen-Drinks zuerst aus der Maschinenflasche), ein Storno gibt zurück. Testbestellungen buchen nichts ab.
- **Zutaten aus Rezepten übernehmen** legt für jede Zutat eine Zeile an. Zutaten ohne Menge zählen in Portionen.
- Hinweise an der Bar: **Flasche wechseln**, wenn die Maschinenflasche nur noch für wenige Drinks reicht, **wird knapp**, wenn der Gesamtbestand knapp wird, und **leer**. Mit **Flasche gewechselt** wandert der Rest der alten Flasche zu „angebrochen“ und eine volle aus dem Lager in die Maschine. **+1** trägt Nachschub ein.
- Ohne Einträge im Bestand sind alle Drinks unbegrenzt verfügbar.

## Rangliste und Bezahlung
- **Rangliste:** Der Abholmonitor zeigt, wessen gesponserte Drinks am häufigsten bestellt wurden (Zeitraum einstellbar, 0 = ganze Veranstaltung).
- **Wer kassiert?** CocktailBerry kann selbst kassieren (NFC-Guthaben, SumUp). Damit niemand doppelt zahlt, darf nur eine Stelle kassieren. Die Prüfung vor dem Öffnen meldet, wenn beide eingeschaltet sind.`,
      },
      {
        id: 'planung',
        title: 'Planung: Rezepte und Kalkulation',
        sections: ['planung'],
        covers: [],
        text: `Die **📦 Planung** ist ein **eigenes Programm** mit eigener Datenbank, getrennt vom Veranstaltungsserver. Sie sammelt Rezepte für Drinks und Zukaufware wie Snacks, Speisen und Fanartikel mit Zutatenpreisen und Kalkulation, für alle Veranstaltungen. Eine Veranstaltung bekommt Rezepte nur als **Datei** (Veranstaltungspaket) und hält danach eine eigene **Kopie** mit festem **Wareneinsatz**. Sie rechnet nie selbst mit Zutatenpreisen.

## Starten
- Zuerst den **Veranstaltungsserver beenden** (Fenster schließen). Planung und Veranstaltungsserver laufen nie gleichzeitig; das zweite Programm startet nicht und sagt, welches zuerst zu beenden ist.
- Windows: **planung.bat** doppelklicken. macOS/Linux: \`./planung.sh\`. Dann im Browser **http://127.0.0.1:8090/** öffnen. Die Planung ist nur auf diesem Rechner erreichbar und braucht kein Passwort.
- Daten: \`data/planung/planung.sqlite\`, Sicherungen in \`data/planung/backups/\`.

## Rezept anlegen
- **+ Neues Rezept**, Name, Art und Steuersatz wählen. Der **Steuersatz** wird nach Art vorgeschlagen (Getränke und Fanartikel 19 %, Snacks und Speisen 7 %) und ist je Rezept änderbar, z. B. 7 % für ein Milchmischgetränk zum Mitnehmen. Auch Wasser und Saft sind am Stand 19 %.
- **Kategorie** und **Verkäufer** stehen als Name im Rezept. Beim Import in eine Veranstaltung ordnet die App die gleichnamige Kategorie bzw. Organisation (Kurzname oder Name) zu; eine fehlende Kategorie wird angelegt.
- **Preis, Pfand, Startbestand, Höchstens pro Bestellung** sind nur Vorschläge für neue Artikel einer Veranstaltung.
- Nicht mehr gebrauchte Rezepte **archivieren** oder löschen. Veranstaltungen, die ein Rezept schon importiert haben, behalten ihre Kopie.

## Zutaten und Einkaufspreise
- Jede Zutat hat eine **Grundeinheit**: ml, g oder Stück. Gebinde, Portionen und Rezeptzeilen rechnet die Planung darin; cl und l passen zu ml, kg zu g.
- **Eigene Portionen** für Dinge, die man nicht abmisst, z. B. „Sprühstoß“ oder „Dash“: einmal festlegen, wie viel ml das ist. Ausmessen mit einer Waage (0,01 g genau): Zerstäuber wiegen, 20 Mal sprühen, wieder wiegen, Differenz durch 20; Bitter wiegt etwa 1 g je ml.
- **Einkaufsquellen**: beliebig viele je Zutat, mit Händler, Gebinde, Preis, Link, Stand und Notiz.
- **Kalkulationspreis**: entweder eine Quelle wählen („Kalk.“), dann rechnet die Kalkulation mit deren Preis und folgt späteren Preisänderungen dieser Quelle, oder **Preis von Hand** (Gebinde und Preis) einmal festlegen.
- Rezeptzutaten ohne Eintrag in der Liste zeigt die Seite oben an; **anlegen** legt sie leer an.
- **Allergene, Zusatzstoff-Hinweise und Alkohol in % vol** einmal an der Zutat eintragen, vom Etikett: z. B. Tonic → Chinin, Blue Curaçao → Farbstoff, Sahnelikör → Milch, Gin 40 % vol, Saft 0 % vol. Jedes Rezept mit dieser Zutat zeigt es dann den Gästen.
- **Material** (Gläser, Becher, Strohhalme, Servietten) pflegst du wie Zutaten, mit Quellen und Preis: **+ Neues Material** (Grundeinheit Stück). Gefäße haben zusätzlich **Füllmenge** und **Mehrweg**. Im Rezept unter „Glas oder Becher“ das Gefäß wählen: Es zählt mit 1 Stück in den Wareneinsatz, Mehrweg zählt nicht. Enthält das Rezept mehr, als das Gefäß fasst, zeigt die Kalkulation einen Hinweis. Strohhalm und Co. kannst du als Rezeptzeile mit „1 Stück“ eintragen.

## Eis, Zubereitung und Werkzeug
- **Eis** als Material mit Grundeinheit **g** anlegen (z. B. „Crushed Ice“, „Eiswürfel“), mit Einkaufspreis je Sack. Einmal wiegen, wie viel in Glas oder Shaker passt, und als Portion eintragen, z. B. „Schaufel = 180 g“ oder „Glas voll = 150 g“.
- Im Rezept unter **Eis** zwei Zeilen: **Im Glas** (bleibt im Getränk) und **Zum Shaken oder Rühren** (wird danach weggeworfen). Beide zählen in den Wareneinsatz und später in den Einkauf. Eis im Glas zählt bei der Füllmenge des Bechers mit (etwa 1,1 ml je g); passt nicht alles hinein, zeigt die Kalkulation einen Hinweis.
- Eis erscheint nie bei den Gästen, nur an der Bar: Im Paket steht es hinter den Mengen, z. B. „Eis im Glas: 1 Schaufel Crushed Ice (ca. 180 g)“.
- **Zubereitung** (Im Glas bauen, Shaken, Rühren, Blenden, Cocktailmaschine) und **Werkzeug** stehen an der Bar vor den Arbeitsschritten. Shaken, Rühren und Blenden verdünnen durch Schmelzwasser (Richtwerte 25 %, 20 %, 30 %); das geht in den geschätzten Alkoholgehalt ein. Die **Zubereitungszeit** ist für die spätere Planung von Durchsatz und Personal.

## Was Gäste sehen
Unter der Kalkulation steht **Für Gäste (geht so ins Paket)**:
- **Zutaten:** die Liste von Hand, sonst ein Vorschlag aus den Rezeptzeilen. Je Zeile „Gästen zeigen“ ja/nein, z. B. nein für Zuckersirup. Eis, Gefäß und Material stehen nie darin. **Vorschlag übernehmen** füllt „Zutaten für Gäste“ zum Weiterbearbeiten.
- **Allergene** und **Hinweise** (z. B. „chininhaltig“, „mit Farbstoff“): die der Zutaten plus die von Hand angekreuzten. Offen ausgeschenkte Getränke brauchen diese Hinweise vor dem Kauf; im Zweifel mit der Lebensmittelüberwachung abstimmen.
- **Alkohol:** geschätzt aus % vol der Zutaten und Schmelzwasser. Ist kein Alkoholhinweis von Hand eingetragen, kommt „ca. 7,5 % vol“ als Hinweis ins Paket. Ist das Rezept als alkoholfrei markiert, enthält aber Alkohol, steht eine Warnung da.

## Preise aus CSV importieren
Für recherchierte Preise, z. B. eine Liste, die Claude im Projekt zusammenstellt. Kopfzeile \`Zutat;Händler;Gebinde;Einheit;Preis;Link;Datum;Notiz\` (Pflicht: Zutat, Gebinde, Preis; optional Art = Zutat oder Material; Trenner Semikolon, Komma oder Tab), eine Zeile je Angebot, z. B. \`Weißer Rum;Metro;0,7;l;14,99;https://…;13.12.2026;\`.
- Erst kommt eine **Vorschau** je Zeile: neue Quelle, Preis aktualisiert, unverändert oder Fehler (z. B. Einheit passt nicht zur Zutat). Fehlerzeilen werden übersprungen.
- Gleicher Händler mit gleichem Gebinde aktualisiert die vorhandene Quelle; sonst kommt eine neue dazu.
- Unbekannte Zutaten werden angelegt (Grundeinheit aus der Spalte Einheit, sonst aus der Auswahl neben dem Knopf); ihre erste Quelle wird Kalkulationspreis.
- Die Planung selbst geht nicht ins Internet; sie liest nur die Datei.

## Kalkulation
- **Rezeptzeilen** mit Zutat, Menge und Einheit, z. B. „4 cl Weißer Rum“, „2 Sprühstoß Angostura“, „0,5 Stück Limette“, „10 g Zucker“. Passt die Einheit nicht zur Zutat (g bei einer Zutat in ml), zeigt die Kalkulation das an. Der Mengentext für die Bar entsteht beim Speichern aus den Zeilen.
- Im Veranstaltungspaket stehen Zeilen in ml als ganze ml (für Bar und Cocktailmaschine); Zeilen in g, Stück oder unter 1 ml kommen als „von Hand“ an.
- Für Zukaufware (Brezel, Shirt) statt Rezeptzeilen den **Einkaufspreis je Stück** eintragen. **Verpackung und Sonstiges** (Becher, Strohhalm, Garnitur) kommt immer dazu.
- Die Planung rechnet **Wareneinsatz**, **Netto** (Preis ohne Umsatzsteuer), **Kartengebühr** (Standard 1,39 %, unter den Zutaten einstellbar), **Deckungsbeitrag** (Netto minus Wareneinsatz minus Gebühr) und die **Wareneinsatzquote** (Wareneinsatz geteilt durch Netto). Mit einer **Ziel-Wareneinsatzquote**, z. B. 25 %, schlägt sie einen Preis vor (auf 10 Cent aufgerundet).

## Veranstaltungspaket: von der Planung in die Veranstaltung
1. In der Planung die Rezepte links **ankreuzen**, optional den Namen der Veranstaltung eintragen, **Paket herunterladen**. Fehlen Zutatenpreise, steht ein Hinweis dabei; das Paket geht trotzdem.
2. Planung beenden, Veranstaltungsserver starten.
3. Administration → Veranstaltung → **Drinks & Kategorien** → **Veranstaltungspaket importieren**, Datei wählen. Die **Vorschau** zeigt neue Artikel, geänderte Felder, geänderte Allergene und Warnungen (z. B. gleicher Name schon als Artikel ohne Planung).
4. **Übernehmen und speichern**. Neue Artikel kommen **ausgeblendet** dazu: Sponsor, Preis und Sichtbarkeit prüfen, dann veröffentlichen.

Regeln:
- Import nur, solange die Veranstaltung ein **Entwurf** ist. Ab der Eröffnung stehen Rezepte, Allergene, Steuersätze und Wareneinsatz fest. Für eine neue Runde die Veranstaltung **duplizieren**; die Kopie ist wieder ein Entwurf.
- Ein späteres Paket aktualisiert nur die Felder der Planung (Name, Beschreibung, Zutaten, Allergene, Alkohol, Bild, Geschichte, Rezept, Maschine, Art, Menge, Steuersatz, Barcode, Wareneinsatz). Preis, Pfand, Verkäufer, Sponsoren, Station, Bestand und Sichtbarkeit gehören der Veranstaltung und bleiben.
- Zuordnung über Kennungen, nie über den Namen. Dasselbe Paket ein zweites Mal ändert nichts.

## Warenkorb: was mitgeht
- Unter **Veranstaltungspaket und Warenkorb** steht für jedes angekreuzte Rezept eine **Stückzahl**. Vorgeschlagen wird, was bei der letzten Veranstaltung verkauft wurde (aus der Verbrauchsdatei), sonst der Startbestand.
- Die Planung rechnet daraus den Bedarf je Zutat, Material und Zukaufware: Rezeptzeilen, Eis im Glas und zum Mixen, 1 Gefäß je Stück (auch Mehrweg-Gläser, die müssen ja mit). Dazu kommt die **Reserve** (Standard 10 %), beim Eis zusätzlich der **Eis-Zuschlag** für Schmelzen in der Kühlbox (Standard 20 %). Dann wird auf **ganze Gebinde** aufgerundet, z. B. „7 × 700 ml“. Ohne Gebindegröße bleibt die Menge.
- Die Tabelle zeigt auch die Einkaufskosten; Mehrweg zählt nicht. Die Prozente gelten erst für diesen Warenkorb, **Prozente als Standard speichern** merkt sie.
- Der Warenkorb kommt mit ins Paket. Ohne Stückzahlen hat das Paket keinen Warenkorb.

## Verbrauch: was übrig blieb
1. Nach der Veranstaltung in deren Administration unter **Auswertung & Export** → **🧺 Warenkorb und Restbestand** die Reste zählen und **Verbrauch für die Planung herunterladen**.
2. In der Planung unter **Verbrauch aus Veranstaltungen** die Datei einlesen.
- Je Ware stehen mitgenommen, Rest, Verbrauch, **Bedarf laut Verkäufen** (verkaufte Stück × heutiges Rezept, Bestellungen „ohne Alkohol“ ohne die alkoholischen Zutaten) und die **Abweichung**. Mehr als 10 % ist rot: Rezeptmengen, Schwund oder Zählung prüfen. Beim Eis ist die Abweichung immer groß, weil es schmilzt.
- Die Verkaufszahlen werden zum Vorschlag für die nächste Stückzahl. Dieselbe Veranstaltung noch einmal eingelesen ersetzt den alten Stand; **Entfernen** löscht ihn.
- Am Artikel steht die Kalkulation mit dem Preis der Veranstaltung und das Zeichen 📦. Artikel ohne Rezept in der Planung bekommen den **Wareneinsatz je Stück** von Hand. Gäste, Belege und Exporte zeigen die Kalkulation nie.

## Aus einer Veranstaltung in die Planung
Für Artikel, die bisher nur in einer Veranstaltung stehen: in der Administration unter „Auswertung & Export“ **Veranstaltung exportieren**, dann in der Planung unten **Exportdatei einlesen**. Die Planung legt Rezepte für Artikel ohne Rezept an (ein von Hand eingetragener Wareneinsatz wird Einkaufspreis je Stück) und merkt sich, aus welchem Artikel sie stammen. Ein Paket mit diesen Rezepten aktualisiert dann genau diese Artikel. Die Veranstaltung selbst ändert sich dabei nicht.

## Auswertung
Unter „Auswertung & Export“ stehen der **Wareneinsatz** (auch für gesponserte Artikel, z. B. für die Abrechnung mit Sponsoren) und der **Rohertrag** der verkauften Artikel (Netto minus Wareneinsatz, ohne Kartengebühren). Der Wareneinsatz wird beim Bestellen je Position festgehalten.`,
      },
      {
        id: 'auswertung',
        title: 'Auswertung und Export',
        sections: ['stats'],
        covers: ['datev'],
        text: `Kennzahlen pro Veranstaltung: Bestellungen, Drinks je Sponsor (gemeinsam gesponserte zählen bei jeder Organisation), Wartezeiten, bevorzugte Gruppen, Aufrufe von Angeboten und Spendenlinks.

- **CSV-Export** aller Bestellungen mit Artikeln, Sponsor, Sponsortext und Gruppe, Zeiten in Ortszeit, Status auf Deutsch.
- **Umsätze je Position** und **Umsatzsummen je Verkäufer** für die Buchhaltung, sobald kostenpflichtige Artikel eingeschaltet sind (siehe „Snacks, Warenkorb, Preise und Bezahlung“). Veranstaltungen mit bezahlten Verkäufen lassen sich nicht löschen.
- **Veranstaltung exportieren** als Datei, um sie auf einem anderen Laptop zu importieren.
- **🧺 Warenkorb und Restbestand** (nur mit einem Paket aus der Planung, das einen Warenkorb hatte): Nach der Veranstaltung die Reste zählen, bei Gebinden als Zahl der Gebinde (2,5 = zwei volle und eine halbe Flasche), sonst als Menge. Leer = nicht gezählt. **Zählung speichern** geht auch, wenn die Veranstaltung beendet ist. **Verbrauch für die Planung herunterladen** gibt die Datei für die Planung („Verbrauch aus Veranstaltungen“).

## DATEV-Export für die Steuerberatung
Unter „Auswertung & Export“ → **DATEV-Export für die Steuerberatung** (nur mit kostenpflichtigen Artikeln):
- **Kontenrahmen** SKR 03 oder SKR 04 und die Konten: **Geldtransit** (wohin SumUp auszahlt, Standard 1360 bzw. 1460), **Erlöse 19 %** (8400 bzw. 4400), **Erlöse 7 %** (8300 bzw. 4300) und **Erlöse ohne Steuer** (8200 bzw. 4200). Leere Felder nehmen diese Standardkonten.
- Je Verkäufer **Beraternummer** und **Mandantennummer** eintragen, speichern, dann **DATEV-Datei herunterladen**. Fehlt etwas, erscheint ein Hinweis statt der Datei. Jeder Verkäufer bekommt eine eigene Datei, weil jeder eigene Bücher führt.
- Inhalt: Buchungsstapel im DATEV-Format (EXTF, Version 700). Je Bestellung, Steuersatz und Tag eine Buchung Geldtransit an Erlöse mit Bestellnummer als Beleg und SumUp-Transaktionscode im Text. Erstattungen und Pfandrückgaben stehen als Gegenbuchung am Tag der Erstattung. Testbestellungen und Erlassenes fehlen.
- Vor dem ersten echten Einsatz einmal mit der Steuerberatung testweise importieren und die Konten abstimmen (z. B. ein eigenes Konto für Pfand).
- Testbestellungen (T-Nummern) zählen nicht und lassen sich löschen.`,
      },
      {
        id: 'terminal',
        title: 'Terminal-Hilfe und Zugangsdaten',
        sections: ['zugaenge'],
        covers: ['zugangOrt'],
        text: `Wenn ein SumUp-Terminal nicht will, führt die **🛠 Terminal-Hilfe** Schritt für Schritt durch Koppeln, Neustart und Störungssuche. Die passenden WLAN-Passwörter, SumUp-Anmeldungen und PINs stehen genau in dem Schritt, in dem man sie braucht.

## Wo
- **Bar:** oben „🛠 Terminal“ (nur bei Bezahlung mit SumUp-Kartenterminal) und „🛠 Terminal-Hilfe“ direkt an jeder Fehlermeldung einer Kartenzahlung.
- **Administration:** „Drinks & Kategorien“ → Kartenterminals → „🛠 Geführte Terminal-Hilfe“, und unter „🔑 Zugangsdaten“.

## Was die Hilfe kann
- **Zustand oben:** jedes Terminal mit online/offline und Akku, dazu ob der Server SumUp erreicht. „↻ Zustand prüfen“ fragt neu.
- **Terminal geht nicht:** an und geladen? Internet am Terminal (Menü → Verbindungen → WLAN)? Internet am Server? Neu starten (Ein-/Aus-Taste etwa 8 Sekunden halten, bis das SumUp-Logo kommt)? Noch gekoppelt (Menü → Verbindungen → API)? Zum Schluss die Notlösung: am Solo selbst oder an einem anderen Kartengerät kassieren und „Karte anderes Gerät“ tippen.
- **Terminal koppeln:** Am Terminal Menü → Verbindungen → API → Verbinden, den Code (gilt etwa 5 Minuten) in der Hilfe eintippen. „Ersetzt …“ übernimmt Name, Verkäufer und Station eines vorhandenen Terminals, sonst kommt ein neues dazu. Das geht mit Bar- und mit Admin-Passwort. Terminal und Server müssen dasselbe SumUp-Konto nutzen.
- **Terminal neu starten** und **Zugangsdaten zeigen**.

## Zugangsdaten hinterlegen
Administration → „🔑 Zugangsdaten“ (eine Liste für alle Veranstaltungen). Arten: WLAN, SumUp-Anmeldung, PIN / Code, Sonstiges. Je Eintrag **Ort**, Bezeichnung, Netzname oder Benutzer, Passwort oder PIN, ein Hinweis (z. B. „Router im Koffer, 2,4 GHz“) und **„An der Bar zeigen“**. Danach „Zugangsdaten speichern“.
- Passwörter sind in der Administration und in der Hilfe verdeckt, bis man „Zeigen“ tippt; „Kopieren“ legt sie in die Zwischenablage.

## Orte
- **Ort leer = überall:** für alles, was überall gleich ist, z. B. Terminal-PINs, die SumUp-Anmeldung oder den eigenen Router im Koffer. Eine PIN änderst du so nur einmal.
- **Ort eingetragen,** z. B. „Messe Frankfurt“ oder „Vereinsheim“: für das WLAN vor Ort.
- Unter **Grunddaten → „Ort (für Zugangsdaten)“** wählt die Veranstaltung ihren Ort. Die Terminal-Hilfe zeigt dann die Einträge „überall“ und die dieses Orts. Ohne Ort zeigt sie alles. Beim Duplizieren wird nur der Ort mitkopiert, nie die Passwörter; im Veranstaltungsexport stehen keine Zugangsdaten.

## Prüfen vor dem Öffnen
Bei Veranstaltungen mit SumUp-Terminal zeigt „Übersicht & Öffnen“ den Kasten **„🔑 Zugangsdaten am Stand“** mit genau den Einträgen, die am Stand erscheinen, und warnt, wenn für den Ort kein WLAN hinterlegt ist. Beim Öffnen fragt die App **„Stimmen die Zugangsdaten noch?“**: „Stimmt so, öffnen“, „Zugangsdaten ändern“ oder „Später prüfen, öffnen“. Die Frage hält das Öffnen nie auf.
- Die Daten liegen lesbar in der Datenbank des Servers und in deren Sicherungskopien, sonst könnte man sie nicht anzeigen. Wer das Bar-Passwort hat, sieht alle Einträge mit „An der Bar zeigen“. Neue SumUp-Anmeldungen sind deshalb zuerst nicht für die Bar freigegeben.
- Über die öffentliche Internetadresse sind Hilfe und Zugangsdaten nicht erreichbar.`,
      },
      {
        id: 'betrieb',
        title: 'Passwörter, Netzwerk, Sicherung',
        sections: ['system'],
        covers: [],
        text: `## Passwörter
Bar-Passwort für Bar und Ausgabe, Admin-Passwort für alles. Mindestens 10 Zeichen. Ein Wechsel meldet die anderen Geräte dieser Rolle ab. Vergessen? start.bat --admin-password NEUES-PASSWORT.

## Netzwerk
Unter „Passwörter & Netzwerk“ stehen die Adressen dieses Laptops für iPads und Monitor.

## Ausfallsicherung
- **Wächter:** start.bat (und der Dienst auf dem Raspberry Pi) startet den Server über einen Wächter. Stürzt der Server ab oder antwortet er 15 Sekunden lang nicht, startet der Wächter ihn neu. Die Geräte verbinden sich danach von selbst, Bestellungen, Zahlungen und Pfand bleiben erhalten. Im Fenster steht dann „[Wächter …] Neustart“. Fällt der Server in 2 Minuten mehr als 5-mal aus, gibt der Wächter auf und sagt das deutlich: dann den Rechner neu starten und solange auf Papier weiterarbeiten (P-Nummern).
- **Autostart unter Windows:** deploy\\windows\\autostart-einrichten.bat einmal doppelklicken, am besten nachdem start.bat einmal gelaufen ist (dort erscheinen die ersten Passwörter). Danach startet der Server bei jeder Windows-Anmeldung in einem minimierten Fenster; vor der Anmeldung läuft er nicht. Adminrechte braucht es nicht. Beenden: das Fenster „Cocktailbestellung“ schließen. Das ist auch nötig, bevor die Planung startet. Wieder starten: deploy\\windows\\server-starten.cmd. Abschalten: autostart-einrichten.bat -Entfernen. Eigene Einstellungen wie BACKUP_DIR2 gehören dabei in die Datei data\\umgebung.cmd, nicht in start.bat.
- **Nicht ins Serverfenster klicken:** Unter Windows hielt ein Klick ins Fenster den Server früher an („Markieren“). start.bat schaltet das jetzt für dieses Fenster ab. Wer den Server anders startet, drückt nach einem versehentlichen Klick Esc.
- **Protokoll:** Alles, was im Serverfenster steht, landet zusätzlich in data/logs/server-<Datum>.log. Nach einer Störung dort nachsehen, was los war.
- **Zweite Sicherungskopie:** Mit BACKUP_DIR2 (z. B. in start.bat: set BACKUP_DIR2=E:\cocktail-sicherung) geht jede Sicherungskopie zusätzlich auf einen USB-Stick. Fällt der Rechner aus, den Stick in ein Ersatzgerät stecken, die neueste Datei db-….sqlite als data/db.sqlite einsetzen und starten. Fehlt der Stick, läuft alles normal weiter, das Fenster meldet es einmal.
- **Automatische Übernahme (Failover, Standard aus):** Mit zwei Servern (am besten zwei Raspberry Pi) und einem Schiedsrichter (z. B. der Laptop) übernimmt bei einem Ausfall der zweite Server nach etwa 10 Sekunden von selbst, mit allen Bestellungen, Zahlungen und Pfandständen. Am Stand ist nichts zu tun. Die Bar zeigt danach „Auf Ersatzserver … gewechselt“: bitte nach dem ausgefallenen Gerät schauen und es wieder einschalten, es wird dann selbst zum neuen Ersatz. Steht in der Bar „Ersatzserver nicht bereit“, gibt es gerade keine Übernahme (Ersatz aus oder holt auf). Fallen zwei der drei Geräte aus, hört auch der letzte Server auf: Papierbetrieb. Eingeschaltet wird das beim Einrichten der Geräte (FAILOVER=an), nicht in der Administration; dort steht unter „Passwörter & Netzwerk“ nur der Zustand. Anleitung: docs/FAILOVER.md.
- **Zahlung oder Erstattung mitten im Ausfall:** Ist unklar, ob ein Terminal-Start oder eine Pfanderstattung bei SumUp angekommen ist, sieht der Server selbst bei SumUp nach und bucht, was er findet. Tippt das Team erneut aufs Terminal, prüft er vorher, ob schon bezahlt wurde. Nur wenn SumUp keine eindeutige Antwort gibt, steht ein Hinweis an der Bestellung bzw. unter ♻️ Pfand „später prüfen“.
- **Pfand nach einer Störung:** Vor jeder Erstattung über SumUp prüft der Server, wie viel SumUp für diese Zahlung schon erstattet hat. Steht dort mehr als in der App gebucht, erstattet er nichts doppelt, sondern vermerkt die Rückgabe mit Hinweis. Dann im SumUp-Konto nachsehen und unter ♻️ Pfand „Am Kartengerät erstattet“ festhalten. Ist SumUp für diese Prüfung nicht erreichbar, wird die Rückgabe ebenfalls nur vermerkt.

## Wenn etwas hakt
- **Gerät zeigt „Verbindung unterbrochen“:** WLAN prüfen, die Seite verbindet sich von selbst neu. Bestellungen gehen nicht verloren, eine unklare Bestellung wird mit demselben Schlüssel erneut geprüft.
- **Hinweis „Die Uhr des Servers geht … vor/nach“:** Der Rechner mit der App hat eine falsche Uhrzeit, meist ein Raspberry Pi ohne Internet. Kurz mit dem Internet verbinden (Handy-Hotspot reicht) oder die Zeit setzen, siehe docs/RASPBERRYPI.md.
- **Daten sichern:** Die Daten liegen in data/db.sqlite. Alle 5 Minuten entsteht eine vollständige Kopie in data/backups/ (db-…sqlite). Für eine eigene Sicherung im laufenden Betrieb die neueste Datei aus backups/ nehmen, dazu den Ordner media/ (Bilder, Videos). Der Server schreibt Änderungen spätestens nach einer Minute und beim Beenden vollständig in db.sqlite, so reicht diese eine Datei als Kopie. Den ganzen Ordner data/ am besten trotzdem nur kopieren, wenn der Server aus ist.
- **Nach einem Update** stellt der Server ein älteres Speicherformat beim Start selbst um und legt vorher eine Kopie in backups/ an (db-vor-schema-…json bzw. db-vor-sqlite-…json beim Wechsel auf SQLite).
- **„Zu viele Live-Verbindungen“ oder „Anfrage zu groß“:** Schutzgrenzen für den Onlinebetrieb. Lokal sind sie großzügig; wer sie ändern muss, findet die Einstellungen in docs/BETRIEB.md.`,
      },
      {
        id: 'rueckmeldung',
        title: 'Rückmeldungen beim Ausprobieren',
        sections: ['feedback'],
        covers: [],
        text: `Wer die App am Handy oder iPad durchgeht, kann an jeder Stelle eine Notiz hinterlassen, ohne Bildschirmfoto.

## Einschalten
Unter „Grunddaten & Einstieg“ → **💬 Rückmelde-Knopf zum Testen** ankreuzen und speichern (Standard: aus). Der Knopf gilt für die Seiten dieser Veranstaltung. Administration, Hilfe und Anmeldung folgen der aktiven Veranstaltung. Über die öffentliche Internetadresse erscheint er nie, nur im Stand-WLAN.

## So geht es
- Rechts am Bildschirmrand sitzt eine kleine Lasche **💬**. Antippen.
- Es öffnet sich ein Notizfeld. Zum Sprechen auf der Bildschirmtastatur das **Mikrofon** antippen (Diktieren auf iPad und iPhone, Spracheingabe bei Android). Tippen geht natürlich auch.
- **Senden.** Fertig, weiter durch die App.
- Die App merkt sich dazu von selbst, **wo** du warst: Ansicht (z. B. Bar, Gäste-iPad), Adresse, gewählter Reiter, Abschnitt auf dem Bildschirm, offenes Fenster und den **zuletzt angetippten Knopf**. Dazu Gerät, Bildschirmgröße, Anmeldung und Programmversion. Fehlermeldungen des Browsers kommen mit, falls es welche gab.
- Ist das WLAN weg, bleibt der Text auf dem Gerät stehen und lässt sich später senden.

## Sammeln
- Administration → **💬 Rückmeldungen** (unter „Alle Veranstaltungen“, erscheint, sobald der Knopf irgendwo an ist oder offene Rückmeldungen da sind). Dort: als erledigt markieren, löschen, **als Markdown oder CSV herunterladen**.
- Zusätzlich schreibt der Server alles in die Datei **data/rueckmeldungen.md** neben der Datenbank. So kann Claude die Notizen direkt vom Laptop einsammeln.

## Vor Gästen ausschalten
Gäste sehen die Lasche auch. Die Prüfung der Veranstaltung weist darauf hin, solange der Knopf an ist. Eine Tonaufnahme gibt es bewusst nicht: Browser erlauben das Mikrofon nur über HTTPS, am Stand läuft die App über einfaches HTTP. Das Diktieren der Tastatur funktioniert dagegen überall.`,
      },
      {
        id: 'datenschutz',
        title: 'Datenschutz und Löschfrist',
        sections: ['privacy'],
        covers: ['privacy'],
        text: `Die App speichert so wenig wie möglich: Bestellnummer, Drink, Uhrzeiten, optional einen Rufnamen, am Handy eine zufällige Browser-Kennung (für den Bestellstatus) und bei persönlichen Codes den Bezug zur Mitgliederliste.

## Löschfrist
Unter „Datenschutz & Löschfrist“ legst du fest, wie viele Tage nach dem **Beenden** der Veranstaltung diese Angaben gelöscht werden (Standard 30 Tage). Danach entfernt der Server Rufnamen, Kennungen und den Mitgliederbezug automatisch. Die Auswertung bleibt erhalten, sie zählt ohne Personenbezug.

## Sofort löschen
Nach dem Beenden kannst du mit **Personenbezogene Daten jetzt löschen** alles sofort entfernen. Solange die Veranstaltung geöffnet ist, geht das nicht, weil die Bar die Rufnamen braucht.

## Hinweis für Gäste
Auf iPad und Handy steht unten auf der Karte und beim Bestellen der Link **Datenschutz**. Er zeigt einen Standardtext mit Löschfrist und Gastgeber oder euren eigenen Text (Platzhalter {tage} und {gastgeber}). Bitte den Text mit euren Datenschutzverantwortlichen abstimmen.

Die Mitgliederlisten gehören nicht zu einer Veranstaltung und werden davon nicht gelöscht; einzelne Personen entfernst du unter „★ Mitgliederlisten“.`,
      },
    ],
  };
  if (typeof module === 'object' && module.exports) module.exports = HELP;
  else root.CB_HELP = HELP;
})(typeof window !== 'undefined' ? window : globalThis);
