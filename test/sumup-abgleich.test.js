'use strict';
// Abgleich mit SumUp nach einem Ausfall mitten im Aufruf (Ausfallsicherung, 1.19.0):
// Terminal-Zahlung und Pfanderstattung werden bei SumUp nachgesehen statt wiederholt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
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
    try { data = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: res.status, data };
  };
}
const vor = (ms) => new Date(Date.now() - ms).toISOString();

test('unklarer Terminal-Start und unklare Erstattung werden bei SumUp geklärt', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-abgl-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_1', name: 'Solo', stationId: null, sellerOrgId: org.id }] };
  const cup = ev.drinks.find((d) => d.status === 'published');
  Object.assign(cup, { priceCents: 300, depositCents: 200, sellerOrgId: org.id });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const staff = client(`http://127.0.0.1:${app.server.address().port}`);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  const neu = async (key) => (await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: key })).data.order;
  const aendern = async (id, fn) => { const o = await app.repo.getOrder(id); fn(o.payment); await app.repo.updateOrder(o); };

  // 1) Antwort auf den Terminal-Start geht verloren, der Gast zahlt trotzdem am Terminal
  let o = await neu('t1');
  assert.equal(o.payment.amountCents, 500);
  fake.st.checkoutDrop = true;
  let r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, { station: 'Theke' });
  fake.st.checkoutDrop = false;
  assert.equal(r.status, 409);
  let stored = await app.repo.getOrder(o.id);
  assert.equal(stored.payment.terminalStart.unclear, true);
  fake.st.history.push({ id: 'tid-t1', transaction_code: 'TXT1', amount: 5, status: 'SUCCESSFUL', type: 'PAYMENT', timestamp: new Date().toISOString() });
  // Eine Onlinezahlung (Bezahlen am Handy) über denselben Betrag zählt nie als Terminal-Zahlung
  fake.st.history.push({ id: 'tid-web', transaction_code: 'TXWEB', amount: 5, status: 'SUCCESSFUL', type: 'PAYMENT', payment_type: 'ECOM', timestamp: new Date().toISOString() });
  const vorher = fake.st.checkouts.length;
  // Das Team tippt erneut aufs Terminal: erst nachsehen, die Zahlung ist schon da → kein zweiter Start
  r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, { station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.abgeglichen, true);
  assert.deepEqual([r.data.order.payment.status, r.data.order.payment.transactionId, r.data.order.payment.terminalStart], ['paid', 'tid-t1', undefined]);
  assert.equal(fake.st.checkouts.length, vorher);

  // 2) Unklarer Start, aber keine Zahlung bei SumUp: nach der Wartezeit wird der Vermerk aufgelöst
  o = await neu('t2');
  fake.st.checkoutDrop = true;
  await staff('POST', `/api/bar/orders/${o.id}/terminal`, {});
  fake.st.checkoutDrop = false;
  await aendern(o.id, (pp) => { pp.terminalStart.at = vor(4 * 60 * 1000); });
  await app.sumupAbgleich();
  stored = await app.repo.getOrder(o.id);
  assert.deepEqual([stored.payment.status, stored.payment.terminalStart], ['open', undefined]);
  assert.equal(stored.payment.attempts.at(-1).status, 'terminal_no_payment');
  // Die schon zugeordnete Zahlung aus 1) wird nicht ein zweites Mal vergeben
  o = await neu('t3');
  await aendern(o.id, (pp) => { pp.terminalStart = { at: vor(4 * 60 * 1000), readerId: 'rdr_1', amountCents: 500, unclear: true }; });
  fake.st.history[0].timestamp = vor(4 * 60 * 1000 - 1000);
  await app.sumupAbgleich();
  assert.equal((await app.repo.getOrder(o.id)).payment.status, 'open');
  // Erstattungen in der Liste (type REFUND) und Zahlungen, deren client_transaction_id zu einer anderen Bestellung gehört, zählen nicht
  const fremd = await neu('t4');
  await aendern(fremd.id, (pp) => { pp.clientTransactionId = 'ctx-fremd'; pp.attempts = [...(pp.attempts || []), { at: vor(60000), status: 'pending', method: 'sumup_cloud', clientTransactionId: 'ctx-fremd' }]; });
  fake.st.history.push({ id: 'tid-f', transaction_code: 'TXF', client_transaction_id: 'ctx-fremd', amount: 5, status: 'SUCCESSFUL', type: 'PAYMENT', timestamp: vor(4 * 60 * 1000 - 1000) });
  fake.st.history.push({ id: '12007333526', transaction_id: 'tid-x', transaction_code: 'TXR', amount: 5, status: 'REFUNDED', type: 'REFUND', timestamp: vor(4 * 60 * 1000 - 1000) });
  await aendern(o.id, (pp) => { pp.terminalStart = { at: vor(4 * 60 * 1000), readerId: 'rdr_1', amountCents: 500, unclear: true }; });
  await app.sumupAbgleich();
  stored = await app.repo.getOrder(o.id);
  assert.deepEqual([stored.payment.status, stored.payment.attempts.at(-1).status], ['open', 'terminal_no_payment']);

  // 3) Pfanderstattung: Antwort verloren, SumUp hat erstattet → nach dem Abgleich gebucht
  const paid = await neu('p1');
  await aendern(paid.id, (pp) => Object.assign(pp, { status: 'paid', method: 'sumup_cloud', transactionId: 'tid-p1', transactionCode: 'TXP1', paidAt: vor(60000) }));
  assert.equal((await staff('POST', `/api/bar/orders/${paid.id}/status`, { status: 'picked_up' })).status, 200);
  fake.st.refundDrop = true;
  r = await staff('POST', `/api/bar/orders/${paid.id}/deposit-return`, { units: 1 });
  fake.st.refundDrop = false;
  assert.equal(r.data.noted, 'unclear');
  await app.sumupAbgleich();
  assert.ok((await app.repo.getOrder(paid.id)).payment.depositRefundPending, 'erst nach einer Minute klären');
  await aendern(paid.id, (pp) => { pp.depositRefundPending.at = vor(2 * 60 * 1000); });
  await app.sumupAbgleich();
  stored = await app.repo.getOrder(paid.id);
  assert.equal(stored.payment.depositRefundPending, undefined);
  assert.deepEqual(stored.payment.depositReturns.map((x) => [x.method, x.cents, x.by]), [['sumup_refund', 200, 'SumUp-Abgleich']]);

  // 4) Erstattung nicht bei SumUp angekommen → Becher bleibt vermerkt, später erstatten
  const p2 = await neu('p2');
  await aendern(p2.id, (pp) => Object.assign(pp, { status: 'paid', method: 'sumup_cloud', transactionId: 'tid-p2', transactionCode: 'TXP2', paidAt: vor(60000) }));
  await staff('POST', `/api/bar/orders/${p2.id}/status`, { status: 'picked_up' });
  fake.st.refundDrop = true;
  await staff('POST', `/api/bar/orders/${p2.id}/deposit-return`, { units: 1 });
  fake.st.refundDrop = false;
  fake.st.refunds.at(-1).lost = true;
  await aendern(p2.id, (pp) => { pp.depositRefundPending.at = vor(2 * 60 * 1000); });
  await app.sumupAbgleich();
  stored = await app.repo.getOrder(p2.id);
  assert.deepEqual([stored.payment.depositRefundPending, stored.payment.depositNoted.units, (stored.payment.depositReturns || []).length], [undefined, 1, 0]);
});
