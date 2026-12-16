'use strict';
// Mehrere Artikel pro Bestellung (Warenkorb): Höchstmengen für Artikel und Drinks.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const aufraeumen = require('./aufraeumen');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, data: await res.json() };
  };
}

test('Warenkorb: Artikel insgesamt und davon Drinks begrenzt', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-s-'));
  const config = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const org = ev.organizations[0];
  ev.drinks.push({ ...D.emptyDrink(), id: 'snk', name: 'Brezel', kind: 'snack', status: 'published', categoryId: ev.categories[0].id, shortDescription: 'Laugenbrezel', ingredients: ['Mehl'], sponsorOrgIds: [org.id] });
  ev.sponsorRule = { ...ev.sponsorRule };
  ev.settings.maxItemsPerOrder = 3;
  ev.settings.maxDrinksPerOrder = 1;
  ev.status = 'open';
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  t.after(() => { app.closeStreams(); app.server.close(); aufraeumen(dir); });
  const guest = client(`http://127.0.0.1:${app.server.address().port}`);
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.equal(pub.maxItemsPerOrder, 3);
  assert.equal(pub.maxDrinksPerOrder, 1);
  const drink = ev.drinks.find((d) => d.kind !== 'snack' && d.status === 'published');
  // Ein Drink und zwei Brezeln: ok
  let r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [drink.id, 'snk', 'snk'], idempotencyKey: 'k1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.lines.length, 3);
  // Zwei Drinks: zu viele Drinks
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [drink.id, drink.id], idempotencyKey: 'k2', channel: 'kiosk' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'too_many');
  assert.match(r.data.error || r.data.message, /einen Drink/);
  // Vier Artikel: zu viele
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: ['snk', 'snk', 'snk', 'snk'], idempotencyKey: 'k3', channel: 'kiosk' });
  assert.equal(r.status, 409);
  // Prüfung: davon Drinks 0 ist ungültig
  ev.settings.maxDrinksPerOrder = 0;
  assert.ok(!D.validateEvent(ev).some((i) => i.path === 'settings.maxDrinksPerOrder'), '0 gilt als Standard 1');
  ev.settings.maxDrinksPerOrder = 11;
  assert.ok(D.validateEvent(ev).some((i) => i.path === 'settings.maxDrinksPerOrder'));
});
