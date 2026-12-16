'use strict';
// Nur Kartenzahlung (1.15.0): kein Bargeld in der App, bezahlte Verkäufe bleiben erhalten,
// Umsatz-Export je Position und Summen je Verkäufer und Steuersatz.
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

test('splitVat zerlegt Brutto in Netto und Steuer', () => {
  assert.deepEqual(D.splitVat(350, 19), { netCents: 294, vatCents: 56 });
  assert.deepEqual(D.splitVat(250, 7), { netCents: 234, vatCents: 16 });
  assert.deepEqual(D.splitVat(300, 0), { netCents: 300, vatCents: 0 });
  assert.deepEqual(D.splitVat(300, null), { netCents: null, vatCents: null });
});

test('Nur Kartenzahlung: Karte statt Bargeld, Erstattung und Storno mit Grund, Löschsperre, Umsatz-Export', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-k-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  let ev = await require('../server/seed').seedDemoEvent(app.repo);
  const [orgA, orgB] = ev.organizations;
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.settings.payment = { mode: 'manual', timing: 'at_pickup', readers: [] };
  ev.settings.maxItemsPerOrder = 3;
  ev.settings.maxDrinksPerOrder = 3;
  ev.drinks[0] = { ...ev.drinks[0], priceCents: 350, vatRate: 19, volume: '0,3 l', sellerOrgId: orgA.id, status: 'published' };
  ev.drinks[1] = { ...ev.drinks[1], priceCents: 300, vatRate: null, volume: '', sellerOrgId: orgB.id, status: 'published' };
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });

  // Hinweise in der Administration: Steuersatz und Menge fehlen
  const adm = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  const paths = adm.issues.map((i) => i.path);
  assert.ok(paths.includes(`drinks.${ev.drinks[1].id}.vatRate`), 'Steuersatz fehlt');
  assert.ok(paths.includes(`drinks.${ev.drinks[1].id}.volume`), 'Menge fehlt');
  assert.ok(!paths.includes(`drinks.${ev.drinks[0].id}.volume`));

  // Gäste sehen Menge und Preis
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  const p0 = pub.drinks.find((d) => d.id === ev.drinks[0].id);
  assert.equal(p0.volume, '0,3 l');
  assert.match(p0.priceText, /^3,50\s€$/);

  const order = async (key, ids) => (await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ids, idempotencyKey: key, channel: 'kiosk' })).data.order;
  const pay = (id, body) => staff('POST', `/api/bar/orders/${id}/payment`, body);

  // „Bezahlt“ heißt Karte an einem anderen Gerät
  const o1 = await order('k1', [ev.drinks[0].id]);
  let r = await pay(o1.id, { status: 'paid', station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.method, 'card_external');
  assert.ok(r.data.order.payment.paidAt);
  // Bezahlt kann nicht erlassen werden, Erstattung braucht Grund
  assert.equal((await pay(o1.id, { status: 'waived' })).status, 409);
  r = await pay(o1.id, { status: 'refunded' });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'reason_required');

  // Storno einer bezahlten Bestellung nur mit Grund
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'cancelled' });
  assert.equal(r.status, 400);
  assert.equal(r.data.code, 'reason_required');
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'cancelled', reason: 'Glas umgefallen, neu gemacht' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.status, 'paid', 'Storno lässt die Zahlung stehen');

  // Zweite Bestellung, zwei Verkäufer, dann erstattet mit Grund
  const o2 = await order('k2', [ev.drinks[0].id, ev.drinks[1].id]);
  await pay(o2.id, { status: 'paid' });
  r = await pay(o2.id, { status: 'refunded', reason: 'Falscher Betrag' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.refundReason, 'Falscher Betrag');
  assert.equal((await pay(o2.id, { status: 'open' })).status, 409, 'erstattet bleibt erstattet');
  assert.deepEqual(r.data.order.payment.attempts.map((a) => a.status), ['paid', 'refunded']);

  // Mit SumUp bezahlt: nicht zurück auf offen
  const o3 = await order('k3', [ev.drinks[1].id]);
  const stored = await app.repo.getOrder(o3.id);
  stored.payment = { ...stored.payment, status: 'paid', method: 'sumup_cloud', transactionCode: 'TX9', paidAt: new Date().toISOString() };
  await app.repo.updateOrder(stored);
  r = await pay(o3.id, { status: 'open' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'sumup_paid');

  // Erlassen ist kein Umsatz
  const o4 = await order('k4', [ev.drinks[0].id]);
  assert.equal((await pay(o4.id, { status: 'waived' })).status, 200);

  // Umsatz-Export je Position
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze.csv`)).data;
  const lines = csv.replace(/^﻿/, '').split('\r\n');
  assert.match(lines[0], /^Datum;Uhrzeit;Bestellnummer;Verkäufer;Artikel;Art;Menge;Einzelpreis brutto;Steuersatz %;Brutto;Netto;Umsatzsteuer;Zahlstatus;Zahlart;SumUp-Transaktionscode/);
  assert.equal(lines.length, 1 + 4, csv); // o1 (1), o2 (2 Positionen), o3 (1); o4 erlassen fehlt
  const row1 = lines.find((l) => l.includes(o1.number));
  assert.match(row1, /;1;"3,50";19;"3,50";"2,94";"0,56";bezahlt;Karte \(anderes Gerät\);;;;;;ja;/);
  assert.ok(lines.some((l) => l.includes(o3.number) && l.includes('TX9') && l.includes('Karte (SumUp-Terminal)')));
  assert.ok(lines.filter((l) => l.includes(o2.number)).every((l) => l.includes('erstattet') && l.includes('Falscher Betrag')));
  assert.ok(!lines.some((l) => l.includes(o4.number)));
  assert.ok(!csv.includes('Rufname'));

  // Summen je Verkäufer und Steuersatz: Erstattetes zählt nicht zum Umsatz
  const sums = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze-summen.csv`)).data.replace(/^﻿/, '').split('\r\n');
  assert.equal(sums[0], 'Verkäufer;Steuersatz %;Menge;Brutto;Netto;Umsatzsteuer;Erstattet brutto (nicht im Umsatz);Gewährte Rabatte brutto');
  const a = sums.find((l) => l.startsWith(`${orgA.name};19;`));
  assert.equal(a, `${orgA.name};19;1;"3,50";"2,94";"0,56";"3,50";"0,00"`);
  const b = sums.find((l) => l.startsWith(`${orgB.name};nicht angegeben;`));
  assert.equal(b, `${orgB.name};nicht angegeben;1;"3,00";;;"3,00";"0,00"`);

  // Löschsperre: Veranstaltung mit Verkäufen bleibt erhalten
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/close`, {})).status, 200);
  r = await staff('DELETE', `/api/admin/events/${ev.id}`);
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'has_sales');
  assert.ok(await app.repo.getEvent(ev.id));
});

test('hasRecordedSales: nur echte Verkäufe sperren das Löschen', () => {
  const paid = { test: false, payment: { amountCents: 300, status: 'paid' } };
  assert.equal(D.hasRecordedSales([paid]), true);
  assert.equal(D.hasRecordedSales([{ ...paid, test: true }]), false);
  assert.equal(D.hasRecordedSales([{ test: false, payment: { amountCents: 300, status: 'waived' } }]), false);
  assert.equal(D.hasRecordedSales([{ test: false, payment: { amountCents: 300, status: 'open', attempts: [{ status: 'paid' }] } }]), true);
  assert.equal(D.hasRecordedSales([{ test: false, payment: { amountCents: 0, status: 'free' } }]), false);
});

test('checkoutDescription: Artikelliste für SumUp, höchstens 100 Zeichen', () => {
  const line = (name, cents) => ({ name, unitPriceCents: cents, quantity: 1 });
  assert.equal(D.checkoutDescription({ number: 'A-001', lines: [line('Mule', 450), line('Mule', 450), line('Brezel', 250), line('Gartenfizz', 0)] }), 'A-001: 2× Mule 4,50; 1× Brezel 2,50');
  const long = D.checkoutDescription({ number: 'A-002', lines: Array.from({ length: 12 }, (_, i) => line(`Sehr langer Artikelname ${i}`, 300 + i)) });
  assert.ok(long.length <= 100, long);
  assert.ok(long.startsWith('A-002: 1× Sehr langer Artikelname 0 3,00'));
  assert.ok(long.endsWith('…'));
});
