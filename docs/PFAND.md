# Pfand: fester Ablauf für Tests und Betrieb

Stand: Version 1.17.0. Dieser Ablauf gilt am Stand und ist die Vorlage für Tests. Wer ihn ändert, ändert auch diese Datei.

## Grundregeln

1. **Pfand gibt es nur auf die Karte zurück, mit der bezahlt wurde. Nie bar.** Bargeld würde die App zur Kasse mit TSE-Pflicht machen.
2. **Erstattet wird erst, wenn jemand vom Team den Becher gesehen hat.** Selbstbedienung heißt: Der Gast meldet an, das Team bestätigt.
3. **Ohne passende Bestellung kein Geld.** Nachweis ist der Pfand-QR, der Beleg, die Bestellnummer oder der Rufname.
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

## Rückgabe: vier Wege, schnellster zuerst

| Weg | Gast | Team | Tipps Team |
| --- | --- | --- | --- |
| **A. Am Handy anmelden** | tippt „🙋 Rückgabe anmelden“ (Stückzahl wählen), stellt die Becher an die Rückgabe | sieht oben „♻️ Pfand · 1 angemeldet“, zählt die Becher, tippt die Anmeldung an, dann **Auf die Karte erstatten (SumUp)** | 3 |
| **B. Pfand-QR scannen** | hält den Pfand-QR (Handy, Screenshot oder Beleg) vor den Scanner | prüft die Becher, wählt die Stückzahl, **Auf die Karte erstatten (SumUp)** | 1 bis 2 |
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
- **Becher ohne jede Bestellung:** annehmen, kein Geld.
- **Gast kommt nach der Veranstaltung:** Der Anspruch bleibt. Kontakt nennen und im SumUp-Konto erstatten, danach in der App festhalten.

## Nach der Veranstaltung

- **♻️ Pfand** an der Bar zeigt, wie viele Becher noch draußen sind.
- Umsatz-Export: „Pfand …“ als eigene Zeile, jede Rückgabe als negative Zeile am Tag der Rückgabe. Gespendetes und nicht zurückgeholtes Pfand bleibt Umsatz des Verkäufers (Steuersatz wie der Artikel). Dafür gibt es keine Spendenquittung.

## Testfälle (bei jedem Test durchgehen)

1. iPad-Bestellung mit Pfand, per QR aufs Handy, bezahlt, ausgegeben: Knopf „Pfand zurückholen (1)“ steht oben, auch nach Neuladen.
2. Weg A, B und C je einmal. Danach zeigt das Handy die Bestätigung, der Beleg die Rückgabe.
3. Drei Becher in einer Bestellung, zwei zurück, später der dritte.
4. Becher-Tausch: zweite Bestellung kostet kein Pfand, das Pfand der ersten bleibt offen.
5. Pfand spenden am Handy: nichts wird erstattet, an der Bar ist nichts mehr offen.
6. SumUp-Ablehnung: Hinweis erscheint, „Am Kartengerät erstattet“ hält die Rückgabe fest.

Automatisch geprüft: `node --test test/pfand-tausch.test.js` und `node test/e2e.pfandtausch.browser.js`.
