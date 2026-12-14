'use strict';
// Planung Etappe 2b (1.20.0): Eis im Glas und zum Mixen, Zubereitungsart, Werkzeug, Zeit;
// Allergene, Zusatzstoff-Hinweise und % vol an der Zutat; was Gäste davon sehen.
const test = require('node:test');
const assert = require('node:assert/strict');
const Z = require('../planung/server/zutaten');
const K = require('../planung/server/katalog');
const V = require('../vertrag/paket');
const D = require('../server/domain');
const U = require('../server/uebernahme');

const ZUTATEN = [
  { name: 'Gin', alkoholVol: 40, kalkulation: { gebinde: 700, preisCents: 2100 } },
  { name: 'Tonic', alkoholVol: 0, zusatzstoffe: ['chinin'], kalkulation: { gebinde: 1000, preisCents: 300 } },
  { name: 'Zuckersirup', alkoholVol: 0, kalkulation: { gebinde: 700, preisCents: 700 } },
  { name: 'Sahnelikör', alkoholVol: 17, allergene: ['milk'], kalkulation: { gebinde: 700, preisCents: 1400 } },
  { name: 'Eiswürfel', art: 'material', einheit: 'g', portionen: [{ name: 'Glas voll', menge: 150 }], kalkulation: { gebinde: 2000, preisCents: 400 } },
  { name: 'Becher 0,3 l', art: 'material', einheit: 'stueck', fuellmengeMl: 300, kalkulation: { gebinde: 100, preisCents: 1000 } },
].map((z) => Z.normalizeIngredient(z));

const gintonic = (extra = {}) => K.normalizeProduct({
  name: 'Gin Tonic',
  recipe: {
    zubereitung: 'bauen', gefaess: 'Becher 0,3 l', werkzeug: 'Barlöffel', zeitSekunden: 45,
    eisGlas: { name: 'Eiswürfel', menge: 1, einheit: 'Glas voll' },
    items: [{ name: 'Gin', menge: 4, einheit: 'cl' }, { name: 'Tonic', menge: 16, einheit: 'cl' }, { name: 'Zuckersirup', menge: 1, einheit: 'cl', gast: false }],
  },
  ...extra,
});

test('Zutat: Allergene, Zusatzstoff-Hinweise und % vol, unbekannte Kennungen fallen weg', () => {
  const z = Z.normalizeIngredient({ name: 'Blue Curaçao', allergene: ['milk', 'xyz'], zusatzstoffe: ['farbstoff', 'quatsch'], alkoholVol: '21,5' });
  assert.deepEqual([z.allergene, z.zusatzstoffe, z.alkoholVol], [['milk'], ['farbstoff'], 21.5]);
  const geaendert = Z.normalizeIngredient({ name: 'Blue Curaçao' }, z);
  assert.deepEqual([geaendert.allergene, geaendert.zusatzstoffe, geaendert.alkoholVol], [['milk'], ['farbstoff'], 21.5], 'bleibt beim Bearbeiten ohne die Felder');
  assert.equal(Z.normalizeIngredient({ name: 'Wasser' }).alkoholVol, null);
});

test('Rezept: Eiszeilen, Zubereitung, Werkzeug, Zeit; Gast-Haken der Zeilen', () => {
  const r = gintonic().recipe;
  assert.deepEqual(r.eisGlas, { name: 'Eiswürfel', menge: 1, einheit: 'Glas voll' });
  assert.equal(r.eisMixen, null);
  assert.deepEqual([r.zubereitung, r.werkzeug, r.zeitSekunden], ['bauen', 'Barlöffel', 45]);
  assert.deepEqual(r.items.map((i) => i.gast), [true, true, false]);
  const leer = K.normalizeRecipe({ zubereitung: 'zaubern', eisGlas: { name: 'Eis', menge: 0 }, zeitSekunden: '' });
  assert.deepEqual([leer.zubereitung, leer.eisGlas, leer.zeitSekunden], ['', null, null]);
});

test('Kosten: Eis zählt in den Wareneinsatz, Eis im Glas bei der Füllmenge', () => {
  const c = K.costOf(gintonic(), ZUTATEN);
  // Gin 40 ml × 3 ct = 120, Tonic 160 ml × 0,3 ct = 48, Sirup 10 ml × 1 ct = 10, Eis 150 g × 0,2 ct = 30, Becher 10
  assert.deepEqual([c.recipeCents, c.eisCents, c.gefaessCents, c.costCents], [208, 30, 10, 218]);
  assert.deepEqual(c.missing, []);
  assert.match(c.hinweise.join(), /210 ml und 150 g Eis \(zusammen etwa 375 ml\), Becher 0,3 l fasst 300 ml/);
  const mixen = K.costOf(gintonic({ recipe: { ...gintonic().recipe, eisGlas: null, eisMixen: { name: 'Eiswürfel', menge: 200, einheit: 'g' } } }), ZUTATEN);
  assert.equal(mixen.eisCents, 40);
  assert.deepEqual(mixen.hinweise, [], 'Eis zum Mixen zählt nicht bei der Füllmenge');
  const ohnePreis = K.costOf(gintonic({ recipe: { ...gintonic().recipe, eisMixen: { name: 'Crushed Ice', menge: 100, einheit: 'g' } } }), ZUTATEN);
  assert.ok(ohnePreis.missing.includes('Crushed Ice'));
});

test('Für Gäste: Zutatenvorschlag ohne Eis, Material und abgewählte Zeilen; Hinweise und Alkohol aus den Zutaten', () => {
  const g = K.gastInfo(gintonic(), ZUTATEN);
  assert.deepEqual(g.zutatenVorschlag, ['Gin', 'Tonic']);
  assert.deepEqual([g.additiveCodes, g.additiveTexts, g.allergenCodes], [['chinin'], ['chininhaltig'], []]);
  assert.equal(g.alkoholVol, 7.5, '40 ml × 40 % in 210 ml, gebaut ohne Verdünnung');
  const geshakt = K.gastInfo(K.normalizeProduct({ name: 'Sahne', recipe: { zubereitung: 'shaken', items: [{ name: 'Sahnelikör', menge: 10, einheit: 'cl' }] } }), ZUTATEN);
  assert.deepEqual(geshakt.allergenCodes, ['milk']);
  assert.equal(geshakt.alkoholVol, 13.5, '17 % mit 25 % Schmelzwasser');
  const falsch = K.gastInfo(gintonic({ alcoholFree: true }), ZUTATEN);
  assert.match(falsch.warnungen.join(), /alkoholfrei markiert/);
  const unbekannt = K.gastInfo(K.normalizeProduct({ name: 'X', recipe: { items: [{ name: 'Saft', menge: 10, einheit: 'cl' }] } }), ZUTATEN);
  assert.deepEqual([unbekannt.ohneAlkoholAngabe, unbekannt.warnungen], [['Saft'], []]);
});

test('Paket: Gast-Felder aus den Zutaten, Eis und Zubereitung als Text für die Bar, Import in die Veranstaltung', () => {
  const p = gintonic({ allergenCodes: ['sulphites'] });
  const paket = K.paketAus([p], ZUTATEN, { feePercent: 1.39 });
  const f = paket.artikel[0].felder;
  assert.deepEqual([f.ingredients, f.additiveCodes, f.allergenCodes, f.alcoholNote], [['Gin', 'Tonic'], ['chinin'], ['sulphites'], 'ca. 7,5 % vol']);
  assert.match(f.recipe.amounts, /Eis im Glas: 1 Glas voll Eiswürfel \(ca\. 150 g\)/);
  assert.match(f.recipe.steps, /^Im Glas bauen · Werkzeug: Barlöffel\./);
  assert.equal(f.recipe.items.find((i) => i.name === 'Gin').alcohol, 40, '% vol der Zutat geht an die Maschine');
  const handText = K.paketAus([gintonic({ ingredients: ['Gin', 'Tonic Water'], alcoholNote: 'stark' })], ZUTATEN, {}).artikel[0].felder;
  assert.deepEqual([handText.ingredients, handText.alcoholNote], [['Gin', 'Tonic Water'], 'stark'], 'Angaben von Hand haben Vorrang');

  const g = V.pruefePaket(JSON.parse(JSON.stringify(paket)));
  assert.equal(g.ok, true, g.fehler.join());
  const ev = D.emptyEvent('Messe');
  U.importieren(ev, g);
  const d = ev.drinks[0];
  assert.deepEqual(d.additiveCodes, ['chinin']);
  assert.deepEqual(D.additiveTexts(d), ['chininhaltig']);

  const kaputt = JSON.parse(JSON.stringify(paket));
  kaputt.artikel[0].felder.additiveCodes = ['erfunden'];
  assert.match(V.pruefePaket(kaputt).fehler.join(), /unbekannte Zusatzstoff-Hinweise erfunden/);
  const alt = JSON.parse(JSON.stringify(paket));
  delete alt.artikel[0].felder.additiveCodes;
  assert.deepEqual(V.pruefePaket(alt).paket.artikel[0].felder.additiveCodes, [], 'älteres Paket ohne Feld');
});

test('Veranstaltung: unbekannter Zusatzstoff-Hinweis wird gemeldet, Gäste sehen die Texte', () => {
  const ev = D.emptyEvent('Messe');
  ev.drinks = [{ ...D.emptyDrink(), id: 'drk_tonic0001', name: 'Tonic', status: 'published', additiveCodes: ['chinin', 'quatsch'] }];
  assert.match(JSON.stringify(D.validateEvent(ev)), /Unbekannter Zusatzstoff-Hinweis/);
  const gast = D.publicEventView(ev).drinks.find((x) => x.id === 'drk_tonic0001');
  assert.deepEqual(gast.additiveTexts, ['chininhaltig']);
});

test('Listen der Zusatzstoff-Hinweise in Administration und Planung passen zum Vertrag', () => {
  const fs = require('node:fs');
  const path = require('node:path');
  for (const datei of ['public/js/admin.js', 'planung/public/planung.js']) {
    const text = fs.readFileSync(path.join(__dirname, '..', datei), 'utf8');
    const m = /const ZUSATZSTOFFE = \[(.*?)\]\.map/.exec(text);
    assert.ok(m, datei);
    const ids = [...m[1].matchAll(/\['([a-zA-Z]+)',/g)].map((x) => x[1]);
    assert.deepEqual(ids, V.ZUSATZSTOFF_IDS, datei);
  }
});
