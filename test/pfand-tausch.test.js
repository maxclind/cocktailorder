'use strict';
// Becher-Tausch, Pfand-QR am Handy, Liste „offenes Pfand“ und Teilrückgaben (1.17.0)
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
    try { data = JSON.parse(text); } catch { /* kein JSON */ }
    return { status: res.status, data };
  };
}
const until = async (fn, ms = 8000) => {
  const end = Date.now() + ms;
  for (;;) { const v = await fn(); if (v) return v; if (Date.now() > end) throw new Error('Zeitüberschreitung'); await new Promise((r) => setTimeout(r, 50)); }
};

test('Becher-Tausch rechnet das Pfand heraus und lässt sich zurücknehmen', () => {
  const order = {
    lines: [
      { lineId: 'a', name: 'Mule', quantity: 1, unitPriceCents: 0, depositCents: 200 },
      { lineId: 'b', name: 'Spritz', quantity: 1, unitPriceCents: 450, depositCents: 200 },
      { lineId: 'c', name: 'Brezel', quantity: 1, unitPriceCents: 250, depositCents: 0 },
    ],
    payment: { status: 'open', amountCents: 1100 },
  };
  assert.deepEqual(D.applyDepositSwap(order, 1), { units: 1, cents: 200 });
  assert.equal(order.payment.amountCents, 900);
  assert.equal(order.lines[0].depositCents, 0);
  assert.equal(D.depositSwapUnits(order), 1);
  assert.equal(D.depositSummary(order).units, 1); // nur noch ein Becher mit Pfand
  assert.equal(D.applyDepositSwap(order, 3), null); // nur zwei Becher
  assert.equal(order.payment.amountCents, 900); // unverändert nach Ablehnung
  assert.equal(D.depositSwapUnits(order), 1);
  D.applyDepositSwap(order, 2);
  assert.equal(order.payment.amountCents, 700);
  D.applyDepositSwap(order, 0);
  assert.equal(order.payment.amountCents, 1100);
  assert.equal(D.depositSwapUnits(order), 0);
  // Nur Pfand zu zahlen: mit Tausch wird die Bestellung kostenlos, ohne wieder offen
  const free = { lines: [{ lineId: 'a', quantity: 1, unitPriceCents: 0, depositCents: 200 }], payment: { status: 'open', amountCents: 200 } };
  D.applyDepositSwap(free, 1);
  assert.deepEqual([free.payment.status, free.payment.amountCents], ['free', 0]);
  D.applyDepositSwap(free, 0);
  assert.deepEqual([free.payment.status, free.payment.amountCents], ['open', 200]);
});

test('Tausch, Teilrückgaben, offenes Pfand und Bestätigung für den Gast über die Schnittstelle', async (t) => {
  const fake = fakeSumUp();
  await new Promise((r) => fake.server.listen(0, '127.0.0.1', r));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-pt-'));
  const config = loadConfig({ argv: [], env: { SUMUP_API_URL: `http://127.0.0.1:${fake.server.address().port}`, SUMUP_API_KEY: 'sup_sk_test', SUMUP_MERCHANT_CODE: 'MTEST1' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.settings.features.paid = true;
  ev.settings.payment = { mode: 'sumup_cloud', timing: 'at_pickup', readers: [{ id: 'rdr_1', name: 'Solo', stationId: null, sellerOrgId: org.id }] };
  ev.settings.maxItemsPerOrder = 4;
  ev.settings.maxDrinksPerOrder = 4;
  const cup = ev.drinks.find((d) => d.status === 'published');
  Object.assign(cup, { depositCents: 200, sellerOrgId: org.id });
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); fake.server.close(); aufraeumen(dir); });
  const base = `http://127.0.0.1:${app.server.address().port}`;
  const staff = client(base);
  const guest = client(base);
  assert.equal((await staff('POST', '/api/login', { password: 'admin-geheim-1' })).status, 200);
  const pay = async (o, n) => {
    const r = await staff('POST', `/api/bar/orders/${o.id}/terminal`, { station: 'Theke' });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    const co = fake.st.checkouts[fake.st.checkouts.length - 1];
    fake.st.tx.set(co.id, { status: 'SUCCESSFUL', transaction_code: `TX${n}`, id: `tid-${n}` });
    await until(async () => (await staff('GET', '/api/bar/state')).data.orders.find((x) => x.id === o.id).payment.status === 'paid');
    return co;
  };

  // Drei Becher in einer Thekenbestellung, bezahlt: 6 € Pfand
  let r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id, cup.id, cup.id], callName: 'Mara', idempotencyKey: 'k3' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const three = r.data.order;
  assert.equal(three.payment.amountCents, 600);
  // Tausch geht nur vor dem Bezahlen
  await pay(three, 1);
  assert.equal((await staff('POST', `/api/bar/orders/${three.id}/deposit-swap`, { units: 1 })).data.code, 'settled');

  // Gast sieht offenes Pfand und die Adresse für den Pfand-QR
  let mine = (await guest('GET', `/api/guest/orders/by-key/k3?eventId=${ev.id}`)).data.order;
  assert.equal(mine.depositOpenUnits, 3);
  assert.match(mine.receiptUrl, /^\/beleg\//);
  assert.deepEqual(mine.depositReturns, []);

  // Liste „offenes Pfand“: Suche nach Rufname und Nummer
  r = await staff('GET', '/api/bar/deposits');
  assert.deepEqual([r.data.total, r.data.openUnits, r.data.orders[0].id], [1, 3, three.id]);
  assert.equal((await staff('GET', '/api/bar/deposits?q=mar')).data.orders.length, 1);
  assert.equal((await staff('GET', `/api/bar/deposits?q=${encodeURIComponent(three.number.toLowerCase())}`)).data.orders.length, 1);
  assert.equal((await staff('GET', '/api/bar/deposits?q=niemand')).data.orders.length, 0);
  assert.equal((await guest('GET', '/api/bar/deposits')).status, 401);

  // Zwei von drei Bechern zurück, später der dritte: zwei Teil-Erstattungen auf dieselbe Zahlung
  r = await staff('POST', `/api/bar/orders/${three.id}/deposit-return`, { units: 2, station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.returnedCents, 400);
  mine = (await guest('GET', `/api/guest/orders/by-key/k3?eventId=${ev.id}`)).data.order;
  assert.equal(mine.depositOpenUnits, 1);
  assert.deepEqual(mine.depositReturns.map((x) => [x.units, x.cents, x.external]), [[2, 400, false]]);
  r = await staff('POST', `/api/bar/orders/${three.id}/deposit-return`, { units: 1 });
  assert.equal(r.status, 200);
  assert.deepEqual(fake.st.refunds, [{ transactionId: 'tid-1', amount: 4 }, { transactionId: 'tid-1', amount: 2 }]);
  assert.equal((await staff('GET', '/api/bar/deposits')).data.total, 0);
  mine = (await guest('GET', `/api/guest/orders/by-key/k3?eventId=${ev.id}`)).data.order;
  assert.equal(mine.depositOpenUnits, 0);
  assert.equal(mine.depositReturns.length, 2);

  // Selbstbedienung: Gast meldet die Rückgabe an, Bar sieht sie zuerst, Erstattung erledigt die Anmeldung
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id, cup.id], callName: 'Jo', idempotencyKey: 'ks' });
  const self = r.data.order;
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 1 })).data.code, 'not_paid');
  await pay(self, 9);
  // Anmelden geht erst nach der Ausgabe: vorher hat der Gast den Becher noch gar nicht
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 1 })).data.code, 'not_picked_up');
  assert.equal((await staff('POST', `/api/bar/orders/${self.id}/status`, { status: 'picked_up' })).status, 200);
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 3 })).data.code, 'too_many');
  r = await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 2 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.depositRequestUnits, 2);
  r = await staff('GET', '/api/bar/state');
  assert.equal(r.data.depositRequests, 1);
  assert.deepEqual(r.data.depositQueue.map((x) => [x.id, x.number, x.callName, x.units, x.sumup, x.unitCents]), [[self.id, self.number, 'Jo', 2, true, 200]]);
  // Bar findet keine Becher an der Rückgabe: Anmeldung verwerfen, Pfand bleibt offen
  assert.equal((await staff('POST', `/api/bar/orders/${self.id}/deposit-request-dismiss`, {})).status, 200);
  r = await staff('GET', '/api/bar/state');
  assert.deepEqual([r.data.depositQueue.length, D.depositSummary(await app.repo.getOrder(self.id)).openUnits], [0, 2]);
  await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 2 });
  // Neueste Anmeldung oben; nach 15 Minuten läuft eine Anmeldung ab (falsch getippte stehen nicht im Weg), das Pfand bleibt offen
  const older = (await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], callName: 'Alt', idempotencyKey: 'kalt' })).data.order;
  await pay(older, 20);
  await staff('POST', `/api/bar/orders/${older.id}/status`, { status: 'picked_up' });
  await guest('POST', '/api/guest/orders/by-key/kalt/deposit-request', { eventId: ev.id, units: 1 });
  const setAge = async (min) => { const o = await app.repo.getOrder(older.id); o.payment.depositRequest.at = new Date(Date.now() - min * 60000).toISOString(); await app.repo.updateOrder(o); };
  await setAge(5);
  assert.deepEqual((await staff('GET', '/api/bar/state')).data.depositQueue.map((x) => x.number), [self.number, older.number]);
  await setAge(16);
  r = await staff('GET', '/api/bar/state');
  assert.deepEqual([r.data.depositQueue.map((x) => x.number), r.data.depositRequests], [[self.number], 1]);
  mine = (await guest('GET', `/api/guest/orders/by-key/kalt?eventId=${ev.id}`)).data.order;
  assert.deepEqual([mine.depositRequestUnits, mine.depositOpenUnits], [0, 1]);
  assert.equal((await staff('POST', `/api/bar/orders/${older.id}/deposit-return`, { units: 1 })).status, 200);
  r = await staff('GET', '/api/bar/deposits');
  assert.deepEqual([r.data.requests, r.data.orders[0].id, r.data.orders[0].payment.depositRequest.units], [1, self.id, 2]);
  r = await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 0 });
  assert.equal(r.data.order.depositRequestUnits, 0);
  await guest('POST', '/api/guest/orders/by-key/ks/deposit-request', { eventId: ev.id, units: 2 });
  r = await staff('POST', `/api/bar/orders/${self.id}/deposit-return`, { units: 1 });
  assert.equal(r.status, 200);
  // Teilrückgabe kürzt die Anmeldung nur um die zurückgegebenen Becher
  assert.equal(r.data.order.payment.depositRequest.units, 1);
  assert.equal((await staff('GET', '/api/bar/state')).data.depositRequests, 1);

  // Pfand spenden: nur mit Schalter, Gast erst nach der Ausgabe, nichts wird erstattet
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ks/deposit-donate', { eventId: ev.id })).data.code, 'donation_off');
  const evd = await app.repo.getEvent(ev.id);
  evd.settings.payment.depositDonation = true;
  await app.repo.saveEvent(evd);
  assert.equal((await guest('GET', '/api/guest/event')).data.event.depositDonation, true);
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kn' });
  await pay(r.data.order, 11);
  assert.equal((await guest('POST', '/api/guest/orders/by-key/kn/deposit-donate', { eventId: ev.id })).data.code, 'not_picked_up');
  assert.equal((await staff('POST', `/api/bar/orders/${r.data.order.id}/deposit-return`, { units: 1 })).status, 200);
  const refundsBefore = fake.st.refunds.length;
  r = await guest('POST', '/api/guest/orders/by-key/ks/deposit-donate', { eventId: ev.id });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.order.depositOpenUnits, r.data.order.depositDonations[0].units, r.data.order.depositDonations[0].cents], [0, 1, 200]);
  assert.equal(fake.st.refunds.length, refundsBefore);
  assert.equal((await staff('GET', '/api/bar/state')).data.depositRequests, 0); // Spende erledigt die Anmeldung
  assert.equal((await staff('POST', `/api/bar/orders/${self.id}/deposit-return`, { units: 1 })).data.code, 'no_deposit');
  // Umsatz: 2 Becher Pfand, einer erstattet, der gespendete bleibt Umsatz
  const selfRows = D.salesRows(await app.repo.getEvent(ev.id), [await app.repo.getOrder(self.id)]);
  assert.equal(selfRows.reduce((n, x) => n + x.grossCents, 0), 200);
  const rc = await guest('GET', `/api/receipt/${(await app.repo.getOrder(self.id)).receiptToken}`);
  assert.equal(rc.status, 200);
  assert.equal(rc.data.receipt.depositDonations.length, 1);
  // Bar: Gast spendet an der Theke
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kd' });
  await pay(r.data.order, 10);
  r = await staff('POST', `/api/bar/orders/${r.data.order.id}/deposit-return`, { units: 1, donate: true, station: 'Theke' });
  assert.deepEqual([r.status, r.data.returnedCents, r.data.order.payment.depositDonations[0].by], [200, 0, 'Theke']);
  evd.settings.payment.depositDonation = false;
  await app.repo.saveEvent(await app.repo.getEvent(ev.id).then((e) => { e.settings.payment.depositDonation = false; return e; }));

  // Zwei Geräte gleichzeitig: nur eine Erstattung geht an SumUp
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'k1' });
  const one = r.data.order;
  await pay(one, 2);
  const before = fake.st.refunds.length;
  const both = await Promise.all([staff('POST', `/api/bar/orders/${one.id}/deposit-return`, { units: 1 }), staff('POST', `/api/bar/orders/${one.id}/deposit-return`, { units: 1 })]);
  assert.deepEqual(both.map((x) => x.status).sort(), [200, 409]);
  assert.equal(fake.st.refunds.length, before + 1);
  assert.equal(both.find((x) => x.status === 409).data.code, 'busy');

  // SumUp antwortet nicht: Ausgang unklar. Der Betrieb läuft weiter: Rückgabe vermerkt, Erstattung später prüfen.
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id, cup.id, cup.id], idempotencyKey: 'ku' });
  const unc = r.data.order;
  await pay(unc, 12);
  assert.equal((await staff('POST', `/api/bar/orders/${unc.id}/status`, { status: 'picked_up' })).status, 200);
  fake.st.refundDrop = true;
  const sent = fake.st.refunds.length;
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { units: 1, station: 'Theke' });
  fake.st.refundDrop = false;
  assert.deepEqual([r.status, r.data.noted, r.data.notedUnits, r.data.returnedCents], [200, 'unclear', 1, 0], JSON.stringify(r.data));
  assert.equal(fake.st.refunds.length, sent + 1); // bei SumUp angekommen, Antwort verloren
  let stored = await app.repo.getOrder(unc.id);
  assert.deepEqual([stored.payment.depositRefundPending.unclear, stored.payment.depositRefundPending.units, stored.payment.depositRefundPending.cents], [true, 1, 200]);
  assert.equal((stored.payment.depositReturns || []).length, 0); // noch nichts als erstattet gebucht
  assert.equal((await staff('GET', '/api/bar/state')).data.depositChecks, 1);
  r = await staff('GET', '/api/bar/deposits');
  assert.deepEqual([r.data.checks, r.data.orders[0].id], [1, unc.id]); // steht oben in der Liste
  mine = (await guest('GET', `/api/guest/orders/by-key/ku?eventId=${ev.id}`)).data.order;
  assert.deepEqual([mine.depositChecking, mine.depositHeldUnits, mine.depositOpenUnits], [true, 1, 2]);
  // Der nächste Becher derselben Bestellung: kein neuer SumUp-Aufruf, nur vermerkt
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { units: 1 });
  assert.deepEqual([r.status, r.data.noted], [200, 'pending'], JSON.stringify(r.data));
  assert.equal(fake.st.refunds.length, sent + 1);
  assert.equal((await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { units: 2 })).data.code, 'too_many'); // nur noch einer draußen
  assert.equal((await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { settle: true, units: 1 })).data.code, 'refund_unclear'); // erst klären
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ku/deposit-request', { eventId: ev.id, units: 2 })).data.code, 'too_many');
  assert.equal((await guest('POST', '/api/guest/orders/by-key/ku/deposit-request', { eventId: ev.id, units: 1 })).status, 200);
  // Später: „Steht nicht dort“ → der Becher bleibt vermerkt (2 vermerkt), dann in einem Rutsch erstatten
  fake.st.refunds[sent].lost = true; // SumUp hat die Erstattung doch nicht ausgeführt
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { resolve: 'not_refunded' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.deepEqual([r.data.order.payment.depositRefundPending, r.data.order.payment.depositNoted.units], [undefined, 2]);
  assert.equal((await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { resolve: 'refunded' })).data.code, 'nothing_pending');
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { settle: true, units: 2, station: 'Theke' });
  assert.deepEqual([r.status, r.data.returnedCents, r.data.order.payment.depositNoted], [200, 400, undefined], JSON.stringify(r.data));
  assert.deepEqual(fake.st.refunds.at(-1), { transactionId: 'tid-12', amount: 4 });
  // Dritter Becher: wieder unklar, diesmal „Steht bei SumUp“: gebucht, ohne zweiten Aufruf
  fake.st.refundDrop = true;
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { units: 1 });
  fake.st.refundDrop = false;
  assert.equal(r.data.noted, 'unclear');
  const sent2 = fake.st.refunds.length;
  r = await staff('POST', `/api/bar/orders/${unc.id}/deposit-return`, { resolve: 'refunded', station: 'Theke' });
  assert.deepEqual([r.status, r.data.returnedCents], [200, 200], JSON.stringify(r.data));
  assert.equal(fake.st.refunds.length, sent2);
  stored = await app.repo.getOrder(unc.id);
  assert.deepEqual([D.depositSummary(stored).openUnits, stored.payment.depositReturns.length, stored.payment.depositRefundPending, stored.payment.depositNoted, stored.payment.depositRequest], [0, 2, undefined, undefined, undefined]);
  assert.equal((await staff('GET', '/api/bar/state')).data.depositChecks, 0);
  // Klare Ablehnung von SumUp: nichts erstattet, Rückgabe trotzdem vermerkt; später am Kartengerät erstattet
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kf' });
  const kf = r.data.order;
  await pay(kf, 13);
  fake.st.refundFail = true;
  const rej = await staff('POST', `/api/bar/orders/${kf.id}/deposit-return`, { units: 1 });
  fake.st.refundFail = false;
  assert.deepEqual([rej.status, rej.data.noted, rej.data.order.payment.depositNoted.units, rej.data.order.payment.depositRefundPending], [200, 'failed', 1, undefined], JSON.stringify(rej.data));
  assert.equal((await staff('POST', `/api/bar/orders/${kf.id}/deposit-return`, { units: 1 })).data.code, 'no_deposit'); // Becher ist schon zurück
  assert.equal((await guest('POST', '/api/guest/orders/by-key/kf/deposit-donate', { eventId: ev.id })).status, 409);
  r = await staff('POST', `/api/bar/orders/${kf.id}/deposit-return`, { settle: true, units: 1, external: true });
  assert.deepEqual([r.status, r.data.returnedCents, r.data.order.payment.depositNoted], [200, 200, undefined]);
  // „Nur vermerken“ auf Wunsch der Bar (z. B. Andrang): kein SumUp-Aufruf, später erstatten
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kv' });
  await pay(r.data.order, 14);
  const n0 = fake.st.refunds.length;
  r = await staff('POST', `/api/bar/orders/${r.data.order.id}/deposit-return`, { units: 1, note: true });
  assert.deepEqual([r.status, r.data.noted, fake.st.refunds.length], [200, 'asked', n0]);
  // Abschluss: Übersicht in der Administration, Beenden warnt bei offenen Erstattungen
  let view = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event.depositOverview;
  assert.deepEqual([view.pendingOrders, view.pendingUnits, view.pendingCents, view.pending[0].number], [1, 1, 200, r.data.order.number]);
  assert.equal(view.soldUnits, view.returnedUnits + view.donatedUnits + view.outUnits + view.pendingUnits);
  const blocked = await staff('POST', `/api/admin/events/${ev.id}/close`, {});
  assert.deepEqual([blocked.status, blocked.data.code, blocked.data.depositOverview.pendingOrders], [409, 'deposit_pending', 1]);
  assert.equal((await app.repo.getEvent(ev.id)).status, 'open');
  r = await staff('POST', `/api/bar/orders/${r.data.order.id}/deposit-return`, { settle: true, units: 1 });
  assert.deepEqual([r.status, r.data.returnedCents, fake.st.refunds.length], [200, 200, n0 + 1]);
  view = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event.depositOverview;
  assert.deepEqual([view.pendingOrders, view.pending.length], [0, 0]);

  // Prüfung vor der Erstattung (Ausfallsicherung): SumUp führt schon eine Erstattung, die hier fehlt
  // (z. B. Ersatzserver mit einem Stand von kurz vor dem Ausfall) → nichts erneut erstatten, nur vermerken
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id, cup.id], idempotencyKey: 'kp' });
  const pre = r.data.order;
  await pay(pre, 31);
  assert.equal((await staff('POST', `/api/bar/orders/${pre.id}/status`, { status: 'picked_up' })).status, 200);
  fake.st.extraRefunds = [{ transactionId: 'tid-31', amount: 2 }];
  let n1 = fake.st.refunds.length;
  r = await staff('POST', `/api/bar/orders/${pre.id}/deposit-return`, { units: 1 });
  assert.deepEqual([r.status, r.data.noted, r.data.returnedCents], [200, 'failed', 0], JSON.stringify(r.data));
  assert.match(r.data.reason, /schon 2,00 € als erstattet/);
  assert.equal(fake.st.refunds.length, n1, 'kein zweiter Erstattungsaufruf');
  assert.equal((await app.repo.getOrder(pre.id)).payment.depositNoted.units, 1);
  // Team hält fest: am Kartengerät erstattet → danach stimmt die Rechnung, der zweite Becher geht normal
  r = await staff('POST', `/api/bar/orders/${pre.id}/deposit-return`, { settle: true, external: true, units: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await staff('POST', `/api/bar/orders/${pre.id}/deposit-return`, { units: 1 });
  assert.deepEqual([r.status, r.data.returnedCents, fake.st.refunds.length], [200, 200, n1 + 1], JSON.stringify(r.data));
  fake.st.extraRefunds = [];
  // SumUp für die Prüfung nicht erreichbar → nicht erstatten (kein Blindflug), nur vermerken
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kq' });
  const pre2 = r.data.order;
  await pay(pre2, 32);
  assert.equal((await staff('POST', `/api/bar/orders/${pre2.id}/status`, { status: 'picked_up' })).status, 200);
  fake.st.txLookupFail = true;
  n1 = fake.st.refunds.length;
  r = await staff('POST', `/api/bar/orders/${pre2.id}/deposit-return`, { units: 1 });
  fake.st.txLookupFail = false;
  assert.deepEqual([r.status, r.data.noted, fake.st.refunds.length], [200, 'failed', n1], JSON.stringify(r.data));
  assert.equal((await app.repo.getOrder(pre2.id)).payment.depositRefundPending, undefined, 'nicht unklar: es ging nichts an SumUp');
  // SumUp liefert keine Ereignisse → wie bisher erstatten
  fake.st.txNoEvents = true;
  r = await staff('POST', `/api/bar/orders/${pre2.id}/deposit-return`, { settle: true, units: 1 });
  fake.st.txNoEvents = false;
  assert.deepEqual([r.status, r.data.returnedCents, fake.st.refunds.length], [200, 200, n1 + 1], JSON.stringify(r.data));

  // Becher-Tausch: zwei neue Drinks, ein Becher kommt zurück → nur 2 € Pfand
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id, cup.id], idempotencyKey: 'k2' });
  const two = r.data.order;
  assert.equal((await staff('POST', `/api/bar/orders/${two.id}/deposit-swap`, { units: 3 })).data.code, 'too_many');
  r = await staff('POST', `/api/bar/orders/${two.id}/deposit-swap`, { units: 1, station: 'Theke' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.amountCents, 200);
  assert.equal(r.data.order.payment.attempts.at(-1).status, 'deposit_swapped');
  const co = await pay(two, 3);
  assert.equal(co.body.total_amount.value, 200);
  assert.equal((await staff('GET', '/api/bar/deposits')).data.openUnits, 1); // nur der neue, bezahlte Becher
  const rows = D.salesRows(await app.repo.getEvent(ev.id), [await app.repo.getOrder(two.id)]);
  assert.deepEqual(rows.map((x) => [x.item, x.grossCents]), [[`Pfand ${cup.name}`, 200]]);

  // Alle Becher getauscht: nichts zu zahlen, die Bestellung ist kostenlos; Tausch zurücknehmen geht
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'k0' });
  const zero = r.data.order;
  r = await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 1 });
  assert.deepEqual([r.data.order.payment.status, r.data.order.payment.amountCents], ['free', 0]);
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/terminal`, {})).data.code, 'free');
  r = await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 0 });
  assert.deepEqual([r.data.order.payment.status, r.data.order.payment.amountCents], ['open', 200]);

  // Zahlung am Terminal läuft oder wurde eben abgebrochen: Betrag bleibt, bis SumUp den Abbruch meldet
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/terminal`, { station: 'Theke' })).status, 200);
  const zco = fake.st.checkouts.at(-1);
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 1 })).data.code, 'pending');
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/terminal/cancel`, {})).status, 200);
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 1 })).data.code, 'payment_unclear');
  assert.equal((await app.repo.getOrder(zero.id)).payment.amountCents, 200);
  fake.st.tx.set(zco.id, { status: 'CANCELLED' });
  r = await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 1 });
  assert.deepEqual([r.status, r.data.order.payment.status, r.data.order.payment.amountCents], [200, 'free', 0], JSON.stringify(r.data));
  // Nach der Ausgabe lässt sich der Tausch nicht mehr ändern
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/status`, { status: 'picked_up' })).status, 200);
  assert.equal((await staff('POST', `/api/bar/orders/${zero.id}/deposit-swap`, { units: 0 })).data.code, 'closed');
  assert.equal((await app.repo.getOrder(zero.id)).payment.status, 'free');

  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], callName: 'Spaeti', idempotencyKey: 'kspaet' });
  const lateId = r.data.order.id;
  await pay(r.data.order, 41); // eigene Transaktion: tid-31 ist oben schon erstattet (Vorabprüfung bei SumUp)
  // Ohne offene Erstattung lässt sich die Veranstaltung beenden; mit offener nur ausdrücklich
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemIds: [cup.id], idempotencyKey: 'kende' });
  await pay(r.data.order, 30);
  await staff('POST', `/api/bar/orders/${r.data.order.id}/deposit-return`, { units: 1, note: true });
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/close`, {})).status, 409);
  r = await staff('POST', `/api/admin/events/${ev.id}/close`, { force: true });
  assert.deepEqual([r.status, r.data.event.status, r.data.event.depositOverview.pendingOrders], [200, 'closed', 1]);

  // Späte Rückgabe: Nach dem Beenden läuft eine andere Veranstaltung. Suche und Beleg-Scan finden die alte Bestellung.
  const lateOpen = await app.repo.getOrder(lateId);
  const ev2 = await require('../server/seed').seedDemoEvent(app.repo);
  ev2.name = 'Folgeveranstaltung';
  ev2.status = 'open';
  await app.repo.saveEvent(ev2);
  await app.repo.setActiveEventId(ev2.id);
  r = await staff('GET', '/api/bar/deposits');
  assert.deepEqual([r.data.total, r.data.late], [0, 0]); // ohne Suchbegriff nur die laufende Veranstaltung
  r = await staff('GET', `/api/bar/deposits?q=${encodeURIComponent(lateOpen.callName)}`);
  const found = r.data.orders.find((o) => o.id === lateOpen.id);
  assert.deepEqual([r.data.late >= 1, found.otherEvent.id], [true, ev.id]);
  r = await staff('GET', `/api/bar/lookup?q=${encodeURIComponent(`https://stand.example/beleg/${lateOpen.receiptToken}`)}`);
  assert.deepEqual([r.status, r.data.order.id, r.data.order.otherEvent.id], [200, lateOpen.id, ev.id]);
  const openBefore = D.depositSummary(lateOpen).openUnits;
  r = await staff('POST', `/api/bar/orders/${lateOpen.id}/deposit-return`, { units: 1 });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(D.depositSummary(await app.repo.getOrder(lateOpen.id)).openUnits, openBefore - 1);
  assert.deepEqual(fake.st.refunds.at(-1), { transactionId: 'tid-41', amount: 2 });
});
