'use strict';
// Planung: Rezepte mit Kalkulation und Übernahme in Veranstaltungen (1.18.0)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const C = require('../server/planung/katalog');
const U = require('../server/uebernahme');
const { createApp } = require('../server/app');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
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

test('Kalkulation: Wareneinsatz aus Rezept oder Einkaufspreis, Netto, Gebühr, Deckungsbeitrag, Preisvorschlag', () => {
  const mojito = C.normalizeProduct({ name: 'Mojito', vatRate: 19, priceCents: 600, extraCostCents: 90, targetCostPercent: 25,
    recipe: { items: [{ name: 'weißer  rum', amountMl: 40 }, { name: 'Soda', amountMl: 100 }, { name: 'Limettensaft', amountMl: 20 }] } });
  const cost = C.costOf(mojito, [RUM, SODA]);
  assert.equal(cost.source, 'recipe');
  assert.equal(cost.recipeCents, 90); // 80 ct Rum + 10 ct Soda
  assert.equal(cost.costCents, 180);
  assert.deepEqual(cost.missing, ['Limettensaft']);
  const k = C.calc({ priceCents: 600, vatRate: 19, costCents: cost.costCents, feePercent: 1.39, targetCostPercent: 25 });
  assert.deepEqual([k.netCents, k.vatCents, k.feeCents, k.marginCents, k.costPercent], [504, 96, 8, 316, 35.7]);
  assert.equal(k.suggestedPriceCents, 860); // 1,80 / 0,25 × 1,19 = 8,57 → 8,60
  // Zukaufware: Einkaufspreis ersetzt das Rezept
  assert.deepEqual(C.costOf({ purchaseCents: 80, extraCostCents: 5, recipe: { items: [{ name: 'Weißer Rum', amountMl: 40 }] } }, [RUM]).costCents, 85);
  assert.equal(C.costOf({}, []).costCents, null);
  assert.equal(C.calc({ priceCents: 600, vatRate: null, costCents: 100 }).netCents, null);
});

test('Vorlage ↔ Artikel: Kopie, Abgleich ohne Preis/Verkäufer, Zuordnung über Namen', () => {
  const ev = D.emptyEvent('Messe');
  ev.organizations = [{ ...D.emptyOrganization(), id: 'org_v', name: 'verdigado eG', shortName: 'verdigado' }];
  const p = C.normalizeProduct({ name: 'Brezel', kind: 'snack', vatRate: 7, categoryName: 'Snacks', sellerName: 'Verdigado', priceCents: 250, depositCents: '', initialStock: 40, purchaseCents: 60, allergenCodes: ['gluten', 'quatsch'] });
  assert.deepEqual(p.allergenCodes, ['gluten']);
  const cats = [];
  const paket = C.paketAus(p, []);
  assert.equal(paket.felder.costCents, 60, 'Wareneinsatz kommt fertig im Paket');
  assert.equal('purchaseCents' in paket.felder, false, 'Kalkulationsgrundlagen bleiben in der Planung');
  const item = U.artikelAusPaket(ev, paket, cats);
  assert.equal(cats.length, 1, 'fehlende Kategorie wird angelegt');
  assert.equal(item.categoryId, cats[0].id);
  assert.equal(item.sellerOrgId, 'org_v');
  assert.deepEqual([item.priceCents, item.stock, item.status, item.catalogId, item.catalogRev, item.costCents], [250, 40, 'hidden', p.id, 1, 60]);
  assert.equal('purchaseCents' in item, false);
  assert.notEqual(item.id, p.id);
  // In der Veranstaltung geändert: Preis bleibt dort, Name geht auf Wunsch zurück
  const changed = { ...item, name: 'Laugenbrezel', priceCents: 300, sellerOrgId: null };
  assert.deepEqual(C.diffItemPaket(changed, paket).map((d) => d.field), ['name']);
  const p2 = C.productFromItem(changed, ev, p);
  assert.deepEqual([p2.name, p2.priceCents, p2.sellerName, p2.id], ['Laugenbrezel', 250, 'Verdigado', p.id]);
  // Vorlage zurück in den Artikel: Preis und Verkäufer der Veranstaltung bleiben
  const back = U.paketAnwenden({ ...changed, name: 'alt', costCents: 1 }, C.paketAus({ ...p2, rev: 2 }, []));
  assert.deepEqual([back.name, back.priceCents, back.sellerOrgId, back.catalogRev, back.costCents], ['Laugenbrezel', 300, null, 2, 60]);
  assert.throws(() => U.paketAnwenden(changed, { catalogId: 'x' }), /Ungültiges/);
  // Von Hand eingetragener Wareneinsatz wird Einkaufspreis der neuen Vorlage
  assert.equal(C.productFromItem({ ...D.emptyDrink(), name: 'Tasche', costCents: 400 }, ev).purchaseCents, 400);
  // Prüfung: Name Pflicht und eindeutig
  assert.deepEqual(C.validateProduct(C.normalizeProduct({ name: '' }), []), ['Bitte einen Namen eingeben.']);
  assert.match(C.validateProduct(C.normalizeProduct({ name: 'brezel' }), [p]).join(), /schon „Brezel“/);
  // Einmaliger Import einer Veranstaltung verknüpft gleiche Namen
  ev.drinks = [{ ...D.emptyDrink(), id: 'a', name: 'Brezel' }, { ...D.emptyDrink(), id: 'b', name: 'Mule' }, { ...D.emptyDrink(), id: 'c', name: 'mule' }];
  const imp = C.importEventItems(ev, [p]);
  assert.deepEqual(imp.created.map((x) => x.name), ['Mule']);
  assert.deepEqual(imp.links.map((l) => l.catalogId === p.id), [true, false, false]);
  assert.equal(imp.links[1].catalogId, imp.links[2].catalogId);
});

test('Planung über die Schnittstelle: Rezepte, Zutatenpreise, Übernahme, Artikel übernehmen, Wareneinsatz in der Auswertung, Schalter', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-kat-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await guest('GET', '/api/planung')).status, 401);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);

  let r = await staff('PUT', '/api/planung/zutaten', { ingredients: [{ name: 'Weißer Rum', packSizeMl: 700, packPriceCents: 1400 }, { name: 'weißer rum', packSizeMl: 1 }], feePercent: '1,39' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.ingredients.length, 1, 'doppelte Namen zusammengefasst');
  assert.equal(r.data.feePercent, 1.39);

  r = await staff('POST', '/api/planung/rezepte', { product: { name: 'Mojito', vatRate: 19, priceCents: 600, recipe: { items: [{ name: 'Weißer Rum', amountMl: 40 }] }, extraCostCents: 20 } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const mojito = r.data.product;
  const view = r.data.planung.products.find((p) => p.id === mojito.id);
  assert.equal(view.cost.costCents, 100);
  assert.equal(view.calc.marginCents, 504 - 100 - 8);
  assert.equal((await staff('POST', '/api/planung/rezepte', { product: { name: 'mojito' } })).status, 400);

  // Vorlage in die Veranstaltung ziehen
  const full = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('POST', '/api/planung/in-veranstaltung', { productIds: [mojito.id], organizations: full.organizations, categories: full.categories });
  assert.equal(r.data.items.length, 1);
  const pulled = { ...r.data.items[0], status: 'published', sponsorOrgIds: [full.organizations[0].id], shortDescription: 'Minze', ingredients: ['Rum'] };
  assert.equal(pulled.costCents, 100);
  // Neuer Artikel mit Wareneinsatz von Hand; „Auch in die Planung“ erledigt die Administration nach dem Speichern
  const fresh = { ...D.emptyDrink(), name: 'Hugo', status: 'published', categoryId: full.categories[0].id, shortDescription: 'Holunder', ingredients: ['Sekt'], sponsorOrgIds: [full.organizations[0].id], costCents: 150, catalogSave: true, purchaseCents: 9 };
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: full.rev, drinks: [...full.drinks, pulled, fresh] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  let saved = r.data.event;
  let hugo = saved.drinks.find((d) => d.name === 'Hugo');
  assert.equal(hugo.catalogId, null, 'Speichern der Veranstaltung schreibt nie in die Planung');
  assert.equal('catalogSave' in hugo, false);
  assert.equal('purchaseCents' in hugo, false);
  r = await staff('POST', `/api/planung/aus-veranstaltung/${ev.id}`, { itemIds: [hugo.id] });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.created, 1);
  saved = r.data.event;
  hugo = saved.drinks.find((d) => d.name === 'Hugo');
  assert.match(hugo.catalogId, /^prd_/);
  let cat = (await staff('GET', '/api/planung')).data;
  assert.deepEqual(cat.products.map((p) => p.name), ['Hugo', 'Mojito']);
  assert.equal(cat.products.find((p) => p.name === 'Mojito').usedIn.length, 1);

  // Benutzte Vorlage: nicht löschbar, nur archivieren; Änderung erhöht den Stand
  assert.equal((await staff('DELETE', `/api/planung/rezepte/${mojito.id}`)).data.code, 'in_use');
  r = await staff('PUT', `/api/planung/rezepte/${mojito.id}`, { rev: 1, product: { name: 'Mojito Classic' } });
  assert.equal(r.data.product.rev, 2);
  assert.equal((await staff('PUT', `/api/planung/rezepte/${mojito.id}`, { rev: 1, product: { name: 'x' } })).data.code, 'rev_conflict');
  const item = saved.drinks.find((d) => d.catalogId === mojito.id);
  r = await staff('POST', '/api/planung/vergleich', { item });
  assert.deepEqual(r.data.diff.map((d) => d.field), ['name', 'shortDescription', 'ingredients'], 'in der Veranstaltung ergänzt, Name in der Vorlage geändert');
  // Zutatenpreis ändert sich in der Planung: Artikel behält seinen Wareneinsatz, Vergleich zeigt ihn
  await staff('PUT', '/api/planung/zutaten', { ingredients: [{ name: 'Weißer Rum', packSizeMl: 700, packPriceCents: 2100 }] });
  const r2 = await staff('POST', '/api/planung/vergleich', { item });
  assert.ok(r2.data.diff.some((d) => d.field === 'costCents'));
  assert.equal(r2.data.applied.costCents, 140);
  assert.equal(item.costCents, 100);
  assert.equal(r.data.applied.name, 'Mojito Classic');
  assert.equal(r.data.applied.catalogRev, 2);

  // Bestellung: Wareneinsatz je Position, intern in der Auswertung, nicht für Gäste
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.equal(JSON.stringify(pub).includes('purchaseCents'), false);
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: item.id, idempotencyKey: 'k1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: hugo.id, idempotencyKey: 'k2', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const orders = await app.repo.listOrders({ eventId: ev.id });
  assert.deepEqual(orders.map((o) => o.lines[0].unitCostCents).sort(), [100, 150]);
  const stats = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats;
  assert.equal(stats.costs.costCents, 250);
  assert.equal(stats.costs.freeCostCents, 250, 'gesponserte Artikel: Wareneinsatz ohne Umsatz');

  // Einmaliger Import der übrigen Artikel
  r = await staff('POST', `/api/planung/aus-veranstaltung/${ev.id}`, {});
  assert.equal(r.status, 200);
  assert.ok(r.data.created > 0);
  assert.ok(r.data.event.drinks.every((d) => d.catalogId));
  cat = (await staff('GET', '/api/planung')).data;
  assert.equal(cat.products.length, 2 + r.data.created);

  // Schalter: aus = ausgeblendet und wirkungslos, Veranstaltung läuft weiter
  assert.equal((await staff('PUT', '/api/planung/schalter', { enabled: false })).status, 200);
  assert.equal((await staff('GET', '/api/planung')).data.enabled, false);
  assert.equal((await staff('POST', '/api/planung/rezepte', { product: { name: 'X' } })).data.code, 'planning_off');
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: item.id, idempotencyKey: 'k3', channel: 'kiosk' });
  assert.equal(r.status, 201);
  await staff('PUT', '/api/planung/schalter', { enabled: true });
  assert.equal((await staff('GET', '/api/planung')).data.enabled, true);
});
