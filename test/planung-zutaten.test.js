'use strict';
// Planung Etappe 2 (1.20.0): Grundeinheit ml/g/Stück, eigene Portionen, Einkaufsquellen,
// Kalkulationspreis von Hand oder aus Quelle, Preisimport aus CSV mit Vorschau.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const Z = require('../planung/server/zutaten');
const K = require('../planung/server/katalog');
const V = require('../vertrag/paket');
const { createPlanungApp } = require('../planung/server/app');
const aufraeumen = require('./aufraeumen');

const ANGO = Z.normalizeIngredient({ name: 'Angostura', einheit: 'ml', portionen: [{ name: 'Sprühstoß', menge: '0,1' }, { name: 'ml', menge: 5 }], kalkulation: { gebinde: 200, preisCents: 1200 } });
const LIMETTE = Z.normalizeIngredient({ name: 'Limette', einheit: 'stueck', quellen: [{ haendler: 'Markt', gebinde: 10, preisCents: 300 }, { haendler: 'Großhandel', gebinde: 50, preisCents: 1000 }] });
const ZUCKER = Z.normalizeIngredient({ name: 'Zucker', einheit: 'g', kalkulation: { gebinde: 1000, preisCents: 150 } });

test('Zutat: alte Form wird übernommen, Portionen ohne feste Einheitsnamen, Kalkulationspreis aus Quelle oder von Hand', () => {
  const alt = Z.normalizeIngredient({ id: 'ing_alt1', name: 'Rum', packSizeMl: 700, packPriceCents: 1400 });
  assert.deepEqual([alt.einheit, alt.kalkulation.gebinde, alt.kalkulation.preisCents, alt.kalkulation.quelleId], ['ml', 700, 1400, null]);
  assert.deepEqual(Z.kalkPreis(alt), { gebinde: 700, preisCents: 1400, quelle: null });
  assert.deepEqual(ANGO.portionen, [{ name: 'Sprühstoß', menge: 0.1 }], '„ml“ ist keine eigene Portion');
  assert.equal(Z.kalkPreis(LIMETTE), null, 'ohne Wahl kein Preis');
  const mitQuelle = Z.normalizeIngredient({ ...LIMETTE, kalkulation: { quelleId: LIMETTE.quellen[1].id } });
  assert.deepEqual(Z.kalkPreis(mitQuelle), { gebinde: 50, preisCents: 1000, quelle: 'Großhandel' });
  assert.equal(Z.normalizeIngredient({ ...LIMETTE, kalkulation: { quelleId: 'qul_gibtsnicht' } }).kalkulation.quelleId, null);
  assert.equal(Z.normalizeQuelle({ link: 'javascript:alert(1)' }).link, '', 'nur http(s)-Links');
});

test('Rezept: Mengen in cl, Portionen, Stück und g; Einheit muss zur Zutat passen; Text und Paket für die Veranstaltung', () => {
  const rum = Z.normalizeIngredient({ name: 'Weißer Rum', kalkulation: { gebinde: 700, preisCents: 1400 } });
  const limette = Z.normalizeIngredient({ ...LIMETTE, kalkulation: { quelleId: LIMETTE.quellen[0].id } });
  const p = K.normalizeProduct({ name: 'Old Cuban', recipe: { items: [
    { name: 'Weißer Rum', menge: 4, einheit: 'cl', alcohol: 40 },
    { name: 'Angostura', menge: 2, einheit: 'Sprühstoß' },
    { name: 'Limette', menge: '0,5', einheit: 'Stück' },
    { name: 'Zucker', menge: 10, einheit: 'g' },
    { name: 'Zucker', menge: 1, einheit: 'cl' },
  ] } });
  assert.equal(p.recipe.amounts, '4 cl Weißer Rum, 2 Sprühstoß Angostura, 0,5 Stück Limette, 10 g Zucker, 1 cl Zucker', 'Text für die Bar aus den Zeilen');
  const cost = K.costOf(p, [rum, ANGO, limette, ZUCKER]);
  // 80 (Rum) + 1,2 (2 × 0,1 ml Angostura) + 15 (½ Limette) + 1,5 (10 g Zucker) = 97,7
  assert.equal(cost.costCents, 98);
  assert.deepEqual(cost.einheitFehler, ['Zucker: cl passt nicht zu g']);
  assert.deepEqual(cost.missing, ['Zucker']);
  // Alte Rezeptzeilen mit amountMl rechnen weiter
  assert.equal(K.costOf(K.normalizeProduct({ name: 'x', recipe: { items: [{ name: 'Weißer Rum', amountMl: 40 }] } }), [rum]).costCents, 80);

  const paket = K.paketAus([{ ...p, rev: 1 }], [rum, ANGO, limette, ZUCKER]);
  const g = V.pruefePaket(JSON.parse(JSON.stringify(paket)));
  assert.ok(g.ok, g.fehler.join(' '));
  const items = g.paket.artikel[0].felder.recipe.items;
  assert.deepEqual(items.map((x) => [x.name, x.amountMl, x.hand]), [['Weißer Rum', 40, false], ['Angostura', 0, true], ['Limette', 0, true], ['Zucker', 0, true], ['Zucker', 0, true]], 'Veranstaltung bekommt ganze ml; Rest von Hand');
  assert.equal(g.paket.artikel[0].felder.recipe.amounts, p.recipe.amounts);
  assert.equal(g.paket.artikel[0].kostenStatus, 'teilweise');
});

test('CSV-Preisimport: Vorschau, Gebinde mit Einheit, gleiche Quelle aktualisiert, neue Zutat, Fehlerzeilen', () => {
  const rum = Z.normalizeIngredient({ name: 'Weißer Rum', quellen: [{ haendler: 'Metro', gebinde: 700, preisCents: 1400 }] });
  rum.kalkulation.quelleId = rum.quellen[0].id;
  const csv = [
    '﻿Zutat;Händler;Gebinde;Einheit;Preis;Link;Datum;Notiz',
    'Weißer Rum;Metro;0,7;l;15,49 €;https://example.org/rum;13.12.2026;Angebot',
    'Weißer Rum;Getränkemarkt;1;l;19,99;;2026-12-13;',
    'weißer rum;metro;700;ml;15,49;;;',
    'Limette;Markt;10;Stück;2,99;;;',
    'Zucker;;1;kg;1,49;;;',
    'Weißer Rum;Metro;700;g;9;;;',
    ';Metro;1;l;2;;;',
    'Soda;Metro;;l;2;;;',
    'Tonic;"Laden; Nord";1;l;"1,20";;;',
  ].join('\n');
  const r = Z.quellenImport(csv, [rum]);
  assert.ok(r.ok);
  assert.deepEqual(r.zeilen.map((z) => z.aktion), ['aktualisiert', 'neu', 'gleich', 'neu', 'neu', 'fehler', 'fehler', 'fehler', 'neu']);
  assert.match(r.zeilen[5].fehler, /g passt nicht zur Zutat \(ml\)/);
  assert.match(r.zeilen[6].fehler, /Zutat fehlt/);
  assert.match(r.zeilen[7].fehler, /Gebinde/);
  assert.equal(r.zeilen[0].kalkulation, true, 'gewählte Quelle: Kalkulation ändert sich');
  assert.deepEqual(r.zusammenfassung, { neueZutaten: 3, neueQuellen: 4, aktualisiert: 1, gleich: 1, fehler: 3, kalkulationGeaendert: 4 });
  const neuRum = r.geaendert.find((x) => x.id === rum.id);
  assert.deepEqual(neuRum.quellen.map((q) => [q.haendler, q.gebinde, q.preisCents, q.datum]), [['Metro', 700, 1549, '2026-12-13'], ['Getränkemarkt', 1000, 1999, '2026-12-13']]);
  assert.equal(Z.kalkPreis(neuRum).preisCents, 1549);
  const limette = r.geaendert.find((x) => x.name === 'Limette');
  assert.deepEqual([limette.einheit, Z.kalkPreis(limette).preisCents], ['stueck', 299], 'neue Zutat: Einheit aus der Zeile, erste Quelle wird Kalkulationspreis');
  assert.deepEqual([r.geaendert.find((x) => x.name === 'Zucker').einheit, r.geaendert.find((x) => x.name === 'Zucker').quellen[0].gebinde], ['g', 1000]);
  assert.equal(r.geaendert.find((x) => x.name === 'Tonic').quellen[0].haendler, 'Laden; Nord', 'Anführungszeichen mit Trenner');
  assert.equal(rum.quellen[0].preisCents, 1400, 'Vorschau ändert die Eingabe nicht');
  assert.equal(Z.quellenImport('Zutat;Preis\nRum;3', []).ok, false, 'Pflichtspalten');
  assert.equal(Z.quellenImport('', []).ok, false);
  // Komma als Trenner
  assert.equal(Z.quellenImport('Zutat,Gebinde,Preis\nSaft,1000,2.49', [], { neueZutatenEinheit: 'ml' }).geaendert[0].quellen[0].preisCents, 249);
});

test('Planungsprogramm: Zutaten einzeln, Kalkulation im Formular, CSV-Import mit Vorschau', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-zutaten-'));
  const app = createPlanungApp({ dataDir: dir });
  await new Promise((res) => app.server.listen(0, '127.0.0.1', res));
  t.after(() => { app.server.close(); app.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    return { status: res.status, data: await res.json() };
  };
  // Alte Zutat (Form vor 1.20.0) direkt in der Datei: wird beim Lesen umgestellt
  app.store.putMany([{ id: 'ing_alt001', type: 'ingredient', name: 'Weißer Rum', packSizeMl: 700, packPriceCents: 1400 }]);
  let r = await call('GET', '/api/planung');
  assert.deepEqual(r.data.ingredients[0].preis, { gebinde: 700, preisCents: 1400, quelle: null });

  r = await call('POST', '/api/zutaten', { zutat: { name: 'Angostura', einheit: 'ml', portionen: [{ name: 'Sprühstoß', menge: 0.1 }], quellen: [{ haendler: 'Bar-Shop', gebinde: 200, preisCents: 1200 }] } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const ango = r.data.zutat;
  r = await call('PUT', `/api/zutaten/${ango.id}`, { zutat: { ...ango, kalkulation: { quelleId: ango.quellen[0].id } } });
  assert.equal(r.data.planung.ingredients.find((i) => i.id === ango.id).preis.quelle, 'Bar-Shop');
  assert.equal((await call('PUT', '/api/zutaten/ing_gibtsnicht', { zutat: { name: 'x' } })).status, 404);

  r = await call('POST', '/api/kalkulation', { product: { name: 'Test', vatRate: 19, priceCents: 600, recipe: { items: [{ name: 'Weißer Rum', menge: 4, einheit: 'cl' }, { name: 'Angostura', menge: 2, einheit: 'Sprühstoß' }] } } });
  assert.equal(r.data.cost.costCents, 81);
  assert.equal(r.data.calc.netCents, 504);
  assert.equal((await call('GET', '/api/planung')).data.products.length, 0, 'Kalkulation speichert nichts');

  r = await call('POST', '/api/zutaten', { namen: ['Limette', 'weißer rum', 'Minze'] });
  assert.equal(r.data.angelegt, 2);

  const csv = 'Zutat;Händler;Gebinde;Einheit;Preis\nWeißer Rum;Metro;0,7;l;15,49\nLimette;Markt;10;Stück;2,99';
  r = await call('POST', '/api/quellen/vorschau', { csv });
  assert.equal(r.status, 200);
  assert.deepEqual(r.data.zeilen.map((z) => z.aktion), ['neu', 'fehler'], 'Limette ist schon in ml angelegt');
  assert.equal((await call('GET', '/api/planung')).data.ingredients.find((i) => i.name === 'Limette').quellen.length, 0, 'Vorschau speichert nichts');
  r = await call('POST', '/api/quellen/import', { csv });
  assert.equal(r.status, 200);
  const lim = r.data.planung.ingredients.find((i) => i.name === 'Limette');
  assert.equal(lim.einheit, 'ml', 'vorhandene Zutat behält ihre Einheit');
  assert.equal(lim.quellen.length, 0, 'Stück passt nicht zu ml: Zeile übersprungen');
  assert.equal(r.data.zusammenfassung.fehler, 1);
  assert.equal(r.data.planung.ingredients.find((i) => i.name === 'Weißer Rum').quellen[0].preisCents, 1549);
  assert.equal((await call('POST', '/api/quellen/vorschau', { csv: 'nix' })).status, 400);
  assert.equal((await call('DELETE', `/api/zutaten/${ango.id}`)).status, 200);
});

test('Material: Gefäß im Rezept zählt 1 Stück, Mehrweg nicht, Füllmenge wird geprüft; Paket bekommt das Glas als Text', () => {
  const rum = Z.normalizeIngredient({ name: 'Weißer Rum', kalkulation: { gebinde: 700, preisCents: 1400 } });
  const becher = Z.normalizeIngredient({ name: 'Becher 0,3 l', art: 'material', einheit: 'stueck', fuellmengeMl: 300, kalkulation: { gebinde: 100, preisCents: 1000 } });
  const glas = Z.normalizeIngredient({ name: 'Longdrinkglas', art: 'material', einheit: 'stueck', mehrweg: true, kalkulation: { gebinde: 6, preisCents: 1200 } });
  assert.deepEqual([becher.art, becher.fuellmengeMl, becher.mehrweg, rum.art], ['material', 300, false, 'zutat']);
  const p = K.normalizeProduct({ name: 'Mojito', extraCostCents: 5, recipe: { gefaess: 'becher 0,3 l', glass: 'alt', items: [{ name: 'Weißer Rum', menge: 4, einheit: 'cl' }] } });
  const cost = K.costOf(p, [rum, becher]);
  assert.deepEqual([cost.costCents, cost.gefaessCents, cost.hinweise], [95, 10, []]);
  assert.equal(K.costOf({ purchaseCents: 50, recipe: { gefaess: 'Becher 0,3 l' } }, [becher]).costCents, 60, 'auch bei Zukaufware');
  const zuViel = K.costOf(K.normalizeProduct({ name: 'x', recipe: { gefaess: 'Becher 0,3 l', items: [{ name: 'Weißer Rum', menge: 35, einheit: 'cl' }] } }), [rum, becher]);
  assert.match(zuViel.hinweise.join(), /350 ml, Becher 0,3 l fasst 300 ml/);
  const mehrweg = K.costOf(K.normalizeProduct({ name: 'x', recipe: { gefaess: 'Longdrinkglas', items: [{ name: 'Weißer Rum', menge: 4, einheit: 'cl' }] } }), [rum, glas]);
  assert.deepEqual([mehrweg.costCents, mehrweg.gefaessCents], [80, null]);
  assert.match(mehrweg.hinweise.join(), /Mehrweg/);
  assert.deepEqual(K.costOf(K.normalizeProduct({ name: 'x', recipe: { gefaess: 'Unbekannt' } }), []).missing, ['Unbekannt']);
  assert.equal(K.rezeptFuerVeranstaltung(p.recipe, [rum, becher]).glass, 'becher 0,3 l', 'Veranstaltung bekommt das Gefäß im Feld Glas');
  // CSV: Art „Material“ für neue Einträge, Grundeinheit Stück
  const r = Z.quellenImport('Zutat;Art;Händler;Gebinde;Preis\nBecher 0,4 l;Material;Großhandel;50;7,50', []);
  assert.deepEqual([r.geaendert[0].art, r.geaendert[0].einheit, Z.kalkPreis(r.geaendert[0]).preisCents], ['material', 'stueck', 750]);
});
