'use strict';
// Planung Etappe 3 (1.21.0): Warenkorb im Veranstaltungspaket, Reste zählen in der Veranstaltung,
// Verbrauchsdatei zurück in die Planung, Soll aus Verkäufen gegen gezählten Verbrauch.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Z = require('../planung/server/zutaten');
const K = require('../planung/server/katalog');
const V = require('../vertrag/paket');
const VB = require('../vertrag/verbrauch');
const D = require('../server/domain');
const U = require('../server/uebernahme');
const W = require('../server/warenkorb');
const { createPlanungApp } = require('../planung/server/app');
const aufraeumen = require('./aufraeumen');

const ZUTATEN = [
  { id: 'ing_gin00001', name: 'Gin', alkoholVol: 40, kalkulation: { gebinde: 700, preisCents: 2100 } },
  { id: 'ing_tonic001', name: 'Tonic', alkoholVol: 0, kalkulation: { gebinde: 1000, preisCents: 300 } },
  { id: 'ing_eis00001', name: 'Eiswürfel', art: 'material', einheit: 'g', kalkulation: { gebinde: 2000, preisCents: 400 } },
  { id: 'ing_glas0001', name: 'Glas', art: 'material', einheit: 'stueck', mehrweg: true, kalkulation: { gebinde: 1, preisCents: 300 } },
].map((z) => Z.normalizeIngredient(z));
const GT = K.normalizeProduct({ name: 'Gin Tonic', recipe: { gefaess: 'Glas', eisGlas: { name: 'Eiswürfel', menge: 150, einheit: 'g' }, items: [{ name: 'Gin', menge: 4, einheit: 'cl' }, { name: 'Tonic', menge: 16, einheit: 'cl' }] } });
const BREZEL = K.normalizeProduct({ name: 'Brezel', kind: 'snack', purchaseCents: 60 });

test('Warenkorb: Bedarf aus Stückzahl, Reserve, Eis-Zuschlag, ganze Gebinde; Mehrweg muss mit, kostet nichts; Zukaufware als Stück', () => {
  const w = K.warenkorbAus([GT, BREZEL], ZUTATEN, { stueck: { [GT.id]: 100, [BREZEL.id]: 40 }, reserveProzent: 10, eisZuschlagProzent: 20 });
  const by = Object.fromEntries(w.zeilen.map((z) => [z.name, z]));
  assert.deepEqual([by.Gin.bedarf, by.Gin.gebindeAnzahl, by.Gin.menge], [4000, 7, 4900], '4 l + 10 % = 4,4 l → 7 Flaschen');
  assert.deepEqual([by.Tonic.bedarf, by.Tonic.gebindeAnzahl], [16000, 18]);
  assert.deepEqual([by['Eiswürfel'].bedarf, by['Eiswürfel'].gebindeAnzahl], [18000, 10], '15 kg + 20 % Eis-Zuschlag = 18 kg, + 10 % Reserve → 10 Säcke');
  assert.deepEqual([by.Glas.menge, by.Glas.mehrweg], [110, true]);
  assert.deepEqual([by.Brezel.art, by.Brezel.menge, by.Brezel.gebinde, by.Brezel.kostenCents], ['artikel', 44, null, 2640]);
  assert.equal(w.summeCents, 14700 + 5400 + 4000 + 2640, 'Mehrweg-Gläser nicht in der Summe');
  const leer = K.warenkorbAus([GT], ZUTATEN, { stueck: {} });
  assert.deepEqual([leer.zeilen.length, leer.warnungen.length], [0, 1]);
  const x = K.normalizeProduct({ name: 'X', recipe: { items: [{ name: 'Unbekannt', menge: 2, einheit: 'cl' }] } });
  const fehlt = K.warenkorbAus([x], ZUTATEN, { stueck: { [x.id]: 1 } });
  assert.match(fehlt.warnungen.join(), /„Unbekannt“ steht nicht in der Zutatenliste/);
});

test('Paket mit Warenkorb: Vertrag prüft die Zeilen, Veranstaltung übernimmt ihn, zählt Reste und schreibt die Verbrauchsdatei', () => {
  const w = K.warenkorbAus([GT], ZUTATEN, { stueck: { [GT.id]: 100 }, reserveProzent: 0, eisZuschlagProzent: 0 });
  const paket = K.paketAus([GT], ZUTATEN, { warenkorb: w });
  assert.equal('kostenCents' in paket.warenkorb[0], false, 'Kosten bleiben in der Planung');
  const g = V.pruefePaket(JSON.parse(JSON.stringify(paket)));
  assert.ok(g.ok, g.fehler.join());
  assert.equal(g.paket.warenkorb.length, 4);
  const kaputt = JSON.parse(JSON.stringify(paket));
  kaputt.warenkorb[0].einheit = 'Fass';
  kaputt.warenkorb.push({ ...kaputt.warenkorb[1] });
  assert.match(V.pruefePaket(kaputt).fehler.join(), /unbekannte Einheit „Fass“[\s\S]*doppelt/);

  const ev = D.emptyEvent('Messe');
  const v = U.vorschau(ev, g);
  assert.deepEqual(v.warenkorb, { zeilen: 4, ersetzt: false });
  U.importieren(ev, g, '2026-12-14T10:00:00Z');
  assert.equal(ev.warenkorb.zeilen.length, 4);
  assert.equal(ev.warenkorb.zeilen[0].rest, null);
  const gin = ev.warenkorb.zeilen.find((z) => z.name === 'Gin');
  assert.deepEqual(W.zaehlungSpeichern(ev, { [gin.id]: -1 }, 'x'), ['Gin: Rest muss eine Zahl ab 0 sein.']);
  assert.deepEqual(W.zaehlungSpeichern(ev, { [gin.id]: 1400 }, '2026-12-14T20:00:00Z'), []);
  assert.equal(ev.warenkorb.gezaehltAm, '2026-12-14T20:00:00Z');

  const drink = ev.drinks[0];
  const orders = [
    { status: 'picked_up', lines: [{ itemId: drink.id, name: 'Gin Tonic', quantity: 1 }] },
    { status: 'picked_up', lines: [{ itemId: drink.id, name: 'Gin Tonic', quantity: 2, choice: { virgin: true } }] },
    { status: 'cancelled', lines: [{ itemId: drink.id, name: 'Gin Tonic' }] },
    { test: true, status: 'picked_up', lines: [{ itemId: drink.id, name: 'Gin Tonic' }] },
  ];
  const datei = W.verbrauchsdatei(ev, orders, '2026-12-14T21:00:00Z');
  const vb = VB.pruefeVerbrauch(JSON.parse(JSON.stringify(datei)));
  assert.ok(vb.ok, vb.fehler.join());
  const zg = vb.abschluss.warenkorb.find((z) => z.name === 'Gin');
  assert.deepEqual([zg.menge, zg.rest, zg.verbrauch], [4200, 1400, 2800]);
  assert.equal(vb.abschluss.warenkorb.find((z) => z.name === 'Tonic').verbrauch, null, 'nicht gezählt');
  assert.deepEqual(vb.abschluss.verkauft, [{ artikelId: drink.id, catalogId: GT.id, name: 'Gin Tonic', anzahl: 3, ohneAlkohol: 2 }]);
  assert.equal(W.verbrauchsdatei(ev, orders, 'y').abschlussId, datei.abschlussId, 'gleiche Kennung je Veranstaltung');

  // Planung: Soll aus Verkäufen (ohne Alkohol ohne Gin) gegen gezählten Verbrauch
  const a = K.verbrauchAuswerten(vb.abschluss, [GT], ZUTATEN);
  const ag = a.zeilen.find((z) => z.name === 'Gin');
  assert.deepEqual([ag.soll, ag.differenz], [40, 2760]);
  assert.equal(a.zeilen.find((z) => z.name === 'Tonic').soll, 480);
  assert.equal(a.verkauftGesamt, 3);
  assert.match(VB.pruefeVerbrauch({ ...datei, typ: 'x' }).fehler.join(), /Falscher Dateityp/);

  // Kopie der Veranstaltung startet ohne Warenkorb
  assert.equal(D.duplicateEvent(ev).warenkorb, null);
});

test('Planungsprogramm: Warenkorb-Vorschau, Paket mit Warenkorb, Verbrauch einlesen, Vorschlag aus Verkaufszahlen', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-planung-wk-'));
  const app = createPlanungApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.close(); app.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body) => { const res = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }); return { status: res.status, data: await res.json() }; };
  await call('POST', '/api/zutaten', { zutat: { name: 'Gin', kalkulation: { gebinde: 700, preisCents: 2100 } } });
  const p = (await call('POST', '/api/rezepte', { product: { name: 'Gin Tonic', initialStock: 50, recipe: { items: [{ name: 'Gin', menge: 4, einheit: 'cl' }] } } })).data.product;
  let r = await call('GET', '/api/planung');
  assert.deepEqual(r.data.warenkorbEinstellungen, { reserveProzent: 10, eisZuschlagProzent: 20 });
  assert.equal((await call('PUT', '/api/einstellungen', { reserveProzent: '5' })).data.warenkorbEinstellungen.reserveProzent, 5);
  assert.equal((await call('PUT', '/api/einstellungen', { reserveProzent: 500 })).status, 400);
  r = await call('POST', '/api/warenkorb', { productIds: [p.id], stueck: { [p.id]: 100 } });
  assert.deepEqual([r.data.zeilen[0].bedarf, r.data.zeilen[0].gebindeAnzahl], [4000, 6], '4 l + 5 % = 4,2 l → 6 Flaschen');
  r = await call('POST', '/api/paket', { productIds: [p.id], stueck: { [p.id]: 100 } });
  assert.equal(r.data.paket.warenkorb[0].menge, 4200);
  assert.deepEqual((await call('POST', '/api/paket', { productIds: [p.id] })).data.paket.warenkorb, [], 'ohne Stückzahlen kein Warenkorb');

  const ev = D.emptyEvent('Messe Mai');
  const g = V.pruefePaket(JSON.parse(JSON.stringify(r.data.paket)));
  U.importieren(ev, g);
  W.zaehlungSpeichern(ev, { [ev.warenkorb.zeilen[0].id]: 700 }, '2026-12-14T20:00:00Z');
  const datei = W.verbrauchsdatei(ev, [{ status: 'picked_up', lines: [{ itemId: ev.drinks[0].id, name: 'Gin Tonic', quantity: 80 }] }], '2026-12-14T21:00:00Z');
  r = await call('POST', '/api/verbrauch', { datei });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ersetzt, false);
  const a = r.data.planung.abschluesse[0];
  assert.deepEqual([a.zeilen[0].verbrauch, a.zeilen[0].soll, a.zeilen[0].differenz, a.zeilen[0].differenzProzent], [3500, 3200, 300, 9.4]);
  assert.deepEqual(r.data.planung.products[0].zuletztVerkauft, { anzahl: 80, veranstaltung: 'Messe Mai' });
  assert.equal((await call('POST', '/api/verbrauch', { datei })).data.ersetzt, true, 'gleiche Veranstaltung ersetzt');
  assert.equal((await call('POST', '/api/verbrauch', { datei: { typ: 'veranstaltungspaket' } })).status, 400);
  r = await call('DELETE', `/api/verbrauch/${datei.abschlussId}`);
  assert.deepEqual([r.data.planung.abschluesse.length, r.data.planung.products[0].zuletztVerkauft], [0, null]);
});
