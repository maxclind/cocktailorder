'use strict';
// Cocktailmaschine (vorbereitet ohne echte Maschine): Bestand pro Zutat, Wahl am Gast-Gerät,
// Warteschlange mit nachgebauter Maschine, Addon-Schnittstelle, Webhook, Rangliste.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const M = require('../server/machine');
const D = require('../server/domain');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const aufraeumen = require('./aufraeumen');

const GIN = [{ name: 'Gin', amountMl: 40, alcohol: 40, hand: false }, { name: 'Tonic', amountMl: 160, alcohol: 0, hand: false }, { name: 'Gurke', amountMl: 0, alcohol: 0, hand: true }];

function machineEvent() {
  const ev = D.emptyEvent('Messe');
  ev.settings.features.machine = true;
  ev.drinks = [{ ...D.emptyDrink(), id: 'gt', name: 'Gin Tonic', status: 'published', recipe: { items: GIN } }];
  ev.ingredientStock = M.normalizeStock([
    { name: 'Gin', bottleMl: 700, fullBottles: 1, openMl: 0, inMachine: true, machineMl: 100 },
    { name: 'Tonic', bottleMl: 1000, fullBottles: 2, openMl: 500 },
    { name: 'Gurke', unit: 'portion', fullBottles: 0, openMl: 20 },
  ]);
  return ev;
}

test('Bestand pro Zutat: Verfügbarkeit am Gesamtbestand, Wechsel-Hinweis an der Maschinenflasche', () => {
  const ev = machineEvent();
  const dr = ev.drinks[0];
  assert.equal(M.drinksLeft(ev, dr), 15, 'Tonic (2500 ml / 160) begrenzt, Gin und Gurke reichen für 20');
  // Größe, Stärke, ohne Alkohol
  ev.settings.machine.sizes = [{ id: 'normal', label: 'Normal', volumeMl: 0 }, { id: 'gross', label: 'Groß', volumeMl: 400 }];
  ev.settings.machine.strengths = [{ id: 'normal', label: 'Normal', factor: 1 }, { id: 'stark', label: 'Stark', factor: 1.5 }];
  const big = M.resolveChoice(ev, dr, { sizeId: 'gross', strengthId: 'stark' });
  assert.deepEqual([big.volumeMl, big.alcoholFactor, big.virgin], [400, 1.5, false]);
  const use = M.recipeUse(dr, big);
  assert.equal(Math.round(use.reduce((n, u) => n + u.ml, 0)), 400, 'skaliert auf die gewählte Menge');
  assert.ok(use[0].ml > 80, 'stärker: mehr Gin als nur verdoppelt');
  const virgin = M.resolveChoice(ev, dr, { virgin: true });
  assert.equal(virgin.alcoholFactor, 0);
  assert.equal(M.recipeUse(dr, virgin)[0].ml, 0, 'ohne Alkohol: kein Gin');
  assert.equal(M.choiceText(virgin), 'ohne Alkohol');
  // Verbrauch: Maschine zuerst, dann angebrochen, dann neue Flasche
  const rec1 = M.consume(ev, dr, null, { machine: true });
  assert.equal(M.findStock(ev, 'Gin').machineMl, 60);
  assert.equal(rec1.find((r) => r.name === 'Gin').machine, 40);
  M.consume(ev, dr, null, { machine: true });
  const rec3 = M.consume(ev, dr, null, { machine: true }); // Maschinenflasche hat nur noch 20 ml
  const gin = M.findStock(ev, 'Gin');
  assert.equal(gin.machineMl, 0);
  assert.equal(gin.fullBottles, 0, 'Rest aus einer neu angebrochenen Flasche');
  assert.equal(gin.openMl, 680);
  M.restore(ev, rec3);
  assert.equal(M.findStock(ev, 'Gin').machineMl, 20);
  assert.equal(M.findStock(ev, 'Gin').openMl, 700);
  // Hinweise: Maschinenflasche fast leer, aber Gesamtbestand reicht → kein „ausverkauft“
  let alerts = M.stockAlerts(ev);
  const swap = alerts.find((a) => a.kind === 'swap');
  assert.ok(swap && swap.name === 'Gin', JSON.stringify(alerts));
  assert.equal(M.unavailableDrinkIds(ev).size, 0, 'Drink bleibt verfügbar');
  // Wechsel geht nur mit voller Flasche im Lager; hier wurde sie schon angebrochen
  assert.equal(M.swapBottle(ev, 'Gin').reason, 'no_bottle');
  M.findStock(ev, 'Gin').fullBottles = 2;
  assert.ok(M.swapBottle(ev, 'Gin').ok);
  assert.equal(M.findStock(ev, 'Gin').machineMl, 700);
  assert.equal(M.findStock(ev, 'Gin').openMl, 720, 'Rest der alten Flasche zählt weiter');
  alerts = M.stockAlerts(ev);
  assert.ok(!alerts.some((a) => a.kind === 'swap'));
  // Aufgebraucht: Drink nicht mehr verfügbar und auf der Karte ausverkauft
  M.findStock(ev, 'Gurke').openMl = 0;
  assert.ok(M.unavailableDrinkIds(ev).has('gt'));
  assert.equal(D.publicEventView(ev).drinks[0].soldOut, true);
  assert.equal(M.stockAlerts(ev)[0].kind, 'out');
  // Fehlende Einträge aus Rezepten
  ev.ingredientStock = ev.ingredientStock.filter((s) => s.name !== 'Tonic');
  assert.deepEqual(M.missingStockEntries(ev).map((x) => [x.name, x.unit]), [['Tonic', 'ml']]);
});

test('Prüfung: Bezahlung nur an einer Stelle, Adresse für direkte Anbindung', () => {
  const ev = machineEvent();
  ev.settings.features.paid = true;
  ev.settings.payment.mode = 'manual';
  ev.settings.machine.paymentAt = 'machine';
  ev.settings.machine.mode = 'api';
  const msgs = D.validateEvent(ev).map((i) => i.path);
  assert.ok(msgs.includes('settings.machine.paymentAt'));
  assert.ok(msgs.includes('settings.machine.url'));
  ev.settings.machine.paymentAt = 'app';
  ev.settings.machine.url = 'http://cocktailberry.local';
  assert.ok(!D.validateEvent(ev).some((i) => i.path.startsWith('settings.machine')));
});

function client(base) {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, { method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text() };
  };
}
const until = async (fn, ms = 3000) => {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('Zeitüberschreitung');
    await new Promise((r) => setTimeout(r, 25));
  }
};

async function start(t, env) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-m-'));
  const config = loadConfig({ argv: [], env: { MACHINE_SIM_MS: '60', ...env }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  config.barPassword = 'bar-geheim-22';
  const app = await createApp({ config, log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  const gf = ev.drinks.find((d) => d.name === 'Gartenfizz');
  gf.recipe.items = GIN;
  ev.settings.features.machine = true;
  ev.settings.machine.mode = env.MODE || 'simulator';
  ev.settings.machine.strengths = [{ id: 'normal', label: 'Normal', factor: 1 }, { id: 'leicht', label: 'Leicht', factor: 0.5 }];
  ev.ingredientStock = M.normalizeStock([{ name: 'Gin', fullBottles: 2, inMachine: true, machineMl: 100 }, { name: 'Tonic', bottleMl: 1000, fullBottles: 3 }]);
  ev.status = 'open';
  ev.settings.mobileOrdering = true;
  await app.repo.saveEvent(ev);
  await app.repo.setActiveEventId(ev.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); aufraeumen(dir); });
  const staff = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  return { app, ev, gf, base, staff, guest: client(base) };
}

test('Warteschlange mit nachgebauter Maschine: einer nach dem anderen, automatisch abholbereit', async (t) => {
  const { ev, gf, staff, guest } = await start(t, {});
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.deepEqual(pub.machine.strengths.map((x) => x.id), ['normal', 'leicht']);
  assert.equal(pub.drinks.find((d) => d.id === gf.id).choices.virgin, true);
  let r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'm1', channel: 'kiosk', choice: { strengthId: 'leicht' } });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  const o1 = r.data.order;
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'm2', channel: 'kiosk', choice: { virgin: true } });
  const o2 = r.data.order;
  // Bar sieht Fortschritt; der erste wird abholbereit, dann läuft der zweite
  const state = async () => (await staff('GET', '/api/bar/state')).data;
  const byId = async (id) => (await state()).orders.find((o) => o.id === id);
  await until(async () => (await byId(o1.id)).status === 'ready');
  const done1 = await byId(o1.id);
  assert.equal(done1.lines[0].machine.state, 'done');
  assert.equal(done1.lines[0].choiceText, 'Leicht');
  assert.ok(done1.history.some((h) => h.by === 'Maschine'));
  await until(async () => (await byId(o2.id)).status === 'ready');
  // Bestand: Gin für „leicht“ halb, für „ohne Alkohol“ gar nicht
  const st = (await state()).event.machine.stock;
  const gin = st.find((s) => s.name === 'Gin');
  assert.ok(gin.machineMl > 70 && gin.machineMl < 100, JSON.stringify(gin));
  // Glas fehlt: Fehler an der Bar, nach „erneut senden“ läuft er
  await staff('POST', '/api/bar/machine/simulator', { glass: false });
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'm3', channel: 'kiosk' });
  const o3 = r.data.order;
  const err = await until(async () => { const o = await byId(o3.id); return o.lines[0].machine.state === 'error' && o; });
  assert.match(err.lines[0].machine.error, /Glas/);
  await staff('POST', '/api/bar/machine/simulator', { glass: true });
  await staff('POST', `/api/bar/machine/jobs/${o3.id}/${err.lines[0].lineId}`, { action: 'retry' });
  await until(async () => (await byId(o3.id)).status === 'ready');
  // Von Hand gemacht: Maschine überspringt den Auftrag
  await staff('POST', '/api/bar/machine/simulator', { online: false });
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'm4', channel: 'kiosk' });
  const o4 = r.data.order;
  await new Promise((res) => setTimeout(res, 150));
  const q4 = await byId(o4.id);
  assert.equal(q4.lines[0].machine.state, 'queued', 'Maschine aus: wartet');
  r = await staff('POST', `/api/bar/machine/jobs/${o4.id}/${q4.lines[0].lineId}`, { action: 'manual' });
  assert.equal(r.data.order.lines[0].machine.state, 'manual');
  // Storno gibt den Bestand zurück
  const before = (await state()).event.machine.stock.find((s) => s.name === 'Tonic');
  await staff('POST', `/api/bar/orders/${o4.id}/status`, { status: 'cancelled' });
  const after = (await state()).event.machine.stock.find((s) => s.name === 'Tonic');
  assert.ok(after.openMl > before.openMl);
});

test('Bar: Flasche wechseln mit einem Tipp, Bestand ergänzen; Administration übernimmt Zutaten aus Rezepten', async (t) => {
  const { staff, ev } = await start(t, {});
  let r = await staff('GET', '/api/bar/state');
  assert.ok(r.data.event.machine.alerts.some((a) => a.kind === 'swap' && a.name === 'Gin'), 'Maschinenflasche (100 ml) reicht für weniger als 3 Drinks');
  r = await staff('POST', '/api/bar/stock', { eventId: ev.id, swap: 'Gin' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const gin = r.data.machine.stock.find((s) => s.name === 'Gin');
  assert.deepEqual([gin.fullBottles, gin.machineMl, gin.openMl], [1, 700, 100]);
  assert.ok(!r.data.machine.alerts.some((a) => a.kind === 'swap'));
  r = await staff('POST', '/api/bar/stock', { eventId: ev.id, patch: [{ name: 'Gin', addBottles: 4 }] });
  assert.equal(r.data.machine.stock.find((s) => s.name === 'Gin').fullBottles, 5);
  r = await staff('POST', '/api/bar/stock', { eventId: ev.id, swap: 'Tonic' });
  assert.equal(r.status, 409);
  r = await staff('POST', '/api/bar/stock', { eventId: ev.id, addMissing: true });
  assert.equal(r.data.machine.stock.find((s) => s.name === 'Gurke').unit, 'portion');
  // Ganze Liste ersetzen (Administration)
  r = await staff('POST', '/api/bar/stock', { eventId: ev.id, replace: [{ name: 'Gin', bottleMl: 1000, fullBottles: 2, inMachine: true, machineMl: 900 }] });
  assert.deepEqual(r.data.machine.stock.map((s) => [s.name, s.bottleMl, s.machineMl]), [['Gin', 1000, 900]]);
});

test('Addon auf der Maschine holt Aufträge ab, Webhook zählt Drinks direkt an der Maschine', async (t) => {
  const { ev, gf, staff, guest, base } = await start(t, { MODE: 'addon', MACHINE_TOKEN: 'geheimer-maschinen-schluessel' });
  const machine = client(base);
  const auth = { Authorization: 'Bearer geheimer-maschinen-schluessel' };
  assert.equal((await machine('GET', '/api/machine/next')).status, 401);
  assert.equal((await machine('GET', '/api/machine/next', undefined, { Authorization: 'Bearer falsch' })).status, 401);
  assert.equal((await machine('GET', '/api/machine/next', undefined, auth)).data.job, null, 'nichts zu tun');
  const o = (await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'a1', channel: 'kiosk', choice: { strengthId: 'leicht' } })).data.order;
  const { job } = (await machine('GET', '/api/machine/next', undefined, auth)).data;
  assert.equal(job.cocktailName, 'Gartenfizz');
  assert.equal(job.alcoholFactor, 0.5);
  assert.equal(job.volumeMl, 200);
  assert.equal(job.requireGlass, true);
  assert.equal(job.team, 'verdigado');
  assert.equal((await machine('GET', '/api/machine/next', undefined, auth)).data.job, null, 'nur ein Auftrag gleichzeitig');
  assert.equal((await staff('GET', '/api/bar/state')).data.orders.find((x) => x.id === o.id).status, 'in_progress');
  await machine('POST', `/api/machine/jobs/${job.jobId}`, { state: 'preparing', progress: 40 }, auth);
  let r = await machine('POST', `/api/machine/jobs/${job.jobId}`, { state: 'done' }, auth);
  assert.equal(r.data.orderStatus, 'ready');
  // Die Maschine meldet ihren eigenen Auftrag zusätzlich per Webhook: nicht doppelt zählen
  r = await machine('POST', '/api/machine/cocktails', { name: 'Gartenfizz', volume: 200 }, auth);
  assert.equal(r.data.counted, false);
  // Direkt an der Maschine gewählt: zählt als eigene Bestellung und bucht Bestand ab
  r = await machine('POST', '/api/machine/cocktails', { name: 'Gartenfizz', volume: 200 }, auth);
  assert.equal(r.status, 201);
  assert.match(r.data.number, /^MA/);
  // Füllstände von der Maschine
  await machine('POST', '/api/machine/levels', { bottles: [{ name: 'Gin', levelMl: 333, capacityMl: 700 }, { name: 'Rum', levelMl: 500 }] }, auth);
  const st = (await staff('GET', '/api/bar/state')).data.event.machine;
  assert.equal(st.stock.find((s) => s.name === 'Gin').machineMl, 333);
  assert.ok(st.stock.find((s) => s.name === 'Rum').inMachine);
  assert.equal(st.online, true, 'Addon hat sich gerade gemeldet');
});

test('Rangliste der Sponsoren auf dem Monitor', async (t) => {
  const { app, ev, gf, guest } = await start(t, {});
  const fresh = await app.repo.getEvent(ev.id);
  fresh.settings.machine.leaderboard = true;
  fresh.settings.machine.mode = 'off';
  await app.repo.saveEvent(fresh);
  const mule = ev.drinks.find((d) => d.name === 'Netzwerk-Mule');
  for (const [k, id] of [['l1', gf.id], ['l2', mule.id], ['l3', mule.id]]) await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: id, idempotencyKey: k, channel: 'kiosk' });
  const lb = (await guest('GET', '/api/monitor')).data.leaderboard;
  assert.deepEqual(lb.map((x) => [x.name, x.count]), [['netzbegrünung', 2], ['verdigado', 1]]);
});

test('Maschine und Storno-Rücknahme nutzen das Rezept der Bestellung, nicht ein später geändertes', async (t) => {
  const { app, ev, gf, staff, guest, base } = await start(t, { MODE: 'addon', MACHINE_TOKEN: 'geheimer-maschinen-schluessel' });
  const machine = client(base);
  const auth = { Authorization: 'Bearer geheimer-maschinen-schluessel' };
  const o = (await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: gf.id, idempotencyKey: 'r1', channel: 'kiosk' })).data.order;
  // Rezept nach der Bestellung ändern (z. B. in der Administration)
  const changed = await app.repo.getEvent(ev.id);
  changed.drinks.find((d) => d.id === gf.id).recipe.items = [{ name: 'Gin', amountMl: 80, alcohol: 40, hand: false }];
  changed.drinks.find((d) => d.id === gf.id).costCents = 230;
  await app.repo.saveEvent(changed);
  const { job } = (await machine('GET', '/api/machine/next', undefined, auth)).data;
  assert.deepEqual(job.ingredients.filter((x) => !x.hand).map((x) => [x.name, x.ml]), [['Gin', 40], ['Tonic', 160]], 'Rezept der Bestellung');
  // Storno und Rücknahme: Bestand nach dem Rezept der Bestellung
  let r = await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'cancelled', reason: 'Test' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  r = await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'new' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  const use = (await app.repo.listOrders({ eventId: ev.id })).find((x) => x.id === o.id).lines[0].stockUse;
  const ml = (name) => use.filter((u) => u.name === name).reduce((a, u) => a + u.machine + u.open, 0);
  assert.deepEqual([ml('Gin'), ml('Tonic')], [40, 160], 'Rücknahme bucht nach dem Rezept der Bestellung ab, nicht 80 ml Gin');
  // Direkt an der Maschine gewählt: Wareneinsatz wird festgehalten
  r = await machine('POST', '/api/machine/cocktails', { name: 'Gartenfizz', volume: 200 }, auth);
  assert.equal(r.status, 201);
  const direct = (await app.repo.listOrders({ eventId: ev.id })).find((x) => x.number === r.data.number);
  assert.equal(direct.lines[0].unitCostCents, 230);
});
