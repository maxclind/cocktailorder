# Annahmen und Entscheidungen

Die Übergabe ließ einige Produktdetails offen bzw. endete nach Abschnitt 4.4. Hier ist festgehalten, wie sie umgesetzt sind und warum. Alles mit ✏️ ist in der Administration änderbar.

## Technik

| Thema | Entscheidung | Begründung |
|---|---|---|
| Plattform | Node.js ≥ 20, **keine npm-Abhängigkeiten**, kein Build-Schritt | Läuft auf jedem Laptop ohne Internet und ohne Installation weiterer Pakete. QR-Codes über die mitgelieferte Bibliothek `qrcode-generator` (MIT). |
| Speicherung | SQLite `data/db.sqlite` über das in Node eingebaute `node:sqlite` (ab Node 22.13, WAL, `synchronous=FULL`). Je Tabelle Suchspalten plus der ganze Datensatz als JSON. Fallback für ältere Node-Versionen: JSON-Datei `data/db.json` (atomar geschrieben). Dazu Sicherungskopien | Gleiche Technik wie CocktailBerry, keine Installation, robust auch auf dem Raspberry Pi. Eine Bestätigung erscheint erst, wenn die Bestellung auf der Platte steht. Die JSON-Spalte hält die Fachlogik unverändert; eine feinere Aufteilung in Tabellen ist später ohne Änderung der Schnittstelle möglich. |
| Speicherschicht | Kein Code außer `server/repository.js` greift direkt auf die Daten zu. Die Schnittstelle ist asynchron und gibt Kopien zurück, Schreibfolgen laufen nacheinander (Sperre). Tests prüfen die Schnittstelle, nicht die Datei. | Vorbereitung für den Onlinebetrieb: Eine Datenbank (z. B. SQLite) lässt sich später austauschen, ohne die Fachlogik anzufassen. |
| Veranstaltung in der Adresse | `/e/<kurzname>/…` adressiert eine Veranstaltung fest, Live-Updates gehen nur an Geräte dieser Veranstaltung. | Mehrere Veranstaltungen gleichzeitig (online) ohne „aktive Veranstaltung“ als Engpass. |
| Live-Updates | Server-Sent Events, dazu Abfrage alle 7–10 s als Rückfallebene | Funktioniert in Safari auf iPads ohne Zusatzbibliotheken und verbindet sich selbst neu. |
| Zugriffsschutz | Zwei Passwörter statt Benutzerkonten: **Bar-Passwort** für Bar und Ausgabe, **Admin-Passwort** für Administration und Poster (gilt auch für die Bar). Mindestens 10 Zeichen, nicht nur Ziffern, Bar und Admin verschieden. Gespeichert nur als scrypt-Hash; beim ersten Start zufällig erzeugt und einmalig angezeigt. Höchstens 10 Anmeldeversuche je Gerät in 5 Minuten. Sitzung 14 Tage, auch nach Server-Neustart; ein Passwortwechsel meldet die anderen Geräte dieser Rolle ab. Gäste-iPad, Handy und Monitor sind offen. | Wunsch von Max (eine PIN war zu knapp). Die Trennung verhindert, dass ein Bar-iPad an der Theke Zugriff auf die Einrichtung gibt. |
| Öffentlicher Zugang | Wird extern bereitgestellt (Tunnel/Proxy). Der Server erkennt den öffentlichen Hostnamen und liefert dort nur Gästeseiten. | Trennung lokal/öffentlich ohne zweite Anwendung. |
| Schriften und Skripte | Nur Systemschriften, keine externen Skripte, Content-Security-Policy | Vorgabe aus 4.1. |

## Produkt

| Thema | Entscheidung |
|---|---|
| Bestellumfang | **Eine Bestellung = ein Drink** (Vorgabe 4.2). Das Datenmodell speichert trotzdem Positionen (`lines`), siehe „Erweiterbarkeit“. |
| Bestellnummer | `A-001`, `A-002` … ✏️ Präfix (0–2 Großbuchstaben). Eindeutig je Veranstaltung, identische Schreibweise auf iPad, Bar und Monitor. Testbestellungen im Entwurf haben eigene Nummern `T-001` … und werden beim Öffnen gelöscht. Thekenbestellungen nutzen denselben Nummernkreis. |
| Sponsortext | Karte: „Ein Drink von {sponsoren}“. Bestätigung **und** Barkarte zeigen denselben gespeicherten Satz: „{drink} geht aufs Haus. Gesponsert von {sponsoren}.“ ✏️ Der Platzhalter `{sponsoren}` ist Pflicht. Mehrere Namen werden zu „A und B“ bzw. „A, B und C“ verbunden. |
| Sponsor-Schnappschuss | Bei Annahme speichert die Bestellung je Position die Sponsoren mit ID, Name, Kurzname, Logo und Position sowie den fertigen Satz. Spätere Änderungen an Organisationen oder Regel ändern angenommene Bestellungen nicht. |
| Frühere Zuordnungen | Beim Moduswechsel bleiben `singleOrgId`, `jointOrgIds` und die Zuordnung pro Drink gespeichert und stehen beim Zurückwechseln wieder zur Verfügung. |
| Organisation entfernen | Ist sie noch in Regel, Drinks, Angeboten oder dem Einstieg eingetragen, zeigt die Administration alle Verweise und bietet „umstellen auf …“ oder „Verweise löschen“. Der Server lehnt das Entfernen ab, solange Verweise bestehen. |
| Prüfung | Entwürfe dürfen unvollständig sein. Vor dem Öffnen und bei jeder Änderung einer geöffneten Veranstaltung prüft der Server: Regel vollständig, jeder veröffentlichte Drink mit Name, Kurzbeschreibung, Zutaten, Kategorie und (im Modus pro Drink) Sponsor, aktive Angebote mit Titel, http(s)-Ziel und Organisation, Einstieg mit Medium bzw. Text, Rücksprungzeit 20–600 s. Ausgeblendete Drinks dürfen unvollständig sein. Externe Medien sind nur ein Hinweis. |
| Rücksprung am Kiosk | Nach der Bestätigung 45 s ✏️ (Knopf „Mehr Zeit“ +30 s). Auf der Karte nach 120 s ohne Berührung ✏️. Name und Auswahl werden dabei gelöscht. Solange ein Sendeversuch ungeklärt ist, gibt es keinen automatischen Rücksprung. |
| Rufname | Freiwillig, höchstens 30 Zeichen. Auf Bar und Ausgabe sichtbar, auf dem Monitor standardmäßig nicht ✏️. |
| Handybestellung | Standardmäßig **aus** ✏️. Pro Handy (Browser-Kennung) höchstens eine offene Bestellung ✏️, dazu eine IP-Grenze. Das Handy zeigt den Status live und vibriert, wenn der Drink abholbereit ist. |
| Anschlussangebote | iPad: QR-Code direkt zur Zieladresse (damit er auch mit Mobilfunk funktioniert). Handy: Link über `/go/<id>`, dort wird der Aufruf gezählt. QR-Scans vom iPad sind nicht zählbar. |
| Ziel-URLs im Beispiel | Mitgliedschaft: `https://netzbegruenung.de/verein/mitgliedsantrag/` (offizieller Mitgliedsantrag). Produktinfos verdigado: `https://verdigado.com/` ist noch ein **Platzhalter**, weil auf der Website kein öffentliches Anmeldeformular für eine Produkt-Mailingliste zu finden ist. ⚠️ Bitte die echte Formularadresse eintragen. Kurzbeschreibungen und Rezepte der Beispieldrinks sind Vorschläge. |
| Kennzahlen | Bestellungen gesamt, nach Status, je Drink, je Sponsor (gemeinsame Drinks zählen bei allen Beteiligten, separat ausgewiesen), je Bestellweg, pro Stunde, Median-Zeiten Bestellung→abholbereit und abholbereit→ausgegeben, Anteil mit Rufnamen, Angebotsaufrufe. Testbestellungen und Stornos sind ausgenommen. |
| Statusmodell | `new → in_progress → ready → picked_up`, dazu `cancelled`. Rückschritte sind erlaubt (Freigeben, zurück in Zubereitung, „doch nicht ausgegeben“, Storno zurücknehmen). Jede Änderung landet mit Zeit und Gerät in der Historie der Bestellung. |
| Aktive Veranstaltung | Es gibt genau eine „aktive“ Veranstaltung; iPads, Bar und Monitor zeigen immer diese. Die Gäste-Vorschau anderer Veranstaltungen ist nur für angemeldete Team-Geräte möglich. |
| Abholmonitor | Pro Veranstaltung gestaltbar: Hintergrund-, Schrift-, Abholbereit- und Hervorhebungsfarbe, Headergrafik mit einstellbarer Höhe, Überschrift, Spaltentitel, Uhrzeit und „In Zubereitung“ ein/aus, Fußzeilentext und Fußzeilengrafik. Die Schrift auf den Abholbereit-Feldern wählt sich automatisch hell oder dunkel. Zu wenig Kontrast zwischen Schrift und Hintergrund ergibt einen Hinweis in der Prüfung. Die Gestaltung wird beim Duplizieren übernommen. |
| Kategorien | Vorbelegt: Cocktail, Longdrink, Alkoholfrei ✏️. Zusätzlich gibt es pro Drink das Merkmal „alkoholfrei“ mit eigenem Hinweistext. |

## Mitglieder und Spenden

| Thema | Annahme / Entscheidung |
|---|---|
| Ausweis der Mitglieder | Auf Max' Wunsch **persönliche Codes pro Mitglied** (nicht ein gemeinsamer Code). Gespeichert werden nur Name, optionale Notiz und Code, keine E-Mail-Adressen. Die Liste gilt veranstaltungsübergreifend (`db.members`). |
| Code-Format | 8 Zeichen aus einem Alphabet ohne verwechselbare Zeichen (kein 0/O, 1/I/L), angezeigt als `XXXX-XXXX`. Groß-/Kleinschreibung, Leerzeichen und Bindestrich sind bei der Eingabe egal. Codeprüfung ist pro IP begrenzt (15 Versuche / 10 Minuten). |
| Was „bevorzugt“ bedeutet | Mitglieder dürfen am Handy bestellen, auch wenn die Handybestellung für alle aus ist, bekommen eigene Nummern (Präfix `M`) und stehen in der Zubereitung oben. Optional auch während der Annahmepause. Pro Mitglied gilt dasselbe Limit offener Bestellungen wie pro Handy. |
| Kiosk | Am Gäste-iPad gibt es keine Mitgliedseingabe (Codes sollen nicht auf einem öffentlichen Gerät getippt werden). Stattdessen legt das Team an der Theke eine Mitgliederbestellung an. |
| Code in der Adresszeile | Der Link-Parameter `mitglied=` wird nach dem Öffnen aus der Adresszeile entfernt und nur im Browser des Mitglieds gespeichert, damit er nicht versehentlich mitgeteilt wird. |
| Einladung und Zusage | Max' Wahl: Einladung und Zusage laufen über das eigene Mail-Tool bzw. Formular des Vereins, die App bekommt die Zusagen per CSV-Import. So funktioniert es ohne Onlinebetrieb und E-Mail-Adressen bleiben im Vereinssystem. Abgleich über die Mitgliedsnummer. Eine Zusageseite oder Mailversand direkt aus der App wäre ein Thema für den Onlinebetrieb. |
| Mehrere Drinks | Mitglieder dürfen je Veranstaltung 1 bis 4 Drinks pro Bestellung aufgeben (Standard 1), gedacht für einen Gesprächsgast. Eine Bestellung, eine Nummer, mehrere Positionen mit jeweils eigenem Sponsortext. Gäste ohne Mitgliedschaft bestellen weiter einen Drink. Optionales Kontingent pro Mitglied und Veranstaltung; Stornos zählen nicht. |
| Mehrere Organisationen | Ein Mitglied gehört zu einer Organisation. Eindeutig ist **Organisation + Mitgliedsnummer** (Max' Entscheidung, nicht die E-Mail-Adresse). Eine Mitgliedsnummer ohne Organisation wird abgelehnt, damit Nummern zweier Vereine nicht vermischt werden. Groß-/Kleinschreibung der Organisation ist egal. |
| Import-Abgleich | Code vor Organisation + Mitgliedsnummer vor eindeutigem Namen innerhalb der Organisation. Bei mehrdeutigem Namen wird die Zeile übersprungen und gemeldet. Ein Import zeigt immer zuerst eine Vorschau. |
| Löschen | Löscht Name und Code. Bisherige Bestellungen bleiben als Mitgliederbestellung gezählt, aber ohne Namen. |
| Bevorzugte Gruppen | Max' Entscheidung (2026-12-08): Mitglieder und Ehrengäste sind ein Konzept mit gleichen Einstellungen (`settings.priorityGroups`). Personen mit persönlichem Code passen zu einer Gruppe über ihre Organisation; passen mehrere, gilt die, deren Zeitfenster gerade läuft. Außerhalb des Fensters bestellt man als normaler Gast. Die Theke darf eine Gruppe auch außerhalb des Fensters wählen. Nummern laufen pro Präfix. Höchstzahl bei Gruppenlinks zählt pro Handy (Browserkennung). |
| Ablauf an der Bar | `settings.workflow`: full (3 Tipps), simple (2 Tipps), direct (1 Tipp, ohne Abholaufruf). Der Server erlaubt „ausgegeben“ direkt aus „neu“, die Wartezeit-Auswertung setzt dann abholbereit = ausgegeben. |
| Abholung am Handy (1.6.0) | Signalton per Web Audio, freigeschaltet beim ersten Antippen der Seite (Browser-Regel), dazu Vibration (nur Android). Kein Web-Push: der bräuchte HTTPS, Internet und auf dem iPhone eine Home-Bildschirm-App. Die iPad-Bestätigung zeigt `…/m?bestellung=<Schlüssel>`; der Schlüssel ist die zufällige Idempotenz-ID der Bestellung (UUID), der Link zeigt nur Nummer, Rufname, Drink und Status. Der Parameter wird nach dem Öffnen aus der Adresszeile entfernt. `settings.trackOnPhone` (Standard an). Bei iPads unter `/e/<kurzname>/kiosk` sollte die eingetragene Handy-Adresse ebenfalls auf `/e/<kurzname>/m` zeigen. |
| Hilfe | Inhalte in `public/js/help-content.js`, ein Test erzwingt Abgleich mit CHANGELOG, Admin-Bereichen und Einstellungen. Bewusst kein automatisches Generieren der Texte: Erklärungen schreibt der Mensch bzw. Claude im selben Commit wie die Funktion. |
| Ehrengäste | Max' Wunsch: Gruppen anderer Organisationen mit Vorzug nur in einem Zeitfenster. Gebaut als **Gruppenlink pro Gruppe** (kein Namensabgleich, keine Liste der Personen), weil ein weitergegebener Link außerhalb des Fensters nichts bringt und im Fenster durch das Limit pro Handy begrenzt ist. Persönliche Codes je Person wären mit der Mitgliederliste machbar. Gruppencodes stehen in der Veranstaltung, beim Duplizieren gibt es neue Codes. |
| Exklusive Zeitfenster | Gelten für iPad und Handy, nie für die Theke (das Team entscheidet vor Ort). Am iPad gibt es weiterhin keine Codeeingabe: Mitglieder und Ehrengäste bestellen am Handy oder an der Theke. Überlappende Fenster werden für den Hinweis zusammengefasst, „bis“ ist der Zeitpunkt, ab dem wieder alle bestellen. Zeiten in Ortszeit des Laptops; für den Onlinebetrieb braucht es später eine feste Zeitzone pro Veranstaltung. |
| Spende | Max wollte GiroCode, PayPal und SumUp. **betterplace/Twingle** ist bewusst nicht gebaut und für später notiert (Spendenformular mit Zuwendungsbestätigung, Einbindung per Link wäre mit der Art „Link“ leicht ergänzbar). |
| GiroCode | Format EPC069-12 Version 002 (BIC optional), UTF-8. Ein Betragsvorschlag ist in der Banking-App änderbar. Am Handy kann man den eigenen Bildschirm nicht scannen, deshalb stehen dort zusätzlich Empfänger, IBAN und Verwendungszweck zum Kopieren. |
| Spendenquittungen | Die App sammelt keine Adressen. Wer eine Zuwendungsbestätigung möchte, wendet sich an den Verein (ggf. im Text erwähnen). |

## Cocktailmaschine (Version 1.12.0, von Max freigegeben, Anschlussweg offen)
- Weg (Addon oder direkte Schnittstelle) bleibt offen, bis der CocktailBerry-Entwickler antwortet. Beide sind vorbereitet, dazu ein Simulator zum Üben.
- Verfügbarkeit nach Gesamtbestand pro Zutat (Max 2026-12-11), nicht nach der Maschinenflasche. Die Maschinenflasche erzeugt nur „Flasche wechseln“.
- Zutaten ohne Menge zählen als Portion. Größe 0 ml = Rezeptmenge. Alkoholfaktor nur auf alkoholische Zutaten, danach auf die Zielmenge skaliert.
- Immer nur ein Auftrag bei der Maschine; Zeitüberschreitung 10 Minuten.
- Nur eine Stelle kassiert (App oder Maschine), die Prüfung erzwingt das.
- Anmeldung an der CocktailBerry-Schnittstelle (Header `x-master-key`) ist geraten und noch zu prüfen.

## CocktailBerry (Version 1.8.0)

Max wollte Rezepte mit [CocktailBerry](https://github.com/AndreWohnsland/CocktailBerry) austauschen. CocktailBerry hat kein eigenes Austauschformat; Rezepte liegen in einer SQLite-Datei (SQLAlchemy) und laufen über die API (`/api/cocktails`, `/api/ingredients`). Wir nutzen deshalb die Form der API: Zutat `{ id, name, alcohol, hand, unit }`, Cocktail `{ name, enabled, virgin_available, price_per_100_ml, ingredients: [{ id, name, amount (ml), recipe_order, alcohol, hand }] }`. Gemeinsame Datenbank haben wir bewusst nicht gewählt (zwei Geräte, deren Schema ändert sich mit Updates, gleichzeitige Schreibzugriffe). Bei uns liegt das Rezept strukturiert in `drink.recipe.items: [{ name, amountMl, alcohol, hand }]`, `recipe.amounts` wird daraus erzeugt. Abgleich beim Import nach Namen (ohne Groß/Klein). Nicht übertragen: Preis, alkoholfreie Variante, Bilder, Flaschen. Die Abbildung steckt in `public/js/cocktailberry.js` (Browser und Node). Ein Direktabgleich mit der Maschine über deren API ist der nächste Schritt, falls gewünscht.

## Datenschutz, Mandanten, Grenzen (Version 1.7.0, Onlineplan Schritte 4 bis 6, von Max freigegeben)

* **Löschfrist:** `settings.privacy.retentionDays` (Standard 30, 1–365) ab `closedAt`. Der Server prüft beim Start und stündlich. Gelöscht werden pro Bestellung `callName`, `clientId`, `memberId`, `memberName` und `idempotencyKey`; `memberOrg`, Gruppe, Drinks, Zeiten bleiben für die Auswertung. Markiert mit `personalDataPurgedAt` an Bestellung und Veranstaltung. Mit dem Schlüssel verfällt auch der Verfolgungslink `/m?bestellung=…` vom iPad. Wird eine Veranstaltung wieder geöffnet und erneut beendet, läuft die Frist neu. „Jetzt löschen“ nur, wenn nicht geöffnet. Mitgliederlisten sind veranstaltungsübergreifend und nicht betroffen.
* **Hinweis für Gäste:** `settings.privacy.text`, leer = Standardtext mit {tage}/{gastgeber}. Der Standardtext ist ein Vorschlag, keine Rechtsberatung.
* **Mandanten:** Speicherformat 2 (`schemaVersion`), `tenantId` an Veranstaltungen, Sitzungen, Mitgliedern und Medien (Tabelle `media` bzw. `media[]` in db.json, Dateien weiter in data/media). Das Repository ist auf einen Mandanten festgelegt (lokal „local“); Bestellungen gehören über ihre Veranstaltung dazu. `activeEventId` ist in SQLite pro Mandant gespeichert (Tabelle `tenants`), in db.json noch global. Ältere Dateien werden beim Start umgestellt (Kopie in backups/db-vor-schema-2-…), eine Datei aus einer neueren Version wird nicht geöffnet.
* **Grenzen:** über `config.limits` (siehe BETRIEB.md). Ratenbegrenzung in `server/ratelimit.js` (`hit(key, max, windowMs)`), lokal im Speicher, später austauschbar. Zu große Anfragen bekommen 413 mit `code: too_large`, zu viele Live-Verbindungen 429 (`sse_limit`), die Seiten laden dann per Abfrage weiter.

## Grundentscheidungen pro Veranstaltung (Version 1.5.0)

Max' Wunsch: am Anfang festlegen, ob es kostenpflichtige Artikel gibt, damit Einstellungen und Oberfläche übersichtlich bleiben. `settings.features { paid, groups, stations }`, dazu die Spende über das vorhandene `settings.donation.enabled`. Ausgeschaltet heißt: ausgeblendet **und** wirkungslos (Preise gelten als kostenlos, Gruppen bevorzugen nicht, alles läuft über die erste Station, Bezahlmodus wirkt wie „none“). Die Daten werden nicht gelöscht. Neue Veranstaltungen starten mit allem aus. Ältere Veranstaltungen ohne `features` bekommen die Werte aus dem bisherigen Stand (Preis oder Bezahlmodus → paid, Gruppen vorhanden → groups, mehr als eine Station → stations). Mitgliederlisten (veranstaltungsübergreifend) und Anschlussangebote bleiben immer sichtbar.

## Warenkorb (Version 1.13.0, Max 2026-12-11)
- Warenkorb nur, wenn `maxItemsPerOrder` > 1; sonst bleibt der bisherige Ein-Drink-Ablauf.
- Neue Einstellung `maxDrinksPerOrder` (Standard 1, höchstens `maxItemsPerOrder`): Annahme, dass es bei einem Freigetränk pro Gast bleiben soll und zusätzliche Artikel Snacks sind. Bevorzugte Gruppen: Drinks nach `drinksPerOrder` der Gruppe, Artikel insgesamt höchstens max(`maxItemsPerOrder`, Gruppen-Drinks).
- Kontingente der Gruppen zählen weiter nur Drinks.

## Snacks und Bezahlung (vorbereitet, Version 1.4.0)

Max wollte das Datenmodell komplett vorbereitet, die Bezahlung selbst ist **nicht** gebaut. Mit `settings.payment.mode = 'none'` (Standard) ändert sich am Ablauf nichts.

* Artikel: `kind` (drink|snack), `priceCents` (null = kostenlos), `vatRate`, `sellerOrgId` (bei Preis Pflicht), `stationId`, `maxPerOrder`, `initialStock` (wird beim Duplizieren als Bestand gesetzt), `allergenCodes` (14 Hauptallergene nach LMIV, zusätzlich zum Freitext). Alte Felder `price`/`station` werden beim Start umgewandelt.
* Kostenpflichtige Artikel sind **nicht gesponsert**, außer im Sponsormodus „pro Drink“ mit ausdrücklicher Zuordnung. Gäste sehen statt der Sponsorzeile den Text `priceLine` („{artikel} · {preis}“).
* Einstellungen: `stations[]`, `currency` (EUR), `maxItemsPerOrder` (1–10, für Gäste ohne Gruppe), `payment { mode: none|manual|sumup_cloud, timing: at_pickup|before_preparation, readers[] }`. Kostenpflichtige Artikel mit Modus „none“ sind ein Prüffehler.
* Bestellung: `payment { status, amountCents, currency, method, clientTransactionId, transactionCode, readerId, paidAt, paidBy, attempts[] }`. Status `free` ohne Preis, sonst `open`. Offene Zahlung sperrt je nach `timing` den Schritt „in Zubereitung/abholbereit“ bzw. „ausgegeben“ (Fehler `payment_open`).
* Positionen haben eigenen Status, `unitPriceCents`, `vatRate`, `sellerOrgId`, `stationId`. Der Bestellstatus wird aus den Positionen abgeleitet (der langsamste offene Schritt zählt).
* Kontingente bevorzugter Gruppen zählen nur Drinks, keine Snacks.
* Storno gibt den Bestand zurück, „Storno zurücknehmen“ zieht ihn wieder ab (nicht bei Testbestellungen).
* SumUp-Schlüssel (API-Key, Merchant-Code) gehören später in `config`/Umgebungsvariablen, nie in die Datenbank (`db.sqlite`/`db.json`). In `readers[]` stehen nur Gerätename, Reader-ID und Verkäufer.
* Seit 1.14.0: SumUp Cloud API mit Abfrage des Zahlstatus (kein Webhook), siehe docs/SUMUP.md. Warenkorb seit 1.13.0. Weiter offen: Erstattung über die App, Trinkgeld.
* Ein Terminal kassiert nur für ein SumUp-Konto. Gemischte Bestellungen (mehrere Verkäufer) gehen am Terminal, wenn alle Verkäufer über dasselbe Konto laufen, und dann nur an Terminals ohne festen Verkäufer; sonst kassiert die Bar je Verkäufer von Hand und sieht einen Hinweis. Zeitlimit für die Karte 2,5 Minuten, nach Abbruch wird noch 10 Minuten nach einem späten Erfolg gesucht; erstattete Bestellungen fasst dieser Abgleich nicht mehr an (Generalprobe 12.12.2026).
* Spendentext: Unter Bestellungen mit Preis oder Pfand steht der „Text nach einem Kauf“, weil „Drink bleibt kostenlos“ dort falsch wäre. Der Monitortext wird nur ersetzt, wenn er der Standardtext ist.
* Adresse der Bestellseite muss auf /m enden (Warnung in der Prüfung); automatisch angehängt wird nichts, damit eigene Pfade (/e/<kurzname>/m) erhalten bleiben.

## Nur Kartenzahlung (Version 1.15.0, Max 2026-12-12)
Grundlage: rechtliche Prüfung vom 2026-12-12 (keine Rechtsberatung). Max hat sich für den Betrieb „nur Karte“ entschieden.
* Erfasst die App auch Barzahlungen, ist sie ein elektronisches Aufzeichnungssystem mit Kassenfunktion (AEAO zu § 146a Nr. 1.2) und braucht TSE, Belegausgabe, DSFinV-K und ELSTER-Meldung. Ein System nur für bargeldlose Zahlungen, vollständig getrennt von Bargeldsystemen, braucht laut BMF-FAQ keine TSE. Deshalb: kein Bargeld in der App.
* „Bezahlt“ von Hand speichert `payment.method = 'card_external'` (Karte an einem anderen Gerät). Alter Wert `manual` bleibt lesbar („von Hand bestätigt“). Es gibt keine eigene Einstellung dafür; die Regel gilt immer.
* Übergänge: bezahlt nur aus offen/fehlgeschlagen; erlassen nur aus offen/fehlgeschlagen; erstattet nur aus bezahlt und nur mit Grund (`refundReason`, `refundedAt`); mit SumUp bezahlt nicht zurück auf offen; erstattet bleibt erstattet. Jede Änderung steht in `payment.attempts` mit `from`, Station und Grund.
* Storno einer bezahlten Bestellung braucht einen Grund (Fehler `reason_required`). Die Zahlung bleibt „bezahlt“; Erstattung ist ein eigener Schritt, weil nicht jedes Storno Geld zurück bedeutet.
* Veranstaltungen mit echten Verkäufen (bezahlt, erstattet oder je bezahlt gewesen; ohne Testbestellungen) lassen sich nicht löschen (Fehler `has_sales`). Annahme: Aufbewahrung 10 Jahre für Aufzeichnungen, daher keine automatische Löschung der Verkaufsdaten. Testbestellungen bleiben löschbar.
* Umsatz-Export `umsaetze.csv`: eine Zeile je Position bezahlter oder erstatteter Bestellungen ohne Test. Netto und Steuer je Position auf Cent gerundet aus dem Brutto. Erlassene Bestellungen sind kein Umsatz und fehlen. Zeit in Ortszeit des Servers. `umsaetze-summen.csv`: je Verkäufer und Steuersatz, Erstattetes in eigener Spalte und nicht im Umsatz.
* Neues Artikelfeld `volume` (Menge für die Preisangabe, höchstens 20 Zeichen). Prüfhinweise (Warnung, kein Fehler): Menge fehlt bei Getränken mit Preis, Steuersatz fehlt bei Artikeln mit Preis.
* Jugendschutz: fester Hinweis „nur ab 18“ für alle alkoholischen Drinks (strenger als nötig für Bier/Wein ab 16, aber einfach und für Cocktails mit Spirituosen richtig). Bar-Marke „ab 18“ für Drink-Positionen ohne „alkoholfrei“ und ohne „ohne Alkohol“.
* Nicht gebaut: Beleg/Kleinbetragsrechnung für Gäste (keine Pflicht im Kartenbetrieb, Beleg kommt von SumUp), Anzeige von Preisen auf dem Abholmonitor (zeigt keine Karte).

## Artikelarten Speise und Fanartikel (Version 1.15.0, Max 2026-12-12)
* `kind`: drink | snack | food | merch. `ITEM_KIND_INFO` gibt Bezeichnung und vorgeschlagenen Steuersatz (Getränk 19, Snack 7, Speise 7, Fanartikel 19). Der Satz wird nur vorgeschlagen, wenn noch keiner gesetzt ist; die Entscheidung bleibt beim Menschen.
* Kein eigener Schalter: Die Art ist ein Feld je Artikel, ohne Auswahl bleibt alles „Getränk“. Fanartikel und Speisen ergeben meist nur mit „Auch kostenpflichtige Artikel“ Sinn, sind aber auch gesponsert möglich (z. B. Gratis-Shirt).
* Alles außer Getränken nutzt die Snack-Sponsortexte, zählt nicht gegen „davon höchstens Drinks“ und geht nie an die Cocktailmaschine. Jugendschutz-Hinweise und „Menge fehlt“-Warnung nur für Getränke.
* Allergene: Warnung (kein Fehler), wenn bei Snack oder Speise weder `allergenCodes` noch Freitext gesetzt sind. Gäste sehen `allergenNames` (aus den Codes) und den Freitext.

## Pfand, Beleg, DATEV, Barcode-Scanner (Version 1.16.0, Max 2026-12-12)
- Max hat aus der SumUp-Vergleichsliste Pfand, DATEV-Export, digitalen Beleg und Barcode-Scanner gewählt, Bezahlen am Gästehandy (2,5 %) bewusst nicht.
- **Pfand nur auf die Karte zurück, nie bar.** Sonst nähme die App Bargeld an und wäre eine Kasse mit TSE-Pflicht. Deshalb gibt es Pfand nur gegen Beleg oder Bestellnummer zurück (auf die Karte der Bestellung); Becher ohne Beleg: kein Geld. Teil-Erstattung über SumUp (`/v0.1/me/refund`), sonst am Kartengerät mit Bestätigung in der App.
- Pfand auch bei gesponserten Drinks: Der Drink bleibt kostenlos, die Bestellung kostet nur das Pfand. Steuersatz des Pfands = Satz des Artikels (Pfand teilt das Schicksal der Hauptleistung), ohne Satz der übliche der Art. Nach einer Pfandrückgabe ist eine volle Erstattung gesperrt, damit nichts doppelt zurückgeht.
- Beleg freiwillig, ohne TSE, unter zufälliger Adresse (144 Bit), öffentlich auch über den Internetzugang. Inhalt nach § 33 UStDV (Kleinbetragsrechnung): Name und Anschrift des Verkäufers, Datum, Menge, Bezeichnung, Endbetrag, Steuersatz. Kein Rufname auf dem Beleg.
- DATEV: Buchungsstapel EXTF 700, Kategorie 21, nur die ersten 14 Standardspalten, Windows-1252. Je Bestellung, Steuersatz und Tag eine Buchung Geldtransit an Erlöse (Automatikkonten SKR 03 8400/8300, SKR 04 4400/4300), Erstattungen und Pfandrückgaben im Haben. Je Verkäufer eine Datei mit eigener Berater- und Mandantennummer. Nicht mit echtem DATEV-Import geprüft: vor dem ersten Einsatz mit der Steuerberatung testen.
- Barcode-Scanner als Tastatur, Enter schließt den Scan ab. Thekenbestellungen dürfen bis zu 10 Artikel haben, die Drink-Grenze bleibt.

## Pfand-Rückgabe: Handy-QR und Becher-Tausch (Version 1.17.0, Max 2026-12-12)
- Max hat nach einer Zweitprüfung „Handy-QR plus Becher-Tausch“ gewählt. Bewusst nicht gebaut: QR-Aufkleber auf dem Becher und nummerierte Becher. Die Erstattung geht ohnehin nur auf die Karte der Bestellung, ein fremder Beleg bringt niemandem Geld; die Bindung Becher → Bestellung brächte kaum Schutz, aber einen Scan je Becher an der Ausgabe.
- **Becher-Tausch ohne Verknüpfung:** Die neue Bestellung verliert das Pfand (`line.depositSwapCents` merkt den Betrag, `depositCents` wird 0), das Pfand der früheren Bestellung bleibt offen. Der Gast hält danach wieder genau einen Becher je offenem Pfand. Annahme: Das Team prüft, dass der Becher abgegeben wird. Tausch nur vor dem Bezahlen.
- **Pfand-QR = Beleg-Adresse.** Kein eigener Code; das Scanfeld der Bar kennt `/beleg/<code>` schon. Das Handy merkt sich bis zu 12 eigene Bestellungen mit Betrag (`cb.deposits` im Browser), bis das Pfand zurück ist; Rückgaben bleiben als Nachweis stehen. Privatmodus oder anderes Handy: dann Suche „♻️ Pfand“ an der Bar nach Rufname oder Nummer.
- **Nachweis für Gäste:** Beleg und Handy-Seite zeigen jede Rückgabe mit Uhrzeit, Stück und Betrag.
- Offen (nicht in der SumUp-Doku): zweite Teil-Erstattung auf dieselbe Zahlung und Erstattung nach der Auszahlung. Lehnt SumUp ab, zeigt die Bar den Grund; dann im SumUp-Konto erstatten und „Am Kartengerät erstattet“ wählen.
- **Selbstbedienung nur mit Bestätigung:** Der Gast meldet die Rückgabe am Handy an (`payment.depositRequest`), erstattet wird erst nach Bestätigung durch das Team. Ohne Bestätigung könnte man sich Pfand holen und den Becher behalten.
- **Pfand spenden** (`settings.payment.depositDonation`, Standard aus, Max' Wunsch): `payment.depositDonations` hält es fest, es wird nichts erstattet, im Umsatz-Export bleibt die Pfand-Zeile stehen. Gäste erst nach der Ausgabe. Annahme: Das einbehaltene Pfand ist Umsatz des Verkäufers mit dem Steuersatz des Artikels, keine Spende im steuerlichen Sinn; mit der Steuerberatung klären.
- Der aktuelle Ablauf steht als Arbeitsstand in `docs/PFAND.md` (Max 2026-12-13: keine endgültige Regel, sondern Dokumentation, die bei der Weiterentwicklung hilft).

## Ausfallsicherung, Stufe 1 (Version 1.19.0, Max 2026-12-13)
- Max will eine Ausfallsicherung für Software und Hardware, Ziel stabile Software mit wenig Komplexität. Entschieden: zuerst Stufe 1 (Wächter, zweite Kopie, SumUp-Prüfung vor Erstattung), danach automatische Übernahme auf ein Ersatzgerät mit Schiedsrichter (Stufe 2, Schalter, Standard aus; ohne Failover bleibt Einzelgerät inklusive Windows).
- **Wächter als eigener Prozess** statt Neustart-Logik im Server: Er hat keine Fachlogik, fasst keine Daten an und erkennt auch Hänger (Prozess lebt, antwortet nicht). Daten sind bei einem harten Beenden sicher (SQLite `synchronous = FULL`). Startfehler (Exit-Code 1 vor der ersten Antwort) werden nicht wiederholt.
- **Prüfung vor jeder SumUp-Pfanderstattung:** Erstattet wird nur, wenn SumUp für die Zahlung nicht mehr Erstattungen führt als die App gebucht hat (`sumup_refund` plus `card_external`). Ist SumUp für die Prüfung nicht erreichbar, wird nicht erstattet, sondern vermerkt (kein Blindflug; die Erstattung selbst ginge dann meist auch nicht). Liefert SumUp zur Transaktion keine Ereignisse, wird wie bisher erstattet. Annahme nach der SumUp-Schnittstellenbeschreibung: Erstattungen stehen in `events` (bzw. `transaction_events`) der Transaktion mit Typ `REFUND`; im Sandbox-Konto zu bestätigen.
- Zweite Sicherungskopie nur als Ordner (`BACKUP_DIR2`), kein Netzlaufwerk-Protokoll und keine Cloud.
