# Cocktailmaschine (CocktailBerry) anbinden

Die App ist so vorbereitet, dass eine CocktailBerry-Maschine auf zwei Wegen angeschlossen werden kann (Stand der Maschinen-Anbindung: 1.12.0). Welcher Weg es wird, ist noch offen. Die Rückmeldung des CocktailBerry-Entwicklers (19.12.2026) hält die API über Versionen stabil, sieht in ihr „am meisten Freiheiten“ und hält beide Wege für möglich. Bis eine echte Maschine steht, lässt sich alles mit der **nachgebauten Maschine** üben.

Einschalten: Administration → Grunddaten → „Cocktailmaschine und Zutatenbestand“, dann Bereich „Maschine & Zutaten“.

## Betriebsarten

| Anbindung | Was passiert |
|---|---|
| Keine Maschine | Die Bar mixt von Hand. Bestand, Größe/Stärke und Rangliste funktionieren trotzdem. |
| Nachgebaute Maschine | Simulator im Server. Jeder Auftrag dauert `MACHINE_SIM_MS` (Standard 8 s) und meldet 5 Zwischenstände. An der Bar: Glas wegnehmen, Ausfall, nächster Drink scheitert. |
| CocktailBerry-Addon (Weg B) | Ein Addon auf der Maschine fragt hier nach dem nächsten Auftrag und meldet Fortschritt und Füllstände. Die Maschine braucht nur ausgehende Verbindungen zum Stand-Server. |
| Direkt (Weg A) | Die App ruft die CocktailBerry-Schnittstelle selbst auf (`POST /api/cocktails/prepare/{id}`, Status per WebSocket). Gerüst, noch nicht mit echter Maschine geprüft; Anmeldung der Schnittstelle ist noch offen. |

Unabhängig davon zählt der **Webhook** (Weg C) Drinks mit, die jemand direkt an der Maschine wählt.

## Warteschlange

- Es ist immer höchstens ein Auftrag bei der Maschine. Bevorzugte Gruppen zuerst, sonst nach Eingang.
- Mit Bezahlung „vor der Zubereitung“ geht ein Auftrag erst nach der Zahlung an die Maschine.
- Beim Senden wechselt die Bestellung auf „in Zubereitung“ (von „Maschine“). Meldet die Maschine „fertig“, wird sie „abholbereit“ (abschaltbar; beim Ablauf „Direkt“ bleibt sie, die Bar gibt aus).
- Antwortet die Maschine 10 Minuten nicht, gilt der Auftrag als Fehler. Die Bar kann ihn erneut senden oder von Hand mixen.
- Storniert die Bar, wird ein laufender Auftrag gestoppt.

## Schnittstelle für das Addon

Alle Aufrufe mit `Authorization: Bearer <MACHINE_TOKEN>`. Ohne gesetzten Schlüssel antwortet der Server mit 503, über die öffentliche Adresse (Internet) mit 404.

`GET /api/machine/next` → `{ job: null }` oder

```json
{ "job": { "jobId": "job_…", "orderNumber": "A-012", "cocktailName": "Gin Tonic",
  "volumeMl": 250, "alcoholFactor": 1, "virgin": false, "requireGlass": true,
  "team": "verdigado", "ingredients": [{ "name": "Gin", "ml": 50, "hand": false }] } }
```

`POST /api/machine/jobs/{jobId}` mit `{ "state": "preparing", "progress": 40 }`, `{ "state": "done" }` oder `{ "state": "error", "message": "Kein Glas", "code": "no_glass" }`.

`POST /api/machine/levels` mit `{ "bottles": [{ "name": "Gin", "levelMl": 430, "capacityMl": 700 }] }`. Die CocktailBerry-Feldnamen `fill_level` und `bottle_volume` gehen auch. Was nicht mehr gemeldet wird, steckt nicht mehr in der Maschine (Rest zählt als angebrochen).

`POST /api/machine/cocktails` (Webhook) mit `{ "name": "Gin Tonic", "volume": 250 }`. Legt eine Bestellung `MA-…` an (gleich „ausgegeben“), bucht Bestand ab und zählt in Auswertung und Rangliste. Aufträge, die die App selbst geschickt hat, werden innerhalb von 5 Minuten erkannt und nicht doppelt gezählt.

Skizze für das Addon (Python, als CocktailBerry-Addon im „cocktail trigger loop“): alle 2 s `next` abfragen; bei einem Auftrag Rezept mit `volumeMl`, `alcoholFactor` und `virgin` über `prepare()` auslösen, Fortschritt und Ergebnis melden; nach jedem Drink `levels` senden.

## Zutatenbestand

- Verfügbarkeit hängt am **Gesamtbestand** je Zutat: volle Flaschen im Lager + angebrochen an der Bar + Flasche in der Maschine. Die Maschinenflasche allein macht nie „ausverkauft“, sie erzeugt nur den Hinweis „Flasche wechseln“.
- Abbuchung nach Rezept (Größe und Stärke eingerechnet). Maschinen-Drinks zuerst aus der Maschinenflasche, sonst aus der angebrochenen Flasche; reicht die nicht, wird eine volle angebrochen. Storno gibt genau das zurück.
- „Flasche gewechselt“: Rest der alten Flasche → angebrochen, eine volle aus dem Lager → Maschine. Bei direkter Anbindung meldet die App der Maschine den Wechsel (`/api/bottles/refill`).
- Beim Duplizieren einer Veranstaltung bleiben die Zutaten, die Mengen werden 0.

## Bezahlung an genau einer Stelle

CocktailBerry kann selbst kassieren (NFC-Guthaben, SumUp). „Wer kassiert?“ legt fest, ob die App oder die Maschine kassiert. Steht dort „Maschine“ und ist in der App eine Bezahlart eingeschaltet, meldet die Prüfung einen Fehler.

## Umgebungsvariablen

| Variable | Bedeutung |
|---|---|
| `MACHINE_TOKEN` | Schlüssel für Addon und Webhook (mindestens 16 Zeichen, zufällig). Nie in die Datenbank. |
| `MACHINE_SIM_MS` | Dauer eines Drinks in der nachgebauten Maschine (Standard 8000). |
| `COCKTAILBERRY_PASSWORD` | Passwort der CocktailBerry-Schnittstelle bei direkter Anbindung. |
| `COCKTAILBERRY_AUTH_HEADER` | Header, in dem das Passwort mitgeht (Standard `x-master-key`, siehe unten). |

## Anmeldung an der CocktailBerry-Schnittstelle (Stand 19.12.2026)

Gelesen in `src/api/middleware.py` und `src/api/routers/cocktails.py` von CocktailBerry (Zweig `master`, noch nicht an einer laufenden Maschine geprüft):

- `POST /api/cocktails/prepare/{id}` ist „Maker-geschützt“. Ist in CocktailBerry kein Maker-Passwort gesetzt oder der Bereich nicht gesperrt, braucht der Aufruf keine Anmeldung.
- Sonst genügt der Header `x-maker-key` (Maker-Passwort) **oder** `x-master-key` (Master-Passwort; es ersetzt das Maker-Passwort). Der Standard `x-master-key` dieser App funktioniert deshalb.
- Der CocktailBerry-Entwickler nannte in seiner Rückmeldung den Header `x-api-key`. Im Quellcode kommt er nicht vor. Vor dem ersten Test an einer echten Maschine bei ihm nachfragen.
