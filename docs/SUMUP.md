# Kartenzahlung mit SumUp-Terminals (Solo)

Stand 1.14.0. Die Bar startet die Zahlung aus der App: Der Betrag erscheint auf dem SumUp Solo, der Gast hält die Karte hin, die Bestellung steht danach von selbst auf „bezahlt“. Grundlage ist die SumUp Cloud API ([Dokumentation](https://developer.sumup.com/terminal-payments/cloud-api)).

Voraussetzungen: „Auch kostenpflichtige Artikel“ in den Grunddaten, Artikel mit Preis und Verkäufer, unter „Drinks & Kategorien“ die Bezahlung „SumUp-Kartenterminal (Solo)“. **Server und Terminal brauchen Internet.** Ohne Internet kassiert die Bar wie bisher von Hand („Bar bezahlt“).

## 1. Zugang einrichten (einmalig)

Im SumUp-Händlerkonto unter Entwickler bzw. „API-Schlüssel“ einen geheimen Schlüssel (`sup_sk_…`) anlegen und den Händlercode (Merchant Code, beginnt mit `M`) notieren. Die Schlüssel stehen **nie** in der Datenbank, sie werden beim Start gesetzt.

Ein Konto für alle Verkäufer:

```
set SUMUP_API_KEY=sup_sk_...
set SUMUP_MERCHANT_CODE=MXXXXXXX
node server\index.js
```

Eigenes Konto je Verkäufer (Schlüssel = ID, Kurzname oder Name der Organisation):

```
SUMUP_ACCOUNTS={"verdigado": {"apiKey": "sup_sk_...", "merchantCode": "M..."}, "netzbegrünung": {"apiKey": "sup_sk_...", "merchantCode": "M..."}}
```

oder dasselbe JSON in einer Datei außerhalb von `data/` und `SUMUP_ACCOUNTS_FILE=C:\pfad\sumup.json`. Ein Verkäufer ohne eigenes Konto nutzt `SUMUP_API_KEY`/`SUMUP_MERCHANT_CODE`, falls gesetzt.

Zum Testen ohne echtes Geld: SumUp-Sandbox-Konto mit dem virtuellen Solo (virtual-solo.sumup.com).

Optional: `SUMUP_APP_ID` und `SUMUP_AFFILIATE_KEY` (Zuordnung der Zahlungen zu dieser App), `SUMUP_API_URL` (Standard `https://api.sumup.com`).

## 2. Terminal koppeln

Administration → „Drinks & Kategorien“ → „Kartenterminals (SumUp Solo)“:

- Am Solo: Menü → Verbindungen → API → Verbinden. Der Code gilt 5 Minuten.
- Code, Name und „Kassiert für“ eintragen, „Koppeln“.
- Schon bei SumUp gekoppelte Terminals holt „Bei SumUp gekoppelte Terminals übernehmen“.
- „Zustand prüfen“ zeigt online/offline und Akku.

Mit mehreren Stationen lässt sich jedes Terminal einer Station zuordnen.

## 3. An der Bar

- Offene Zahlung: **💳 Karte am Terminal** (bei mehreren passenden Terminals ein Knopf je Terminal). Die Karte zeigt „Terminal wartet auf die Karte …“ mit **Abbrechen**.
- Ergebnis: Der Server fragt alle 3 Sekunden bei SumUp nach (`client_transaction_id`) und speichert bei Erfolg Transaktionscode und Transaktions-ID; beide stehen im Umsatz-Export zum Abgleich mit dem SumUp-Konto. Erfolgreich → „bezahlt“; abgelehnt, am Terminal abgebrochen oder nach 2,5 Minuten ohne Karte → „fehlgeschlagen“ mit Grund, dann erneut starten oder an einem anderen Kartengerät kassieren.
- Beschreibung der Zahlung bei SumUp (seit 1.15.0): Bestellnummer und kostenpflichtige Artikel mit Preis, z. B. „A-001: 2× Mule 4,50; 1× Brezel 2,50“, höchstens 100 Zeichen, sonst mit „…“ gekürzt. Die SumUp-Schnittstelle nimmt keine Positionen oder Steuersätze an, nur Betrag und diesen Text. Steuersätze und Netto liefert der Umsatz-Export der App.
- Bricht die Bar ab und der Gast zahlt trotzdem noch, zählt die Zahlung (es wird 10 Minuten nachgeschaut).
- Terminal offline oder kein Internet: klare Meldung, die Bestellung bleibt offen. **Karte anderes Gerät** (z. B. mit der SumUp-App kassiert) und **Erlassen** gehen immer. Bargeld nimmt die App seit 1.15.0 nicht an.
- Bestellungen mit Artikeln verschiedener Verkäufer: Laufen alle Verkäufer über ein gemeinsames Konto (`SUMUP_API_KEY`), kassiert ein Terminal ohne festen Verkäufer („alle Verkäufer“) die ganze Bestellung. Haben Verkäufer eigene Konten (`SUMUP_ACCOUNTS`), geht das nicht (ein Terminal gehört zu einem Konto); die Bar zeigt dann einen Hinweis und kassiert je Verkäufer an dessen Kartengerät („Karte anderes Gerät“).
- Geht die Antwort auf den Terminal-Start verloren (Netz, Serverwechsel), sucht der Server die Zahlung in der Zahlungsliste des Händlerkontos (`GET /v2.1/merchants/{code}/transactions/history?oldest_time=…`): gleicher Betrag, passende Zeit, nicht schon einer anderen Bestellung zugeordnet. In der Sandbox (2026-12-14) enthielt nur diese Liste Terminal-Zahlungen, `/v0.1/me/transactions/history` keine. Die Einträge tragen `client_transaction_id`; Erstattungen stehen als eigene Einträge mit `type` REFUND darin.
- Vor einer Pfanderstattung liest der Server die Ereignisse der Zahlung (`GET /v2.1/merchants/{code}/transactions?id=…`, `events` mit `type` REFUND). In der Sandbox bestätigt, auch für zwei Teilerstattungen.
- Eine erfasste Erstattung („Geld erstattet? Festhalten …“) bleibt bestehen, auch wenn der Abgleich danach noch einmal „erfolgreich“ von SumUp liest.

Der Stand-Server braucht keine aus dem Internet erreichbare Adresse: Er fragt das Ergebnis selbst ab, statt auf einen Rückruf (`return_url`) zu warten.

## Noch nicht enthalten

Volle Erstattungen über die Schnittstelle (in der SumUp-App erstatten, in der App „Geld erstattet? Festhalten …“ mit Grund), Trinkgeld, Belege per E-Mail.

## Pfandrückgabe (seit 1.16.0)

Für Pfand erstattet die App eine Teilsumme über `POST /v0.1/me/refund/{Transaktions-ID}` mit `{"amount": 2.00}` (Betrag in Euro, Antwort 204). SumUp nennt dafür in der Doku einen Zugang über den Autorisierungsablauf; ob ein geheimer API-Schlüssel reicht, ist mit dem Sandbox-Konto noch zu prüfen. Lehnt SumUp ab, zeigt die Bar den Grund, und das Team erstattet in der SumUp-App und bestätigt „Am Kartengerät erstattet“. Bargeld gibt es nie zurück.
