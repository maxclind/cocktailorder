'use strict';
// SumUp-Kartenterminal gegen einen nachgebauten SumUp-Server: koppeln, kassieren, Ergebnis abfragen,
// abgelehnte Karte, Abbruch, offline, Verkäuferkonten.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const { createSumUp } = require('../server/sumup');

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

test('SumUp-Client: Konto je Verkäufer, sonst allgemeines Konto', () => {
  const s = createSumUp({ apiKey: 'k', merchantCode: 'M0', accounts: { verdigado: { apiKey: 'k1', merchantCode: 'M1' } } });
  assert.equal(s.accountFor({ id: 'x', shortName: 'Verdigado', name: 'verdigado eG' }).merchantCode, 'M1');
  assert.equal(s.accountFor({ id: 'y', name: 'netzbegrünung e.V.' }).merchantCode, 'M0');
  assert.equal(createSumUp({}).configured(), false);
  assert.equal(createSumUp({}).accountFor({ name: 'x' }), null);
});

test('SumUp: koppeln, kassieren, abgelehnt, Abbruch, offline', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-su-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [] };
  ev.settings.maxItemsPerOrder = 2;
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Brezel', kind: 'snack', status: 'published', categoryId: ev.categories[0].id, shortDescription: 'Brezel', ingredients: ['Mehl'], priceCents: 350, sellerOrgId: org.id });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);

  // Ohne Terminal: Hinweis in der Prüfung
  let adm = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  assert.ok(adm.issues.some((i) => i.path === 'settings.payment.readers'));
  assert.equal(adm.sumup.configured, true);
  assert.ok(adm.sumup.sellers.find((x) => x.orgId === org.id).account);

  // Falscher Code, dann koppeln
  let r = await staff('POST', '/api/admin/sumup/readers', { eventId: ev.id, pairingCode: 'XXX', name: 'Solo Bar', sellerOrgId: org.id });
  assert.equal(r.status, 409);
  assert.match(r.data.error || r.data.message, /Kopplungscode/);
  r = await staff('POST', '/api/admin/sumup/readers', { eventId: ev.id, pairingCode: 'abc123', name: 'Solo Bar', sellerOrgId: org.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.settings.payment.readers[0].id, 'rdr_1');
  assert.ok(!r.data.event.issues.some((i) => i.path === 'settings.payment.readers'));
  // Übernehmen findet nichts Neues
  r = await staff('POST', '/api/admin/sumup/readers', { eventId: ev.id });
  assert.equal(r.data.added.length, 0);
  // Zustand
  r = await staff('GET', `/api/admin/sumup?eventId=${ev.id}`);
  assert.equal(r.data.readers[0].online, true);

  // Bestellung mit Brezel: offen, Terminal starten
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [ev.drinks[0].id, 'snk'], idempotencyKey: 's1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o1 = await app.repo.findOrderByKey('s1');
  assert.equal(o1.payment.status, 'open');
  r = await staff('POST', `/api/bar/orders/${o1.id}/terminal`, {});
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.status, 'pending');
  assert.deepEqual(fake.st.checkouts[0].body.total_amount, { currency: 'EUR', minor_unit: 2, value: 350 });
  assert.match(fake.st.checkouts[0].body.description, new RegExp(`^${o1.number}: 1× .+ 3,50$`), 'Artikelliste als Beschreibung');
  // Zweiter Start während es läuft: abgelehnt
  assert.equal((await staff('POST', `/api/bar/orders/${o1.id}/terminal`, {})).data.code, 'pending');
  // Karte erfolgreich → bezahlt
  fake.st.tx.set('ctx_1', { status: 'SUCCESSFUL', transaction_code: 'TX1', id: 'uuid-tx-1' });
  const paid = await until(async () => { const o = await app.repo.getOrder(o1.id); return o.payment.status === 'paid' && o; });
  assert.equal(paid.payment.transactionCode, 'TX1');
  assert.equal(paid.payment.method, 'sumup_cloud');
  assert.equal(paid.payment.transactionId, 'uuid-tx-1');
  const exp = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze.csv`));
  const expText = typeof exp.data === 'string' ? exp.data : JSON.stringify(exp.data);
  assert.ok(expText.split('\r\n').some((l) => l.includes(o1.number) && l.includes(';TX1;uuid-tx-1;ctx_1;')), expText);

  // Abgelehnte Karte → fehlgeschlagen, erneut möglich
  await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['snk'], idempotencyKey: 's2', channel: 'kiosk' });
  const o2 = await app.repo.findOrderByKey('s2');
  await staff('POST', `/api/bar/orders/${o2.id}/terminal`, {});
  fake.st.tx.set('ctx_2', { status: 'FAILED' });
  const failed = await until(async () => { const o = await app.repo.getOrder(o2.id); return o.payment.status === 'failed' && o; });
  assert.match(failed.payment.error, /abgelehnt/);
  // Abbruch durch die Bar, später doch bezahlt → zählt
  r = await staff('POST', `/api/bar/orders/${o2.id}/terminal`, {});
  assert.equal(r.data.order.payment.status, 'pending');
  r = await staff('POST', `/api/bar/orders/${o2.id}/terminal/cancel`, {});
  assert.equal(r.data.order.payment.status, 'open');
  assert.equal(fake.st.terminated, 1);
  fake.st.tx.set('ctx_3', { status: 'SUCCESSFUL', transaction_code: 'TX3' });
  await until(async () => (await app.repo.getOrder(o2.id)).payment.status === 'paid');

  // Terminal offline: klare Meldung, Bestellung bleibt offen
  await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['snk'], idempotencyKey: 's3', channel: 'kiosk' });
  const o3 = await app.repo.findOrderByKey('s3');
  fake.st.offline = true;
  r = await staff('POST', `/api/bar/orders/${o3.id}/terminal`, {});
  assert.equal(r.status, 409);
  assert.match(r.data.error || r.data.message, /offline/);
  assert.equal((await app.repo.getOrder(o3.id)).payment.status, 'open');
  // Von Hand geht immer
  r = await staff('POST', `/api/bar/orders/${o3.id}/payment`, { status: 'paid' });
  assert.equal(r.data.order.payment.status, 'paid');
  // Der Schlüssel taucht nirgends in der Veranstaltung auf
  assert.ok(!JSON.stringify(await app.repo.getEvent(ev.id)).includes('sup_sk_test'));
});

test('refundedCents zählt nur Erstattungen, die nicht fehlgeschlagen sind', async () => {
  const antwort = (body) => async () => ({ ok: true, status: 200, text: async () => JSON.stringify(body) });
  const acc = { apiKey: 'k', merchantCode: 'M1' };
  let s = createSumUp({ apiKey: 'k', merchantCode: 'M1', fetchImpl: antwort({ id: 't', events: [
    { type: 'PAYOUT', status: 'SUCCESSFUL', amount: 10 },
    { type: 'REFUND', status: 'SUCCESSFUL', amount: 2 },
    { type: 'REFUND', status: 'PENDING', amount: 1.5 },
    { type: 'REFUND', status: 'FAILED', amount: 4 },
  ] }) });
  assert.equal(await s.refundedCents(acc, 't'), 350);
  s = createSumUp({ apiKey: 'k', merchantCode: 'M1', fetchImpl: antwort({ id: 't', transaction_events: [{ event_type: 'REFUND', status: 'SUCCESSFUL', amount: -2 }] }) });
  assert.equal(await s.refundedCents(acc, 't'), 200);
  s = createSumUp({ apiKey: 'k', merchantCode: 'M1', fetchImpl: antwort({ id: 't', status: 'SUCCESSFUL' }) });
  assert.equal(await s.refundedCents(acc, 't'), null);
});
