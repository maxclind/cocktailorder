# Annahmen und Entscheidungen

Die Übergabe ließ einige Produktdetails offen bzw. endete nach Abschnitt 4.4. Hier ist festgehalten, wie sie umgesetzt sind und warum. Alles mit ✏️ ist in der Administration änderbar.

## Technik

| Thema | Entscheidung | Begründung |
|---|---|---|
| Plattform | Node.js ≥ 20, **keine npm-Abhängigkeiten**, kein Build-Schritt | Läuft auf jedem Laptop ohne Internet und ohne Installation weiterer Pakete. QR-Codes über die mitgelieferte Bibliothek `qrcode-generator` (MIT). |
| Speicherung | Eine JSON-Datei `data/db.json`, bei jeder Änderung atomar geschrieben (temp + fsync + rename), dazu Sicherungskopien | Bei Messemengen (wenige Tausend Bestellungen) schnell und robust. Eine Bestätigung erscheint erst, wenn die Bestellung auf der Platte steht. |
| Live-Updates | Server-Sent Events, dazu Abfrage alle 7–10 s als Rückfallebene | Funktioniert in Safari auf iPads ohne Zusatzbibliotheken und verbindet sich selbst neu. |
| Zugriffsschutz | Zwei Passwörter statt Benutzerkonten: **Bar-Passwort** für Bar und Ausgabe, **Admin-Passwort** für Administration und Poster (gilt auch für die Bar). Mindestens 10 Zeichen, nicht nur Ziffern, Bar und Admin verschieden. Gespeichert nur als scrypt-Hash; beim ersten Start zufällig erzeugt und einmalig angezeigt. Höchstens 10 Anmeldeversuche je Gerät in 5 Minuten. Sitzung 14 Tage, auch nach Server-Neustart; ein Passwortwechsel meldet die anderen Geräte dieser Rolle ab. Gäste-iPad, Handy und Monitor sind offen. | Wunsch von Max (eine PIN war zu knapp). Die Trennung verhindert, dass ein Bar-iPad an der Theke Zugriff auf die Einrichtung gibt. |
| Öffentlicher Zugang | Wird extern bereitgestellt (Tunnel/Proxy). Der Server erkennt den öffentlichen Hostnamen und liefert dort nur Gästeseiten. | Trennung lokal/öffentlich ohne zweite Anwendung. |
| Schriften und Skripte | Nur Systemschriften, keine externen Skripte, Content-Security-Policy | Vorgabe aus 4.1. |

## Produkt

| Thema | Entscheidung |
|---|---|
| Bestellumfang | **Eine Bestellung = ein Drink** (Vorgabe 4.2). Das Datenmodell speichert trotzdem Positionen (`lines`), siehe „Erweiterbarkeit“. |
| Bestellnummer | `A-001`, `A-002` … ✏️ Präfix (0–2 Großbuchstaben). Eindeutig je Veranstaltung, identische Schreibweise auf iPad, Bar und Monitor. Testbestellungen im Entwurf haben eigene Nummern `T-001` … und werden beim Öffnen gelöscht. Thekenbestellungen nutzen denselben Nummernkreis. |
| Sponsortext | Karte: „Ein Drink von {sponsoren}“. Bestätigung **und** Barkarte zeigen denselben gespeicherten Satz: „Dein {drink} geht aufs Haus. Gesponsert von {sponsoren}.“ ✏️ Der Platzhalter `{sponsoren}` ist Pflicht. Mehrere Namen werden zu „A und B“ bzw. „A, B und C“ verbunden. |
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

## Erweiterbarkeit (Snacks, Bezahlung)

Nach der Prüfung im separaten Strang ist das Datenmodell schon vorbereitet, die Oberfläche bleibt bei einem Drink pro Bestellung und Bezahlung ist **nicht** umgesetzt:

* Artikel haben `kind` (`drink` | `snack`, im Admin wählbar), `station` (Thekenfilter, Standard `bar`), `stock` (optionaler Bestand) und `price` (`null` = kostenlos).
* Bestellungen bestehen aus Positionen `lines[]` mit eigenem Sponsor-Schnappschuss, Station, Menge und Preis, dazu `payment: { status: 'free' }`.
* Kennzahlen rechnen bereits über Positionen und Mengen.

Für Mehrfachauswahl, Stationsfilter in der Bar oder SumUp-Bezahlung müssen vor allem Gäste-Oberfläche, Bar-Filter und ein Bezahlstatus ergänzt werden. Das Speicherformat bleibt.
