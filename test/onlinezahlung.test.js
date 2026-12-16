'use strict';
// Bezahlen am Handy (SumUp-Bezahlseite, 1.25.0) gegen einen nachgebauten SumUp-Server: Bezahlseite
// anlegen und wiederverwenden, Ergebnis abfragen, Pfand über die Schnittstelle erstatten, Theke schließt
// die Bezahlseite, doppelte Zahlung wird angezeigt.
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
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const text = await res.text();
    let data = text;
    try { data = JSON.parse(text); } catch { /* CSV */ }
    return { status: res.status, data };
  };
}
const until = async (fn, ms = 15000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Zeitüberschreitung'); await new Promise((r) => setTimeout(r, 100)); }
};

test('Einstellung: Bezahlen am Handy nur mit SumUp-Terminal-Modus', () => {
  const ev = D.emptyEvent('x');
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'manual', online: true };
  assert.equal(D.paymentSettings(ev).online, false);
  ev.settings.payment.mode = 'sumup_cloud';
  assert.equal(D.paymentSettings(ev).online, true);
  assert.equal(D.publicEventView(ev).payOnline, true);
  ev.settings.features.paid = false;
  assert.equal(D.paymentSettings(ev).online, false);
  assert.equal(D.PAYMENT_METHOD_LABELS.sumup_online, 'Karte online (SumUp, Handy)');
});

test('Bezahlen am Handy: anlegen, bezahlen, Pfand erstatten, Theke schließt, doppelt bezahlt', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-onl-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  org.address = 'Musterweg 1, 12345 Musterstadt';
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_1', name: 'Solo', stationId: null, sellerOrgId: org.id }] };
  const cup = ev.drinks.find((d) => d.status === 'published');
  Object.assign(cup, { depositCents: 200, priceCents: 450, sellerOrgId: org.id });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const host = base.replace('http://', '');
  const staff = client(base);
  const guest = client(base);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);

  // Ausgeschaltet: keine Bezahlseite, Gäste sehen payOnline false
  let r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.amountCents, 650);
  assert.equal((await guest('GET', '/api/guest/event')).data.event.payOnline, false);
  r = await guest('POST', '/api/guest/orders/by-key/o1/pay-online', { eventId: ev.id });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'online_off');

  // Einschalten
  const full = await app.repo.getEvent(ev.id);
  full.settings.payment.online = true;
  await app.repo.saveEvent(full);
  assert.equal((await guest('GET', '/api/guest/event')).data.event.payOnline, true);

  // iPad: Bezahlseite anlegen, zweiter Aufruf liefert dieselbe (kein zweiter Checkout)
  r = await guest('POST', '/api/guest/orders/by-key/o1/pay-online', { eventId: ev.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match(r.data.url, /^https:\/\/checkout\.sumup\.com\/pay\/c-chk_1$/);
  const c1 = fake.st.online.get('chk_1');
  assert.equal(c1.amount, 6.5);
  assert.equal(c1.merchant_code, 'MTEST1');
  assert.match(c1.description, /Pfand 2,00/);
  assert.equal(c1.redirect_url, undefined, 'iPad ohne öffentliche Adresse: kein Rücksprung');
  r = await guest('POST', '/api/guest/orders/by-key/o1/pay-online', { eventId: ev.id });
  assert.equal(r.data.url, 'https://checkout.sumup.com/pay/c-chk_1');
  assert.equal(fake.st.online.size, 1);

  // Gast bezahlt am Handy: Bestellung wird von selbst „bezahlt · online“
  fake.payOnline('chk_1', 1);
  const paid = await until(async () => { const o = await app.repo.findOrderByKey('o1'); return o.payment.status === 'paid' && o; });
  assert.equal(paid.payment.method, 'sumup_online');
  assert.equal(paid.payment.transactionId, 'tx-online-1');
  assert.equal(paid.payment.transactionCode, 'TONL1');
  assert.equal(paid.payment.online.closed, true);
  r = await guest('POST', '/api/guest/orders/by-key/o1/pay-online', { eventId: ev.id });
  assert.equal(r.data.done, true);
  // Umsatz-Export nennt die Zahlungsart und die Checkout-ID
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/umsaetze.csv`)).data;
  assert.match(String(csv), /Karte online \(SumUp, Handy\)/);

  // Pfand zurück: über die Schnittstelle auf die Karte vom Handy
  r = await staff('POST', `/api/bar/orders/${paid.id}/deposit-return`, { units: 1, station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual(fake.st.refunds, [{ transactionId: 'tx-online-1', amount: 2 }]);

  // Handy im Stand-WLAN: Rücksprung auf die eigene Verfolgen-Seite, fremde Adressen nicht
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o2', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  r = await guest('POST', '/api/guest/orders/by-key/o2/pay-online', { eventId: ev.id, returnUrl: `http://evil.example/m?bestellung=o2` });
  assert.equal(fake.st.online.get('chk_2').redirect_url, undefined);
  // An der Theke „Karte anderes Gerät“: Bezahlseite wird geschlossen
  const o2 = await app.repo.findOrderByKey('o2');
  r = await staff('POST', `/api/bar/orders/${o2.id}/payment`, { status: 'paid', station: 'Theke' });
  assert.equal(r.status, 200);
  await until(async () => fake.st.online.get('chk_2').status === 'EXPIRED');
  await until(async () => (await app.repo.findOrderByKey('o2')).payment.online.closed);

  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o3', channel: 'kiosk' });
  r = await guest('POST', '/api/guest/orders/by-key/o3/pay-online', { eventId: ev.id, returnUrl: `http://${host}/m?bestellung=o3` });
  assert.equal(fake.st.online.get('chk_3').redirect_url, `http://${host}/m?bestellung=o3`);

  // Terminal an der Theke: Bezahlseite schließen, dann kassieren
  const o3 = await app.repo.findOrderByKey('o3');
  r = await staff('POST', `/api/bar/orders/${o3.id}/terminal`, { station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(fake.st.online.get('chk_3').status, 'EXPIRED');
  assert.equal(r.data.order.payment.status, 'pending');

  // Schon am Handy bezahlt, als die Theke das Terminal starten will: kein zweites Kassieren
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o4', channel: 'kiosk' });
  await guest('POST', '/api/guest/orders/by-key/o4/pay-online', { eventId: ev.id });
  fake.payOnline('chk_4', 4);
  const o4 = await app.repo.findOrderByKey('o4');
  const before = fake.st.checkouts.length;
  r = await staff('POST', `/api/bar/orders/${o4.id}/terminal`, { station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.abgeglichen, true);
  assert.equal(r.data.order.payment.method, 'sumup_online');
  assert.equal(fake.st.checkouts.length, before, 'Terminal wurde nicht gestartet');

  // Bezahlseite ließ sich nicht schließen (kein Internet) und der Gast zahlt trotzdem: Bar sieht den Hinweis
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o5', channel: 'kiosk' });
  await guest('POST', '/api/guest/orders/by-key/o5/pay-online', { eventId: ev.id });
  fake.st.onlineDeleteFail = true;
  const o5 = await app.repo.findOrderByKey('o5');
  r = await staff('POST', `/api/bar/orders/${o5.id}/payment`, { status: 'paid', station: 'Theke' });
  await until(async () => (await app.repo.findOrderByKey('o5')).payment.online.closeFailed);
  fake.payOnline('chk_5', 5);
  const dup = await until(async () => { const o = await app.repo.findOrderByKey('o5'); return o.payment.onlineIssue && o; });
  assert.equal(dup.payment.method, 'card_external');
  assert.equal(dup.payment.onlineIssue.kind, 'duplicate');
  assert.equal(dup.payment.onlineIssue.transactionCode, 'TONL5');
  fake.st.onlineDeleteFail = false;

  // Stornierte offene Bestellung: Bezahlseite zu
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o6', channel: 'kiosk' });
  await guest('POST', '/api/guest/orders/by-key/o6/pay-online', { eventId: ev.id });
  const o6 = await app.repo.findOrderByKey('o6');
  assert.equal((await staff('POST', `/api/bar/orders/${o6.id}/status`, { status: 'cancelled' })).status, 200);
  await until(async () => fake.st.online.get('chk_6').status === 'EXPIRED');
  assert.equal((await guest('POST', '/api/guest/orders/by-key/o6/pay-online', { eventId: ev.id })).data.code, 'cancelled');

  // SumUp lehnt Onlinezahlungen ab: verständliche Meldung, Theke geht weiter
  fake.st.onlineFail = true;
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: cup.id, idempotencyKey: 'o7', channel: 'kiosk' });
  r = await guest('POST', '/api/guest/orders/by-key/o7/pay-online', { eventId: ev.id });
  assert.equal(r.status, 409);
  assert.match(r.data.error, /an der Theke bezahlen/);
});
