'use strict';
// Befunde der Generalprobe vom 12.12.2026 (1.16.3): Erstattung bleibt erstattet, mehrere Verkäufer
// am Terminal, Spendentext bei bezahlten Bestellungen, Adresse der Bestellseite.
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
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* CSV */ }
    return { status: res.status, data };
  };
}
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Zeitüberschreitung'); await new Promise((r) => setTimeout(r, 50)); }
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Stand mit zwei Verkäufern (Brezel: erste Organisation, Tasche: zweite) und einem Terminal für alle
async function setup(t, env) {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-gp-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, ...env }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const [org1, org2] = ev.organizations;
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_all', name: 'Solo', stationId: null, sellerOrgId: null }] };
  ev.settings.maxItemsPerOrder = 3;
  ev.drinks.push({ ...D.emptyDrink(), id: 'brz', name: 'Brezel', kind: 'food', status: 'published', categoryId: ev.categories[0].id, shortDescription: 'Brezel', ingredients: ['Mehl'], allergens: 'Gluten', priceCents: 250, vatRate: 7, sellerOrgId: org1.id });
  ev.drinks.push({ ...D.emptyDrink(), id: 'tsh', name: 'Tasche', kind: 'merch', status: 'published', categoryId: ev.categories[0].id, shortDescription: 'Tasche', ingredients: [], priceCents: 800, vatRate: 19, sellerOrgId: org2.id });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  return { app, ev, fake, staff, guest, org1, org2 };
}

test('Erstattung kurz nach der SumUp-Zahlung bleibt erstattet', async (t) => {
  const { app, ev, fake, staff, guest } = await setup(t, { SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' });
  await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['brz'], idempotencyKey: 'r1', channel: 'kiosk' });
  const o = await app.repo.findOrderByKey('r1');
  assert.equal((await staff('POST', `/api/bar/orders/${o.id}/terminal`, {})).status, 200);
  fake.st.tx.set('ctx_1', { status: 'SUCCESSFUL', transaction_code: 'TX1', id: 'uuid-1' });
  await until(async () => (await app.repo.getOrder(o.id)).payment.status === 'paid');
  // Storno mit Grund, dann Erstattung festhalten
  assert.equal((await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'cancelled', reason: 'Gast wollte nicht' })).status, 200);
  const r = await staff('POST', `/api/bar/orders/${o.id}/payment`, { status: 'refunded', reason: 'Storno' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Der SumUp-Abgleich läuft alle 3 Sekunden und meldet weiter SUCCESSFUL: darf nichts ändern
  await sleep(3600);
  const after = await app.repo.getOrder(o.id);
  assert.equal(after.payment.status, 'refunded');
  assert.ok(!after.payment.attempts.slice(-1)[0].status.includes('paid'), JSON.stringify(after.payment.attempts));
  // Erneut am Terminal kassieren geht nicht
  const again = await staff('POST', `/api/bar/orders/${o.id}/terminal`, {});
  assert.equal(again.status, 409);
  assert.match(again.data.error, /erstattet/);
  // Summen: nicht im Umsatz, sondern als erstattet
  const sums = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze-summen.csv`)).data;
  const row = sums.split(/\r?\n/).find((l) => l.includes(';7;'));
  assert.ok(row, sums);
  assert.match(row, /;"0,00";.*;"2,50";"0,00"$/, row);
});

test('Mehrere Verkäufer: mit gemeinsamem SumUp-Konto am Terminal kassieren', async (t) => {
  const { app, ev, fake, staff, guest } = await setup(t, { SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' });
  const state = (await staff('GET', '/api/bar/state')).data;
  assert.equal(state.event.payment.sharedAccount, true);
  await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['brz', 'tsh'], idempotencyKey: 'm1', channel: 'kiosk' });
  const o = await app.repo.findOrderByKey('m1');
  assert.equal(o.payment.amountCents, 1050);
  const r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(fake.st.checkouts[0].reader, 'rdr_all');
  assert.equal(fake.st.checkouts[0].body.total_amount.value, 1050);
  fake.st.tx.set('ctx_1', { status: 'SUCCESSFUL', transaction_code: 'TXM', id: 'uuid-m' });
  await until(async () => (await app.repo.getOrder(o.id)).payment.status === 'paid');
});

test('Mehrere Verkäufer mit eigenen Konten: klare Meldung statt Terminal', async (t) => {
  const { app, ev, staff, guest } = await setup(t, { SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1', SUMUP_ACCOUNTS: JSON.stringify({ verdigado: { apiKey: 'sup_sk_test', merchantCode: 'MOWN' } }) });
  const state = (await staff('GET', '/api/bar/state')).data;
  assert.equal(state.event.payment.sharedAccount, false);
  await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['brz', 'tsh'], idempotencyKey: 'm2', channel: 'kiosk' });
  const o = await app.repo.findOrderByKey('m2');
  const r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, {});
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'mixed_sellers');
  assert.match(r.data.error, /Karte anderes Gerät/);
});

test('Spendentext: bei Bestellungen mit Preis nicht „kostenlos“, Monitor neutral', () => {
  const ev = D.emptyEvent('x');
  ev.settings.donation = { ...D.DEFAULT_DONATION, enabled: true, options: [{ id: 'don_abcd', type: 'paypal', active: true, label: 'PayPal', url: 'https://paypal.me/test' }], monitorOptionId: 'don_abcd' };
  const pub = D.publicDonation(ev);
  assert.match(pub.text, /kostenlos/);
  assert.doesNotMatch(pub.paidText, /kostenlos/);
  // Nur Gratis-Drinks: Monitor sagt weiter „kostenlos“
  assert.match(D.monitorDonation(ev).text, /kostenlos/);
  ev.settings.features = { ...(ev.settings.features || {}), paid: true };
  ev.drinks.push({ ...D.emptyDrink(), id: 'p', name: 'Brezel', status: 'published', priceCents: 250 });
  assert.doesNotMatch(D.monitorDonation(ev).text, /kostenlos/);
  // Eigener Monitortext bleibt
  ev.settings.donation.monitorText = 'Eigener Text';
  assert.equal(D.monitorDonation(ev).text, 'Eigener Text');
});

test('Adresse der Bestellseite muss auf /m enden', () => {
  assert.equal(D.guestPageUrlOk('http://192.168.178.64:8080/m'), true);
  assert.equal(D.guestPageUrlOk('https://drinks.example.org/m/'), true);
  assert.equal(D.guestPageUrlOk('https://drinks.example.org/e/stand-1/m'), true);
  assert.equal(D.guestPageUrlOk('http://localhost:8080'), false);
  assert.equal(D.guestPageUrlOk('http://localhost:8080/kiosk'), false);
  const ev = D.emptyEvent('x');
  ev.settings.guestAccess = { ...ev.settings.guestAccess, localUrl: 'http://localhost:8080' };
  const issues = D.validateEvent(ev);
  assert.ok(issues.some((i) => i.path === 'settings.guestAccess.localUrl' && /\/m/.test(i.message)), JSON.stringify(issues));
  ev.settings.guestAccess.localUrl = 'http://localhost:8080/m';
  assert.ok(!D.validateEvent(ev).some((i) => i.path === 'settings.guestAccess.localUrl'));
});

// Kleine Befunde der Generalprobe (1.16.4)
test('Kopie: Kurzname folgt dem neuen Namen, leere „Neue Kategorie“ fällt weg', async (t) => {
  const { app, ev, staff } = await setup(t, {});
  ev.categories.push({ id: 'cat_leer', name: 'Neue Kategorie' });
  await app.repo.saveEvent(ev);
  let r = await staff('POST', `/api/admin/events/${ev.id}/duplicate`, {});
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const copy = r.data.event;
  assert.ok(D.slugFromName(copy.slug, copy.name), copy.slug);
  assert.ok(!copy.categories.some((c) => c.name === 'Neue Kategorie'));
  r = await staff('PUT', `/api/admin/events/${copy.id}`, { rev: copy.rev, name: 'Herbstmesse 2027', slug: copy.slug });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.slug, 'herbstmesse-2027');
  // Selbst gewählter Kurzname bleibt
  r = await staff('PUT', `/api/admin/events/${copy.id}`, { rev: r.data.event.rev, name: 'Herbstmesse 2027', slug: 'herbst' });
  r = await staff('PUT', `/api/admin/events/${copy.id}`, { rev: r.data.event.rev, name: 'Wintermesse', slug: 'herbst' });
  assert.equal(r.data.event.slug, 'herbst');
});

test('Bestell-CSV in Ortszeit und deutsch, Bar kennt Allergene', async (t) => {
  const { ev, staff, guest } = await setup(t, {});
  const o = (await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['brz'], idempotencyKey: 'csv1', channel: 'kiosk' })).data.order;
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/orders.csv`)).data;
  assert.match(csv, /;Artikel;/);
  const line = csv.split('\r\n').find((l) => l.startsWith(o.number));
  assert.match(line, /;neu;/);
  assert.match(line, /;offen;/);
  assert.match(line, /;\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2};/);
  assert.doesNotMatch(line, /T\d{2}:\d{2}.*Z/);
  const bar = (await staff('GET', '/api/bar/state')).data;
  assert.match(bar.event.drinks.find((d) => d.id === 'brz').allergens, /Gluten/);
});

test('Texte: Sponsorsatz ohne „Dein“, Begrüßung der Gruppe ohne Zeitfenster', () => {
  const ev = { ...D.emptyEvent('x'), drinks: [] };
  ev.settings.texts = { confirmSponsorLine: 'Dein {drink} geht aufs Haus. Gesponsert von {sponsoren}.' };
  D.migrateItems(ev);
  assert.equal(D.sponsorLine(ev, 'confirmSponsorLine', 'Grüne Brause', ['A']), 'Grüne Brause geht aufs Haus. Gesponsert von A.');
  const g = { id: 'g', name: 'Gäste', label: 'Ehrengast', access: 'link', window: 'event', welcomeText: 'Während eures Treffens bestellt ihr bequem am Handy und werdet an der Bar bevorzugt.' };
  assert.doesNotMatch(D.publicGroupInfo(g).welcomeText, /Treffens/);
  assert.match(D.publicGroupInfo({ ...g, window: 'time', from: '2026-12-12T10:00', until: '2026-12-12T12:00' }).welcomeText, /Treffens/);
});
