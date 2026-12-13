# Pfand: aktueller Ablauf (Arbeitsstand)

Stand: Version 1.17.0. Dieses Dokument beschreibt, wie der Pfand-Ablauf heute gedacht und gebaut ist. Es ist keine endgültige Regel, sondern eine Arbeitsgrundlage: Es soll bei Tests und am Stand Orientierung geben und helfen, den Ablauf weiterzuentwickeln. Was sich in der Praxis nicht bewährt, wird geändert und hier nachgezogen. Beobachtungen und Ideen stehen am Ende unter „Offene Fragen und Ideen“.

## Leitgedanken (aktueller Stand)

Die ersten beiden Punkte haben einen festen Grund, die anderen sind Annahmen, die sich ändern dürfen.

1. **Pfand geht auf die Karte zurück, mit der bezahlt wurde, nicht bar.** Grund: Bargeld würde die App zur Kasse mit TSE-Pflicht machen, und SumUp erstattet nur auf die ursprüngliche Karte.
2. **Erstattet wird, wenn jemand vom Team den Becher gesehen hat.** Selbstbedienung heißt derzeit: Der Gast meldet an, das Team bestätigt. Grund: Sonst ließe sich Pfand holen, ohne den Becher abzugeben.
3. Ohne passende Bestellung gibt es bisher kein Geld. Nachweis ist der Pfand-QR, der Beleg, die Bestellnummer oder der Rufname.
4. Die Gutschrift erscheint beim Gast erst nach einigen Tagen. Das steht im Bestelldialog, im Pfand-Fenster am Handy und auf dem Beleg, und das Team sagt es bei der Rückgabe.

## Vor der Veranstaltung

- Bei den Bechern-Artikeln „Pfand in € je Stück“ und einen Verkäufer eintragen.
- „Bestellung am Handy verfolgen“ eingeschaltet lassen (Zugang für Gäste). Nur so kommt der Pfand-QR bei iPad-Bestellungen aufs Handy.
- Entscheiden, ob „Pfand spenden“ eingeschaltet wird (Drinks & Kategorien, Bezahlung).
- 2D-Scanner an das Bar-Gerät für die Rückgabe stecken und einen Platz „Becher-Rückgabe“ einrichten (Kiste, Schild).
- Aushang: „Pfand nur auf die Karte zurück. Gutschrift nach einigen Tagen. Becher zurück bis … Uhr.“
- SumUp: Auszahlung so einstellen, dass Guthaben für Erstattungen bleibt (SumUp erstattet nur aus noch nicht ausgezahltem Guthaben).
- Einmal im Testkonto durchspielen: Zahlung mit zwei Bechern, erst einen, später den zweiten erstatten.

## Bestellen und Bezahlen

| Schritt | Gast | Team |
| --- | --- | --- |
| 1 | bestellt am iPad oder Handy, sieht „zzgl. 2,00 € Pfand“ und den Hinweis zur Rückgabe | |
| 2 | iPad: scannt „Bestellung am Handy verfolgen und Pfand-Code mitnehmen“ | weist darauf hin |
| 3 | zahlt mit Karte | kassiert am Terminal (Preis + Pfand) |
| 4 | holt den Drink ab, am Handy steht oben „♻️ Pfand zurückholen (Anzahl)“ | gibt aus |

**Nächster Drink mit Becher-Tausch:** Der Gast gibt den leeren Becher ab und bestellt neu. Das Team tippt an der neuen Bestellung **♻️ Becher getauscht**, wählt die Stückzahl und **Übernehmen**. Das neue Pfand entfällt; ist sonst nichts zu zahlen, braucht es keine Kartenzahlung. Das Pfand der ersten Bestellung bleibt offen und gilt für den neuen Becher.

## Rückgabe: vier Wege (so gedacht, in der Praxis zu prüfen)

| Weg | Gast | Team | Tipps Team |
| --- | --- | --- | --- |
| **A. Am Handy anmelden** | tippt „🙋 Rückgabe anmelden“ (Stückzahl wählen), stellt die Becher an die Rückgabe | sieht die Anmeldung in der gelben Schlange oben in der Bar (neueste zuerst, läuft nach 15 Minuten ab), zählt die Becher, tippt **✓ Becher da, erstatten** | 1 |
| **B. Pfand-QR scannen** | hält den Pfand-QR (Handy, Screenshot, Beleg oder Foto des iPad-QR) vor den Scanner | prüft die Becher, wählt die Stückzahl, **Auf die Karte erstatten (SumUp)** | 1 bis 2 |
| **C. Ohne Handy** | nennt Rufname oder Bestellnummer | tippt **♻️ Pfand**, sucht, tippt die Bestellung an, erstattet | 4 |
| **D. Pfand spenden** (wenn eingeschaltet) | tippt am Handy „💚 Pfand spenden“ und gibt den Becher ab oder wirft ihn in die Sammelbox | nichts; an der Bar geht auch „💚 Gast spendet das Pfand“ | 0 |

Nach A, B und C sieht der Gast am Handy sofort „✓ 1 Becher zurückgegeben, Uhrzeit, Betrag“ mit Link zum Beleg. Das ist sein Nachweis.

## Sonderfälle

- **Nur ein Teil der Becher kommt zurück** (3 bestellt, 2 zurück): kleinere Stückzahl wählen. Der Rest bleibt offen und geht später mit demselben Code zurück.
- **Jemand bringt Becher für andere:** Er zeigt deren Pfand-QR (Screenshot genügt) oder nennt Rufname oder Nummer. Das Geld geht auf die Karte der Person, die bezahlt hat; sie sieht die Bestätigung auf ihrem Handy.
- **Mehrere Bestellungen eines Gastes:** Das Pfand-Fenster am Handy zeigt je Bestellung einen eigenen Code. Jede Bestellung wird einzeln erstattet.
- **Thekenbestellung ohne Handy:** An der Bar „🧾 Beleg-QR zeigen“, der Gast fotografiert ihn. Sonst Weg C.
- **SumUp lehnt die Erstattung ab** (zum Beispiel kein Guthaben): Die Bar zeigt den Grund. In der SumUp-App erstatten und **Am Kartengerät erstattet** tippen. Geht auch das nicht: Rückgabe notieren (Bestellnummer, Stückzahl) und später im SumUp-Konto erstatten.
- **Zwei Geräte tippen gleichzeitig:** Nur eines erstattet, das andere zeigt einen Hinweis.
- **SumUp antwortet nicht oder lehnt gerade ab:** Der Betrieb läuft weiter. Der Becher ist als zurückgegeben vermerkt, das Fenster schließt, oben steht „♻️ Pfand · 1 später prüfen“. Weitere Becher derselben Bestellung werden ebenfalls nur vermerkt. Später in „♻️ Pfand“ (🕓 oben) erstatten; hatte SumUp nicht geantwortet, vorher im SumUp-Konto nachsehen und „Steht bei SumUp: erstattet“ oder „Steht nicht dort“ festhalten. Das Handy zeigt „Becher zurückgegeben und vermerkt, die Erstattung folgt“.
- **Andrang:** „Rückgabe vermerken, später erstatten“ nimmt den Becher an, ohne jetzt zu erstatten. Vor dem Schließen der Veranstaltung die Liste „später prüfen“ leeren.
- **Tausch und Terminal:** „Becher getauscht“ lässt sich nicht ändern, während eine Zahlung am Terminal läuft oder eben abgebrochen wurde (kurz warten), und nicht mehr nach der Ausgabe.
- **Becher ohne jede Bestellung:** annehmen, kein Geld.
- **Gast kommt nach der Veranstaltung:** Der Anspruch bleibt. Kontakt nennen und im SumUp-Konto erstatten, danach in der App festhalten.

## Nach der Veranstaltung

- **Erst die Liste leeren:** In der Administration unter „Übersicht & Öffnen“ zeigt der Kasten „♻️ Pfand“ alle Bestellungen, bei denen Becher zurück sind, die Erstattung aber noch aussteht. „Veranstaltung beenden“ warnt, solange dort etwas steht (ab 1.17.1).
- **Becher kommt später:** Unter „♻️ Pfand“ suchen oder den Beleg scannen; die Bar findet auch Bestellungen aus beendeten Veranstaltungen („beendet: …“).
- **♻️ Pfand** an der Bar zeigt, wie viele Becher noch draußen sind.
- Umsatz-Export: „Pfand …“ als eigene Zeile, jede Rückgabe als negative Zeile am Tag der Rückgabe. Gespendetes und nicht zurückgeholtes Pfand bleibt Umsatz des Verkäufers (Steuersatz wie der Artikel). Dafür gibt es keine Spendenquittung.

## Testfälle (Vorschlag, bei Tests durchgehen und ergänzen)

1. iPad-Bestellung mit Pfand, per QR aufs Handy, bezahlt, ausgegeben: Knopf „Pfand zurückholen (1)“ steht oben, auch nach Neuladen.
2. Weg A, B und C je einmal. Danach zeigt das Handy die Bestätigung, der Beleg die Rückgabe.
3. Drei Becher in einer Bestellung, zwei zurück, später der dritte.
4. Becher-Tausch: zweite Bestellung kostet kein Pfand, das Pfand der ersten bleibt offen.
5. Pfand spenden am Handy: nichts wird erstattet, an der Bar ist nichts mehr offen.
6. SumUp-Ablehnung: Hinweis erscheint, „Am Kartengerät erstattet“ hält die Rückgabe fest.
7. WLAN während der Erstattung trennen: Rückgabe wird vermerkt, Bar arbeitet weiter, „♻️ Pfand · 1 später prüfen“; später nach dem Blick ins SumUp-Konto festhalten.
8. Zahlung am Terminal starten und abbrechen, sofort „Becher getauscht“ tippen: Hinweis, kurz warten, dann geht es.
9. Bei Andrang „Rückgabe vermerken“ tippen, später über „♻️ Pfand“ erstatten: Handy zeigt erst „vermerkt“, dann die Erstattung.
10. Foto vom iPad-QR ins Scanfeld scannen: Die Bestellung öffnet sich.

Automatisch geprüft: `node --test test/pfand-tausch.test.js` und `node test/e2e.pfandtausch.browser.js`.

## Offene Fragen und Ideen

Hier sammeln, was bei Tests und am Stand auffällt. Der Ablauf oben wird danach angepasst.

- Welcher Rückgabe-Weg wird wirklich genutzt? Die Tipp-Zahlen oben sind gezählt, nicht am Stand gemessen.
- Finden Gäste den Pfand-Code wieder, wenn sie am iPad bestellt haben und den QR nicht gescannt haben?
- Klappt der Becher-Tausch im Gedränge, oder kostet er an der Ausgabe zu viel Zeit?
- SumUp: Die zweite Teil-Erstattung auf dieselbe Zahlung ist am 2026-12-13 mit dem Testkonto (Sandbox) geprüft und klappt: 4,00 € bezahlt, zweimal 1,00 € Pfand erstattet, der Beleg zeigt beide Rückgaben. Noch nicht geprüft: Erstattung nach der Auszahlung und wie lange SumUp eine Erstattung annimmt.
- Wie lange dauert die Gutschrift tatsächlich? „Einige Tage“ ist ein Erfahrungswert.
- „Pfand spenden“: steuerliche Behandlung mit der Steuerberatung klären.
- Verworfene Ideen (Stand Dezember 2026): QR-Aufkleber auf dem Becher, nummerierte Becher. Gründe stehen in ANNAHMEN.md; bei neuen Erkenntnissen wieder aufgreifen.

### Aus der Prüfung durch Codex (2026-12-13)

Umgesetzt: unklare SumUp-Antwort (Rückgabe vermerken, später prüfen), Tausch während einer Zahlung und nach der Ausgabe, Anmeldung vor der Ausgabe, Teilrückgabe löschte die ganze Anmeldung, Becher-Tausch mit einem Tipp, Rückgabe-Modus am Scanner (Fenster schließt, Scanfeld bereit, Stückzahl ausdrücklich), iPad-QR als Pfand-Nachweis.

Noch offen, als Ideen:

- **„Rückgabe am Handy anmelden“ (Weg A), Einschätzung für den Barbetrieb:** Seit der Schlange hat das Team die Anmeldungen ständig im Blick und bestätigt mit einem Tipp. Offen bleibt, ob es am Stand trägt. Was dafür spricht: Der Gast muss nicht warten, das Team bündelt Rückgaben in ruhigen Momenten. Was dagegen spricht: Die Becher an der Rückgabe sind keiner Bestellung zugeordnet (stehen dort drei Becher und zwei Anmeldungen über je zwei, ist unklar, wem sie gehören), jemand kann anmelden, ohne einen Becher abzustellen, und im Andrang wächst die Schlange (deshalb neueste zuerst und Ablauf nach 15 Minuten). Beim Test beobachten: Wie viele Anmeldungen laufen nach 15 Minuten unbestätigt ab? Passt „neueste zuerst“, oder gehen ältere echte Anmeldungen unter? Wie oft passt die Becherzahl nicht? Wie oft wird „Keine Becher da“ getippt? Hilft ein fester Platz mit Sichtkontakt zur Bar, an dem der Gast kurz die Bestellnummer zeigt? Wenn es nicht trägt: Weg A hinter einen Schalter stellen und nur Scanner und Suche nutzen (Entscheidung von Max steht aus).
- **Am Stand:** Bestätigte Becher sofort hinter die Bar stellen (sonst kommt derselbe Becher zweimal), ein einheitlicher Pfandbetrag für alle Artikel, Zettel mit Bestellnummer für Gäste ohne Handy.
- **Späte Rückgaben** (seit 1.17.1 umgesetzt): Suche und Scanfeld finden auch Bestellungen aus beendeten Veranstaltungen. Offen: Wie lange nach dem Ende SumUp eine Erstattung noch annimmt (dann wird nur vermerkt und am Kartengerät oder im SumUp-Konto erstattet).
