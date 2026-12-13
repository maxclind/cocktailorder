'use strict';
// Planung als eigenes Programm (Variante B, 1.18.0): Kalkulation, Veranstaltungspaket als Datei,
// Import in der Veranstaltung nur im Entwurf, Sperre gegen gleichzeitigen Betrieb.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const U = require('../server/uebernahme');
const V = require('../vertrag/paket');
const sperre = require('../vertrag/sperre');
const K = require('../planung/server/katalog');
const { createPlanungApp } = require('../planung/server/app');
const { createApp } = require('../server/app');

function client(base, extraHeaders = {}) {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...extraHeaders, ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: res.status, data };
  };
}

const RUM = { id: 'ing_rum1', type: 'ingredient', name: 'Weißer Rum', packSizeMl: 700, packPriceCents: 1400 };
const SODA = { id: 'ing_soda', type: 'ingredient', name: 'Soda', packSizeMl: 1000, packPriceCents: 100 };
const geprueft = (paket) => { const g = V.pruefePaket(JSON.parse(JSON.stringify(paket))); assert.ok(g.ok, g.fehler.join(' ')); return g; };

test('Kalkulation: Wareneinsatz aus Rezept oder Einkaufspreis, Netto, Gebühr, Deckungsbeitrag, Preisvorschlag', () => {
  const mojito = K.normalizeProduct({ name: 'Mojito', vatRate: 19, priceCents: 600, extraCostCents: 90, targetCostPercent: 25,
    recipe: { items: [{ name: 'weißer  rum', amountMl: 40 }, { name: 'Soda', amountMl: 100 }, { name: 'Limettensaft', amountMl: 20 }] } });
  const cost = K.costOf(mojito, [RUM, SODA]);
  assert.equal(cost.source, 'recipe');
  assert.equal(cost.recipeCents, 90); // 80 ct Rum + 10 ct Soda
  assert.equal(cost.costCents, 180);
  assert.deepEqual(cost.missing, ['Limettensaft']);
  const k = K.calc({ priceCents: 600, vatRate: 19, costCents: cost.costCents, feePercent: 1.39, targetCostPercent: 25 });
  assert.deepEqual([k.netCents, k.vatCents, k.feeCents, k.marginCents, k.costPercent], [504, 96, 8, 316, 35.7]);
  assert.equal(k.suggestedPriceCents, 860); // 1,80 / 0,25 × 1,19 = 8,57 → 8,60
  assert.equal(K.costOf({ purchaseCents: 80, extraCostCents: 5, recipe: { items: [{ name: 'Weißer Rum', amountMl: 40 }] } }, [RUM]).costCents, 85);
  assert.equal(K.costOf({}, []).costCents, null);
  assert.deepEqual(K.validateProduct(K.normalizeProduct({ name: '' }), []), ['Bitte einen Namen eingeben.']);
});

test('Veranstaltungspaket: Form, Prüfung, Fingerabdruck', () => {
  const brezel = K.normalizeProduct({ name: 'Brezel', kind: 'snack', vatRate: 7, categoryName: 'Snacks', sellerName: 'Verdigado', priceCents: 250, initialStock: 40, purchaseCents: 60, allergenCodes: ['gluten', 'quatsch'] });
  const paket = K.paketAus([brezel], [], { feePercent: 1.39, veranstaltung: 'Messe' });
  const g = geprueft(paket);
  const a = g.paket.artikel[0];
  assert.equal(a.exportId, brezel.id);
  assert.equal(a.felder.costCents, 60, 'Wareneinsatz kommt fertig im Paket');
  assert.deepEqual(a.felder.allergenCodes, ['gluten']);
  assert.equal('purchaseCents' in a.felder, false, 'Kalkulationsgrundlagen bleiben in der Planung');
  assert.equal(a.kostenStatus, 'vollstaendig');
  assert.equal(g.paket.kalkulation.kartengebuehrProzent, 1.39);
  assert.equal(g.hash, V.pruefePaket(JSON.parse(JSON.stringify(paket))).hash, 'gleicher Inhalt, gleicher Fingerabdruck');

  const bad = (mutate) => { const p = JSON.parse(JSON.stringify(paket)); mutate(p); return V.pruefePaket(p); };
  assert.match(bad((p) => { p.typ = 'veranstaltung'; }).fehler.join(), /Falscher Dateityp/);
  assert.match(bad((p) => { p.formatVersion = 2; }).fehler.join(), /neueren Planung/);
  assert.match(bad((p) => { p.paketId = 'x'; }).fehler.join(), /Paket-ID/);
  assert.match(bad((p) => { p.artikel.push(p.artikel[0]); }).fehler.join(), /doppelt/);
  assert.match(bad((p) => { p.artikel[0].felder.name = ''; }).fehler.join(), /Name/);
  assert.match(bad((p) => { p.artikel[0].felder.vatRate = 16; }).fehler.join(), /Steuer/i);
  assert.equal(V.pruefePaket(null).ok, false);
});

test('Import in die Veranstaltung: neu, erneut, Zuordnung über IDs, Felder der Veranstaltung bleiben, nur im Entwurf', () => {
  const ev = D.emptyEvent('Messe');
  ev.organizations = [{ ...D.emptyOrganization(), id: 'org_v', name: 'verdigado eG', shortName: 'verdigado' }];
  const alt = { ...D.emptyDrink(), id: 'drk_alt000001', name: 'Hugo', priceCents: 500, costCents: 120 };
  const gleichnamig = { ...D.emptyDrink(), id: 'drk_name00001', name: 'Brezel' };
  ev.drinks = [alt, gleichnamig];
  const brezel = K.normalizeProduct({ name: 'Brezel', kind: 'snack', vatRate: 7, categoryName: 'Snacks', sellerName: 'Verdigado', priceCents: 250, initialStock: 40, purchaseCents: 60 });
  const hugo = { ...K.productFromItem(alt, ev) };
  assert.deepEqual(hugo.herkunftArtikelIds, ['drk_alt000001']);
  assert.equal(hugo.purchaseCents, 120, 'Wareneinsatz von Hand wird Einkaufspreis');

  const g1 = geprueft(K.paketAus([brezel, hugo], [], { feePercent: 1.5 }));
  const v1 = U.vorschau(ev, g1);
  assert.deepEqual(v1.neu.map((x) => x.name), ['Brezel']);
  assert.deepEqual(v1.aenderungen.map((x) => x.name), ['Hugo'], 'Artikel ohne Rezept wird über seine ID gefunden');
  assert.match(v1.warnungen.join(), /„Brezel“ gibt es schon als Artikel ohne Planung/, 'gleicher Name nur als Warnung');
  assert.equal(v1.gesperrt, null);
  U.importieren(ev, g1);
  const neu = ev.drinks.find((d) => d.catalogId === brezel.id);
  assert.deepEqual([neu.status, neu.priceCents, neu.stock, neu.sellerOrgId, neu.costCents, neu.catalogRev], ['hidden', 250, 40, 'org_v', 60, 1]);
  assert.equal(ev.categories.find((c) => c.id === neu.categoryId).name, 'Snacks', 'fehlende Kategorie angelegt');
  assert.equal(ev.drinks.find((d) => d.id === gleichnamig.id).catalogId, null, 'nie über den Namen verknüpft');
  const h = ev.drinks.find((d) => d.id === alt.id);
  assert.deepEqual([h.catalogId, h.priceCents, h.costCents], [hugo.id, 500, 120]);
  assert.equal(ev.planImports.length, 1);
  assert.equal(ev.planImports[0].kartengebuehrProzent, 1.5);

  // Dasselbe Paket noch einmal: nichts passiert
  const count = ev.drinks.length;
  assert.equal(U.importieren(ev, g1).schonImportiert, true);
  assert.equal(ev.drinks.length, count);
  assert.equal(ev.planImports.length, 1);

  // Gleiche Paket-ID mit anderem Inhalt: abgelehnt
  const p1b = JSON.parse(JSON.stringify(K.paketAus([brezel], [])));
  p1b.paketId = g1.paket.paketId;
  assert.match(U.vorschau(ev, geprueft(p1b)).gesperrt, /anderem Inhalt/);

  // Neues Paket mit geändertem Rezept: nur Felder der Planung ändern sich
  neu.priceCents = 300; neu.status = 'published'; neu.sponsorOrgIds = ['org_v']; neu.stock = 12;
  const brezel2 = { ...K.normalizeProduct({ name: 'Laugenbrezel', allergenCodes: ['gluten', 'sesame'], purchaseCents: 70, priceCents: 999 }, brezel), rev: 2 };
  const g2 = geprueft(K.paketAus([brezel2], []));
  const v2 = U.vorschau(ev, g2);
  assert.equal(v2.aenderungen.length, 1);
  assert.ok(v2.aenderungen[0].felder.includes('Name') && v2.aenderungen[0].felder.includes('Wareneinsatz'));
  assert.equal(v2.aenderungen[0].allergene, true);
  U.importieren(ev, g2);
  const n2 = ev.drinks.find((d) => d.catalogId === brezel.id);
  assert.deepEqual([n2.name, n2.costCents, n2.catalogRev, n2.priceCents, n2.status, n2.stock, n2.sponsorOrgIds], ['Laugenbrezel', 70, 2, 300, 'published', 12, ['org_v']]);

  // Eröffnete Veranstaltung: gesperrt, auch für neue Pakete
  ev.status = 'open';
  const g3 = geprueft(K.paketAus([{ ...brezel2, rev: 3, name: 'Brezel XL' }], []));
  assert.match(U.vorschau(ev, g3).gesperrt, /nur im Entwurf/);
  assert.equal(U.importieren(ev, g3).gesperrt.length > 0, true);
  assert.equal(ev.drinks.find((d) => d.catalogId === brezel.id).name, 'Laugenbrezel');
  // Kopie der Veranstaltung ist wieder ein Entwurf ohne Importliste
  const copy = D.duplicateEvent(ev, 'Messe 2');
  assert.deepEqual([copy.status, copy.planImports], ['draft', []]);
  assert.equal(U.vorschau(copy, g3).gesperrt, null);
});

test('Sperre: Planung und Veranstaltungsserver nie gleichzeitig', async () => {
  const port = 40000 + Math.floor(Math.random() * 20000);
  const a = await sperre.belegen('Die Planung', { port });
  await assert.rejects(sperre.belegen('Der Veranstaltungsserver', { port }), (err) => err.code === 'SPERRE_BELEGT' && /Die Planung läuft/.test(err.message));
  await new Promise((r) => a.close(r));
  const b = await sperre.belegen('Der Veranstaltungsserver', { port });
  await new Promise((r) => b.close(r));
  assert.equal(sperre.sperrPort({ SPERRE_PORT: '5000' }), 5000);
  assert.equal(sperre.sperrPort({}), sperre.STANDARD_PORT);
});

test('Planungsprogramm: eigene Datenbank, Rezepte, Zutatenpreise, Paket, Exportdatei einer Veranstaltung', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-planung-'));
  const app = createPlanungApp({ dataDir: dir });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.server.close(); app.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const call = client(base);
  assert.ok(fs.existsSync(path.join(dir, 'planung.sqlite')), 'eigene Datei, nicht die Datenbank der Veranstaltung');
  const fremd = await new Promise((resolve, reject) => {
    require('node:http').get({ host: '127.0.0.1', port: app.server.address().port, path: '/api/planung', headers: { Host: 'boese.example' } }, (res) => { res.resume(); resolve(res.statusCode); }).on('error', reject);
  });
  assert.equal(fremd, 403, 'nur auf diesem Rechner (fremder Host-Kopf)');
  assert.equal((await fetch(`${base}/api/rezepte`, { method: 'POST', body: '{}' })).status, 415);
  const page = await fetch(`${base}/`);
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /default-src 'self'/);

  let r = await call('POST', '/api/zutaten', { zutat: { name: 'Weißer Rum', einheit: 'ml', kalkulation: { gebinde: 700, preisCents: 1400 } } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await call('POST', '/api/zutaten', { zutat: { name: 'weißer rum' } })).status, 400, 'doppelte Namen abgelehnt');
  assert.equal((await call('PUT', '/api/einstellungen', { feePercent: '1,39' })).data.feePercent, 1.39);
  r = await call('POST', '/api/rezepte', { product: { name: 'Mojito', vatRate: 19, priceCents: 600, recipe: { items: [{ name: 'Weißer Rum', amountMl: 40 }] }, extraCostCents: 20 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const mojito = r.data.product;
  const view = r.data.planung.products.find((p) => p.id === mojito.id);
  assert.equal(view.cost.costCents, 100);
  assert.equal(view.calc.marginCents, 504 - 100 - 8);
  assert.equal((await call('POST', '/api/rezepte', { product: { name: 'mojito' } })).status, 400);
  r = await call('PUT', `/api/rezepte/${mojito.id}`, { rev: 1, product: { name: 'Mojito Classic' } });
  assert.equal(r.data.product.rev, 2);
  assert.equal((await call('PUT', `/api/rezepte/${mojito.id}`, { rev: 1, product: { name: 'x' } })).status, 409);

  r = await call('POST', '/api/paket', { productIds: [mojito.id], veranstaltung: 'Messe' });
  assert.equal(r.status, 200);
  const g = geprueft(r.data.paket);
  assert.deepEqual([g.paket.artikel[0].felder.name, g.paket.artikel[0].felder.costCents, g.paket.artikel[0].rezeptRev], ['Mojito Classic', 100, 2]);
  assert.equal((await call('POST', '/api/paket', { productIds: [] })).status, 400);

  // Exportdatei einer Veranstaltung: Rezepte anlegen, Herkunft merken, Veranstaltung bleibt unberührt
  const ev = D.emptyEvent('Messe');
  ev.drinks = [{ ...D.emptyDrink(), id: 'drk_aaaa1111', name: 'Hugo', costCents: 150 }, { ...D.emptyDrink(), id: 'drk_bbbb2222', name: 'mojito classic' }];
  r = await call('POST', '/api/aus-veranstaltung', { datei: { exportedAt: D.nowIso(), event: ev } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.created, r.data.linked], [1, 1]);
  const hugo = r.data.planung.products.find((p) => p.name === 'Hugo');
  assert.deepEqual([hugo.purchaseCents, hugo.herkunftArtikelIds], [150, ['drk_aaaa1111']]);
  assert.deepEqual(r.data.planung.products.find((p) => p.id === mojito.id).herkunftArtikelIds, ['drk_bbbb2222']);
  assert.equal((await call('POST', '/api/aus-veranstaltung', { datei: { foo: 1 } })).status, 400);
  assert.equal((await call('DELETE', `/api/rezepte/${hugo.id}`)).status, 200);
});

test('Veranstaltungsserver: Paket-Import über die Administration, nur im Entwurf; Wareneinsatz in Bestellung und Auswertung', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-paket-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await guest('POST', `/api/admin/events/${ev.id}/plan-paket/vorschau`, { paket: {} })).status, 401);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  assert.equal((await staff('GET', '/api/planung')).status, 404, 'keine Planung im Veranstaltungsserver');
  assert.equal((await staff('GET', '/planung')).status, 404);

  let full = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  assert.equal(full.status, 'draft');
  const sponsor = full.organizations[0];
  const mojito = { ...K.normalizeProduct({ name: 'Planungs-Mojito', vatRate: 19, categoryName: full.categories[0].name, sellerName: sponsor.shortName, purchaseCents: 100 }), rev: 1 };
  const paket = K.paketAus([mojito], [], { feePercent: 1.39, veranstaltung: full.name });

  let r = await staff('POST', `/api/admin/events/${ev.id}/plan-paket/vorschau`, { paket: { typ: 'x' } });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'invalid_package');
  r = await staff('POST', `/api/admin/events/${ev.id}/plan-paket/vorschau`, { paket });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(r.data.vorschau.neu.map((x) => x.name), ['Planungs-Mojito']);
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/plan-paket`, { paket, rev: full.rev - 1 })).data.code, 'rev_conflict');
  r = await staff('POST', `/api/admin/events/${ev.id}/plan-paket`, { paket, rev: full.rev });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  full = r.data.event;
  const item = full.drinks.find((d) => d.catalogId === mojito.id);
  assert.deepEqual([item.costCents, item.status], [100, 'hidden']);
  assert.equal(full.planImports.length, 1);

  // Speichern der Veranstaltung behält Importliste; costCents am Artikel wird geprüft
  const pub = { ...item, status: 'published', sponsorOrgIds: [sponsor.id], shortDescription: 'Minze', ingredients: ['Rum'], costCents: -5 };
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: full.rev, drinks: full.drinks.map((d) => (d.id === item.id ? pub : d)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.drinks.find((d) => d.id === item.id).costCents, null);
  assert.equal(r.data.event.planImports.length, 1);
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: r.data.event.rev, drinks: r.data.event.drinks.map((d) => (d.id === item.id ? { ...pub, costCents: 100 } : d)) });
  assert.equal(r.status, 200, JSON.stringify(r.data));

  // Eröffnen: danach kein Import mehr
  const opened = await app.repo.getEvent(ev.id);
  opened.status = 'open';
  await app.repo.saveEvent(opened);
  await app.repo.setActiveEventId(ev.id);
  const paket2 = K.paketAus([{ ...mojito, rev: 2, name: 'Neuer Name' }], []);
  r = await staff('POST', `/api/admin/events/${ev.id}/plan-paket/vorschau`, { paket: paket2 });
  assert.match(r.data.vorschau.gesperrt, /nur im Entwurf/);
  r = await staff('POST', `/api/admin/events/${ev.id}/plan-paket`, { paket: paket2 });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'import_blocked');

  // Bestellung: Wareneinsatz je Position, intern in der Auswertung, nicht für Gäste
  const pubEv = (await guest('GET', '/api/guest/event')).data.event;
  assert.equal(JSON.stringify(pubEv).includes('costCents'), false, 'Wareneinsatz nie für Gäste');
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: item.id, idempotencyKey: 'k1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const orders = await app.repo.listOrders({ eventId: ev.id });
  assert.deepEqual(orders.map((o) => o.lines[0].unitCostCents), [100]);
  const stats = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats;
  assert.equal(stats.costs.costCents, 100);
  assert.equal(stats.costs.freeCostCents, 100, 'gesponserte Artikel: Wareneinsatz ohne Umsatz');
});
