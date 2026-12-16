'use strict';
// Rabatte für bevorzugte Gruppen (1.22.0): beim Bestellen je Position berechnet und festgeschrieben,
// nie auf Pfand oder kostenlose Artikel, Filter nach Artikelart und Verkäufer, Hinweise in der Prüfung.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const aufraeumen = require('./aufraeumen');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* CSV */ }
    return { status: res.status, data };
  };
}

function eventWithDiscount(extra = {}) {
  const ev = { ...D.emptyEvent('x'), drinks: [] };
  ev.organizations = [{ id: 'oa', name: 'Verein A' }, { id: 'ob', name: 'Genossenschaft B' }];
  ev.settings.features = { paid: true, groups: true, discounts: true };
  ev.drinks = [
    { ...D.emptyDrink(), id: 'cock', name: 'Cocktail', kind: 'drink', priceCents: 600, vatRate: 19, depositCents: 200, sellerOrgId: 'oa', status: 'published' },
    { ...D.emptyDrink(), id: 'shirt', name: 'T-Shirt', kind: 'merch', priceCents: 1999, vatRate: 19, sellerOrgId: 'ob', status: 'published' },
    { ...D.emptyDrink(), id: 'frei', name: 'Wasser', kind: 'drink', priceCents: 0, status: 'published' },
  ];
  D.migrateItems(ev);
  const g = { ...D.GROUP_DEFAULTS, id: 'g1', name: 'Mitglieder', label: 'Mitglied', access: 'link', code: 'ABC-123', discountPercent: 25, ...extra };
  ev.settings.priorityGroups = [g];
  return { ev, g };
}

test('discountFor: Prozent, Filter, Schalter, nie auf kostenlose Artikel', () => {
  const { ev, g } = eventWithDiscount();
  const [cock, shirt, frei] = ev.drinks;
  assert.deepEqual(D.discountFor(ev, g, cock), { percent: 25, cents: 150, label: '−25 % Mitglied' });
  assert.equal(D.discountFor(ev, g, shirt).cents, 500); // 19,99 € × 25 % = 4,9975 → 5,00 €
  assert.equal(D.discountFor(ev, g, frei), null, 'kostenlose Artikel ohne Rabatt');
  assert.equal(D.discountFor(ev, null, cock), null, 'ohne Gruppe kein Rabatt');
  assert.equal(D.discountFor(ev, { ...g, discountKinds: ['drink'] }, shirt), null, 'nur Getränke');
  assert.equal(D.discountFor(ev, { ...g, discountSellerOrgIds: ['ob'] }, cock), null, 'nur Verkäufer B');
  assert.equal(D.discountFor(ev, g, { ...cock, discountable: false }), null, 'Artikel nicht rabattfähig');
  assert.equal(D.discountFor({ ...ev, settings: { ...ev.settings, features: { paid: true, groups: true, discounts: false } } }, g, cock), null, 'Schalter aus');
  assert.equal(D.discountFor({ ...ev, settings: { ...ev.settings, features: { paid: false, groups: true, discounts: true } } }, g, cock), null, 'ohne Verkauf kein Rabatt');
  assert.equal(D.discountFor(ev, { ...g, discountPercent: 100 }, cock).cents, 600);
  const info = D.groupDiscountInfo(ev, g);
  assert.deepEqual(info.prices, { cock: 450, shirt: 1499 });
  assert.equal(D.groupDiscountInfo(ev, { ...g, discountPercent: 0 }), null);
});

test('Prüfung: Rabatt außerhalb 0–100, kein passender Artikel, Preis unter Einkauf', () => {
  let { ev } = eventWithDiscount({ discountPercent: 120 });
  assert.ok(D.validateEvent(ev).some((i) => i.severity === 'error' && /Rabatt/.test(i.message)));
  ({ ev } = eventWithDiscount({ discountKinds: ['food'] }));
  assert.ok(D.validateEvent(ev).some((i) => i.severity === 'warning' && /Rabatt/.test(i.message)));
  ({ ev } = eventWithDiscount({ discountPercent: 50 }));
  ev.drinks[0].costCents = 300; // netto nach Rabatt 3,00 € / 1,19 = 2,52 € < 3,00 €
  assert.ok(D.validateEvent(ev).some((i) => i.severity === 'warning' && /10 Abs\. 5 UStG/.test(i.message)));
});

test('Bestellung mit Gruppenlink: Rabatt je Position festgeschrieben, Zahlbetrag, Export, Beleg, Theke', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-rabatt-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  let ev = await require('../server/seed').seedDemoEvent(app.repo);
  const [orgA, orgB] = ev.organizations;
  const [d0, d1, d2] = ev.drinks;
  ev.drinks[0] = { ...d0, priceCents: 600, vatRate: 19, depositCents: 200, sellerOrgId: orgA.id, status: 'published' };
  ev.drinks[1] = { ...d1, priceCents: 1999, vatRate: 19, sellerOrgId: orgB.id, status: 'published' };
  ev.drinks[2] = { ...d2, priceCents: 0, status: 'published' };
  ev.settings.features = { ...(ev.settings.features || {}), paid: true, groups: true, discounts: true };
  ev.settings.priorityGroups = [{ ...D.GROUP_DEFAULTS, id: 'g1', name: 'Mitglieder', label: 'Mitglied', access: 'link', code: 'ABC-123', drinksPerOrder: 3, discountPercent: 25 }];
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.settings.mobileOrdering = true;
  ev.settings.maxItemsPerOrder = 4;
  ev.settings.maxDrinksPerOrder = 3;
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); aufraeumen(dir); });
  const url = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(url);
  const phone = client(url);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });

  // Einstellungen über die Administration: Prozent gerundet, Arten gefiltert
  let adm = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: adm.rev, settings: { priorityGroups: [{ ...adm.settings.priorityGroups[0], discountPercent: '25', discountKinds: ['drink', 'merch', 'quatsch'] }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.settings.priorityGroups[0].discountPercent, 25);
  assert.deepEqual(r.data.event.settings.priorityGroups[0].discountKinds, ['drink', 'merch']);
  assert.equal(r.data.event.settings.features.discounts, true);
  const { code, id: groupId } = r.data.event.settings.priorityGroups[0];

  // Gruppenlink liefert die rabattierten Preise fürs Handy
  r = await phone('POST', '/api/guest/group-check', { code: code.toLowerCase() });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.group.discount.label, '−25 % Mitglied');
  assert.deepEqual(r.data.group.discount.prices, { [d0.id]: 450, [d1.id]: 1499 });

  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d0.id, d1.id, d2.id], idempotencyKey: 'r1', channel: 'mobile', groupCode: code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const stored = await app.repo.getOrder(r.data.order.id);
  const line = (id) => stored.lines.find((l) => l.itemId === id);
  assert.equal(line(d0.id).unitPriceCents, 450);
  assert.equal(line(d0.id).listPriceCents, 600);
  assert.equal(line(d0.id).discountCents, 150);
  assert.equal(line(d0.id).depositCents, 200, 'Pfand ohne Rabatt');
  assert.equal(line(d1.id).unitPriceCents, 1499);
  assert.equal(line(d2.id).discountCents, undefined);
  assert.equal(stored.payment.amountCents, 450 + 200 + 1499);
  assert.match(D.checkoutDescription(stored), /\(−25 % Mitglied\):/);

  // Rabatt später ändern: bestehende Bestellung bleibt, wie sie war
  adm = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  await staff('PUT', `/api/admin/events/${ev.id}`, { rev: adm.rev, settings: { priorityGroups: [{ ...adm.settings.priorityGroups[0], discountPercent: 10 }] } });
  assert.equal((await app.repo.getOrder(stored.id)).payment.amountCents, 2149);

  // Normaler Gast zahlt den Listenpreis
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d0.id], idempotencyKey: 'r2', channel: 'mobile' });
  assert.equal((await app.repo.getOrder(r.data.order.id)).payment.amountCents, 800);

  // Theke wählt die Gruppe: Rabatt gilt auch dort (jetzt 10 %)
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [d0.id], idempotencyKey: 'r3', priorityGroupId: groupId });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const counter = await app.repo.getOrder(r.data.order.id);
  assert.equal(counter.lines[0].unitPriceCents, 540);
  assert.equal(counter.lines[0].discountLabel, '−10 % Mitglied');

  // Bezahlen, Export und Beleg
  r = await staff('POST', `/api/bar/orders/${stored.id}/payment`, { status: 'paid', station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze.csv`)).data;
  const head = csv.split(/\r?\n/)[0];
  assert.match(head, /Listenpreis brutto;Rabatt brutto;Rabattgrund/);
  assert.ok(csv.split(/\r?\n/).some((l) => l.includes(d0.name) && /"6,00";"1,50";−25 % Mitglied$/.test(l)), csv);
  const sums = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze-summen.csv`)).data;
  assert.match(sums.split(/\r?\n/)[0], /Gewährte Rabatte brutto/);
  assert.ok(sums.split(/\r?\n/).some((l) => l.includes(orgA.name) && /"1,50"\s*$/.test(l)), sums);
  const receipt = (await phone('GET', `/api/receipt/${stored.receiptToken}`)).data.receipt;
  const rl = receipt.sellers.flatMap((s) => s.lines).find((l) => l.name === d0.name);
  assert.equal(rl.unitCents, 450);
  assert.equal(rl.listPriceCents, 600);
  assert.equal(rl.discountLabel, '−25 % Mitglied');
  assert.equal(receipt.totalCents, 2149);

  // Statistik zeigt gewährte Rabatte je Gruppe
  const stats = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data;
  const g = (stats.stats || stats).byPriorityGroup.find((x) => x.name === 'Mitglieder');
  assert.equal(g.discountCents, 650);
});
