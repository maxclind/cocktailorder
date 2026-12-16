'use strict';
// Pfand, Beleg für Gäste, DATEV-Export und Barcode-Scanner (1.16.0)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { fakeSumUp } = require('./fake-sumup');
const aufraeumen = require('./aufraeumen');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const buf = Buffer.from(await res.arrayBuffer());
    const text = buf.toString('utf8');
    let data = text;
    try { data = JSON.parse(text); } catch { /* CSV, HTML */ }
    return { status: res.status, data, buf, headers: res.headers };
  };
}
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Zeitüberschreitung'); await new Promise((r) => setTimeout(r, 50)); }
};

test('Pfand und Erstattungen ergeben eigene Umsatzzeilen und DATEV-Buchungen', () => {
  const ev = D.emptyEvent('Messe');
  const org = { ...D.emptyOrganization(), id: 'org_a', name: 'verdigado eG', address: 'Musterweg 1\n12345 Musterstadt' };
  ev.organizations = [org];
  ev.settings.datev = { chart: 'SKR03', transit: '', revenue19: '', revenue7: '8301', revenue0: '', sellers: { org_a: { advisorNumber: '1234567', clientNumber: '12345' } } };
  const order = {
    id: 'o1', number: 'A-001', test: false, status: 'picked_up', createdAt: '2026-12-12T10:00:00.000Z',
    lines: [
      { lineId: 'l1', name: 'Mule', kind: 'drink', quantity: 1, unitPriceCents: 0, vatRate: null, depositCents: 200, depositVatRate: 19, sellerOrgId: 'org_a', sponsors: [{ name: 'netzbegrünung e.V.' }] },
      { lineId: 'l2', name: 'Brezel', kind: 'snack', quantity: 1, unitPriceCents: 250, vatRate: 7, depositCents: 0, sellerOrgId: 'org_a', sponsors: [] },
    ],
    payment: { status: 'paid', amountCents: 450, currency: 'EUR', method: 'sumup_cloud', transactionCode: 'TX1', transactionId: 'tid1', paidAt: '2026-12-12T10:01:00.000Z',
      depositReturns: [{ at: '2026-12-12T15:00:00.000Z', units: 1, cents: 200, method: 'sumup_refund', lines: [{ lineId: 'l1', units: 1, cents: 200, vatRate: 19 }] }] },
  };
  const rows = D.salesRows(ev, [order]);
  assert.deepEqual(rows.map((r) => [r.item, r.grossCents, r.vatRate]), [['Pfand Mule', 200, 19], ['Brezel', 250, 7], ['Pfandrückgabe Mule', -200, 19]]);
  const totals = D.salesTotals(rows);
  assert.equal(totals.find((t) => t.vatRate === 19).grossCents, 0);
  assert.equal(D.depositSummary(order).openUnits, 0);
  assert.equal(D.checkoutDescription(order), 'A-001: 1× Brezel 2,50; 1× Pfand 2,00');

  const book = D.datevBookings(ev, [order], 'org_a');
  assert.deepEqual(book.map((b) => [b.sign, b.cents, b.account]), [['S', 200, '8400'], ['S', 250, '8301'], ['H', 200, '8400']]);
  const { text } = D.datevCsv(ev, [order], 'org_a', { now: new Date('2026-12-13T09:00:00Z') });
  const lines = text.trim().split('\r\n');
  assert.match(lines[0], /^"EXTF";700;21;"Buchungsstapel";13;\d{17};;"RE";"";"";1234567;12345;20260101;4;20261212;20261212;/);
  assert.equal(lines[0].split(';').length, 31);
  assert.match(lines[1], /^Umsatz \(ohne Soll\/Haben-Kz\);Soll\/Haben-Kennzeichen;/);
  assert.equal(lines[3], '2,50;"S";"EUR";;;"";1360;8301;"";1212;"A-001";"";;"Verkauf A-001 SumUp TX1"');
  assert.equal(lines[4], '2,00;"H";"EUR";;;"";1360;8400;"";1212;"A-001";"";;"Pfandrückgabe A-001 SumUp TX1"');
  assert.equal(D.toWindows1252('ä€').toString('hex'), 'e480');
  assert.throws(() => D.datevCsv({ ...ev, settings: { ...ev.settings, datev: { sellers: {} } } }, [order], 'org_a'), /Berater- und Mandantennummer/);

  const r = D.receiptView(ev, order);
  assert.equal(r.sellers[0].address, org.address);
  assert.deepEqual(r.sellers[0].lines.map((l) => l.name), ['Pfand Mule', 'Brezel']);
  assert.deepEqual(r.free, [{ name: 'Mule', quantity: 1, sponsors: ['netzbegrünung e.V.'] }]);
  assert.deepEqual(r.sellers[0].vat.map((v) => [v.vatRate, v.grossCents, v.vatCents]), [[19, 200, 32], [7, 250, 16]]);
  assert.equal(D.receiptView(ev, { ...order, payment: { ...order.payment, status: 'open' } }), null);
});

test('Prüfung: Pfand braucht Verkäufer, Barcodes eindeutig, Anschrift für Belege', () => {
  const ev = D.emptyEvent('Messe');
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.organizations = [{ ...D.emptyOrganization(), id: 'org_a', name: 'A' }];
  const base = { ...D.emptyDrink(), status: 'published', categoryId: ev.categories[0].id, shortDescription: 'x', ingredients: ['x'] };
  ev.drinks = [
    { ...base, id: 'd1', name: 'Mule', depositCents: 200, sponsorOrgIds: ['org_a'], barcode: '400' },
    { ...base, id: 'd2', name: 'Shirt', kind: 'merch', priceCents: 1500, vatRate: 19, sellerOrgId: 'org_a', barcode: '400' },
  ];
  const paths = D.validateEvent(ev).map((i) => i.path);
  assert.ok(paths.includes('drinks.d1.sellerOrgId'));
  assert.ok(paths.includes('drinks.d2.barcode'));
  assert.ok(paths.includes('organizations.org_a.address'));
});

test('Pfand am SumUp-Terminal erstatten, Beleg, Scanner und DATEV über die Schnittstelle', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-pf-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  org.address = 'Musterweg 1, 12345 Musterstadt';
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_1', name: 'Solo', stationId: null, sellerOrgId: org.id }] };
  ev.settings.maxItemsPerOrder = 1;
  const cup = ev.drinks.find((d) => d.status === 'published');
  Object.assign(cup, { depositCents: 200, sellerOrgId: org.id });
  ev.drinks.push({ ...D.emptyDrink(), id: 'shirt', name: 'Shirt', kind: 'merch', status: 'published', categoryId: ev.categories[0].id, shortDescription: 'Shirt', priceCents: 1500, vatRate: 19, sellerOrgId: org.id, barcode: '4006381333931' });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);

  // Gäste sehen das Pfand
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.match(pub.drinks.find((d) => d.id === cup.id).depositText, /^2,00\s€ Pfand$/);

  // Gesponserter Drink mit Pfand: Bestellung kostet 2 €
  let r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'p1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o = r.data.order;
  assert.equal(o.payment.amountCents, 200);
  assert.equal(o.receiptUrl, '');
  // Pfand zurück geht erst nach der Zahlung
  assert.equal((await staff('POST', `/api/bar/orders/${o.id}/deposit-return`, { units: 1 })).status, 409);

  r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, { station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(fake.st.checkouts[0].body.description, /Pfand 2,00/);
  fake.st.tx.set(fake.st.checkouts[0].id, { status: 'SUCCESSFUL', transaction_code: 'TXP', id: 'tid-p' });
  const paid = await until(async () => { const s = (await staff('GET', '/api/bar/state')).data.orders.find((x) => x.id === o.id); return s.payment.status === 'paid' && s; });

  // Beleg: Gast bekommt die Adresse, die Seite und die Daten sind öffentlich
  const mine = (await guest('GET', `/api/guest/orders/by-key/p1?eventId=${ev.id}`)).data.order;
  assert.match(mine.receiptUrl, /^\/beleg\/[A-Za-z0-9_-]{24}$/);
  const page = await guest('GET', mine.receiptUrl);
  assert.equal(page.status, 200);
  assert.match(page.data, /beleg\.js/);
  const rec = (await guest('GET', `/api/receipt/${mine.receiptUrl.split('/').pop()}`)).data.receipt;
  assert.equal(rec.number, o.number);
  assert.equal(rec.transactionCode, 'TXP');
  assert.equal(rec.sellers[0].address, org.address);
  assert.equal(rec.depositOpenUnits, 1);
  assert.equal((await guest('GET', '/api/receipt/xxxxxxxxxxxxxxxxxxxxxxxx')).status, 404);

  // Scanner: Beleg-QR und Bestellnummer finden die Bestellung, Barcode den Artikel
  r = await staff('GET', `/api/bar/lookup?q=${encodeURIComponent(`http://x${mine.receiptUrl}`)}`);
  assert.equal(r.data.order.id, o.id);
  assert.equal(r.data.deposit.openUnits, 1);
  assert.equal((await staff('GET', `/api/bar/lookup?q=${encodeURIComponent(o.number.toLowerCase())}`)).data.order.id, o.id);
  assert.equal((await staff('GET', '/api/bar/lookup?q=4006381333931')).data.item.id, 'shirt');
  assert.equal((await staff('GET', '/api/bar/lookup?q=999')).status, 404);
  assert.equal((await guest('GET', '/api/bar/lookup?q=999')).status, 401);

  // Pfand zurück über SumUp (Teil-Erstattung in Euro)
  r = await staff('POST', `/api/bar/orders/${paid.id}/deposit-return`, { units: 1, station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(fake.st.refunds, [{ transactionId: 'tid-p', amount: 2 }]);
  assert.equal(r.data.order.payment.depositReturns[0].method, 'sumup_refund');
  assert.equal((await staff('POST', `/api/bar/orders/${paid.id}/deposit-return`, { units: 1 })).data.code, 'no_deposit');
  // Volle Erstattung danach gesperrt
  assert.equal((await staff('POST', `/api/bar/orders/${paid.id}/payment`, { status: 'refunded', reason: 'Test' })).data.code, 'deposit_returned');

  // Theke: mehrere Artikel per Scanner, SumUp lehnt Erstattung ab → von Hand festhalten
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: ['shirt', 'shirt', cup.id], idempotencyKey: 't1' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.amountCents, 3200);
  const o2 = r.data.order;
  await staff('POST', `/api/bar/orders/${o2.id}/payment`, { status: 'paid', station: 'Theke' });
  assert.equal((await staff('POST', `/api/bar/orders/${o2.id}/deposit-return`, { units: 1 })).data.code, 'external_needed');
  r = await staff('POST', `/api/bar/orders/${o2.id}/deposit-return`, { units: 1, external: true });
  assert.equal(r.status, 200);
  assert.equal(r.data.order.payment.depositReturns[0].method, 'card_external');
  assert.equal(fake.st.refunds.length, 1);

  // DATEV: ohne Nummern Hinweis, mit Nummern Windows-1252-Datei
  r = await staff('GET', `/api/admin/events/${ev.id}/datev.csv?seller=${org.id}`);
  assert.equal(r.status, 409);
  const adm = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  adm.settings.datev = { chart: 'SKR04', transit: '', revenue19: 'abc', revenue7: '', revenue0: '', sellers: { [org.id]: { advisorNumber: '29098', clientNumber: '55003' } } };
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { settings: adm.settings, rev: adm.rev, updatedAt: adm.updatedAt });
  assert.equal(r.status, 200, JSON.stringify(r.data).slice(0, 300));
  r = await staff('GET', `/api/admin/events/${ev.id}/datev.csv?seller=${org.id}`);
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /windows-1252/);
  const text = r.buf.toString('latin1');
  assert.match(text, /^"EXTF";700;21;"Buchungsstapel";13;\d{17};;"RE";"";"";29098;55003;/);
  assert.match(text, /"04"/);
  assert.match(text, /\r\n32,00;"S";"EUR";;;"";1460;4400;"";\d{4};"A-002"/);
  assert.match(text, /"Pfandr\xfcckgabe /);

  // Umsatz-Export enthält Pfand und Rückgaben
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze.csv`)).data;
  assert.match(csv, /Pfand /);
  assert.match(csv, /Pfandrückgabe/);
});
