'use strict';
// Durchgängiger API-Test: Einrichten, Prüfen, Testen, Öffnen, Bestellen, Zubereiten, Ausgeben, Auswerten, Duplizieren.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/app');

function client(base) {
  let cookie = '';
  return async function call(method, url, body, headers = {}) {
    const res = await fetch(base + url, {
      method,
      redirect: 'manual',
      headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    const data = type.includes('json') ? await res.json() : await res.text();
    return { status: res.status, data, headers: res.headers };
  };
}

test('Ablauf vom Einrichten bis zur Ausgabe', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const guest = client(base);
  const phone = client(base);

  // Ohne Anmeldung kein Zugriff auf Bar/Admin
  assert.equal((await guest('GET', '/api/admin/events')).status, 401);
  assert.equal((await guest('GET', '/bar')).status, 302);
  assert.equal((await staff('POST', '/api/login', { password: 'falsch-falsch' })).status, 401);
  // Bar-Passwort: Bar ja, Administration nein
  const barOnly = client(base);
  let lr = await barOnly('POST', '/api/login', { password: 'bar-geheim-22' });
  assert.equal(lr.data.role, 'bar');
  assert.equal((await barOnly('GET', '/api/bar/state')).status, 200);
  assert.equal((await barOnly('GET', '/api/admin/events')).status, 403);
  assert.equal((await barOnly('GET', '/admin')).headers.get('location'), '/login?next=%2Fadmin&need=admin');
  assert.equal((await barOnly('GET', '/bar')).status, 200);
  assert.equal((await client(base)('POST', '/api/login', { password: 'bar-geheim-22', need: 'admin' })).status, 403);
  lr = await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  assert.equal(lr.data.role, 'admin');
  assert.equal((await staff('GET', '/api/bar/state')).status, 200, 'Admin darf auch an die Bar');
  // Passwort ändern: zu kurz abgelehnt, danach muss sich die Bar neu anmelden
  assert.equal((await staff('POST', '/api/admin/password', { role: 'bar', password: 'kurz', currentPassword: 'admin-geheim-1' })).status, 400);
  assert.equal((await staff('POST', '/api/admin/password', { role: 'bar', password: 'neues-bar-pw-3', currentPassword: 'falsch' })).status, 403);
  assert.equal((await staff('POST', '/api/admin/password', { role: 'bar', password: 'neues-bar-pw-3', currentPassword: 'admin-geheim-1' })).status, 200);
  assert.equal((await barOnly('GET', '/api/bar/state')).status, 401);
  assert.equal((await client(base)('POST', '/api/login', { password: 'neues-bar-pw-3' })).data.role, 'bar');
  assert.equal((await staff('GET', '/api/admin/events')).status, 200, 'eigene Admin-Sitzung bleibt');

  // Veranstaltung anlegen: unvollständiger Entwurf ist erlaubt, Öffnen nicht
  let r = await staff('POST', '/api/admin/events', { name: 'Testmesse' });
  assert.equal(r.status, 201);
  let ev = r.data.event;
  r = await staff('POST', `/api/admin/events/${ev.id}/open`, {});
  assert.equal(r.status, 422);
  assert.ok(r.data.issues.some((i) => i.path === 'sponsorRule.mode'));

  // Schritt 1: Organisationen, Schritt 2: Regel pro Drink
  const v = { id: 'org_v', name: 'verdigado eG' };
  const n = { id: 'org_n', name: 'netzbegrünung e.V.' };
  const cat = ev.categories[0].id;
  const drinks = [
    { id: 'drk_1', name: 'Gartenfizz', categoryId: cat, shortDescription: 'frisch', ingredients: ['Gin', 'Gurke'], status: 'published', sponsorOrgIds: ['org_v'] },
    { id: 'drk_2', name: 'Mule', categoryId: cat, shortDescription: 'scharf', ingredients: ['Wodka'], status: 'published', sponsorOrgIds: ['org_n'] },
    { id: 'drk_3', name: 'Brause', categoryId: cat, shortDescription: 'alkoholfrei', ingredients: ['Apfel'], status: 'published', sponsorOrgIds: [], alcoholFree: true },
  ];
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, organizations: [v, n], sponsorRule: { mode: 'perDrink' }, drinks, settings: { mobileOrdering: true, guestAccess: { localUrl: 'http://10.0.0.2:8080/m' } } });
  assert.equal(r.status, 200);
  ev = r.data.event;
  assert.ok(ev.issues.some((i) => i.message.includes('Brause') && i.message.includes('kein Sponsor')));

  // Veralteter Stand wird abgelehnt
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev - 1, name: 'x' });
  assert.equal(r.status, 409);

  ev.drinks[2].sponsorOrgIds = ['org_v', 'org_n'];
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, drinks: ev.drinks });
  ev = r.data.event;
  assert.deepEqual(ev.issues.filter((i) => i.severity !== 'warning'), []);

  // Vorschau des Moduswechsels
  r = await staff('POST', `/api/admin/events/${ev.id}/sponsor-preview`, { rule: { mode: 'single', singleOrgId: 'org_n' } });
  assert.deepEqual(r.data.drinks[0].after, ['netzbegrünung e.V.']);

  // Entfernen einer verwendeten Organisation wird blockiert
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, organizations: [v] });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'org_in_use');

  // Testbestellung im Entwurf (nur angemeldet)
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_1', idempotencyKey: 'g-test-1', channel: 'kiosk' });
  assert.equal(r.status, 409, 'Gäste können im Entwurf nicht bestellen');
  r = await staff('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_1', idempotencyKey: 'test-1', channel: 'kiosk' });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.number, 'T-001');
  assert.equal(r.data.order.test, true);

  // Öffnen löscht Testbestellungen
  r = await staff('POST', `/api/admin/events/${ev.id}/open`, {});
  assert.equal(r.status, 200);
  assert.equal(r.data.event.testOrderCount, 0);
  assert.equal(r.data.event.isActive, true);

  // Gast sieht Karte mit Sponsoren, aber ohne Rezept
  r = await guest('GET', '/api/guest/event');
  assert.equal(r.data.event.drinks[2].sponsorLine, 'Ein Drink von verdigado eG und netzbegrünung e.V.');
  assert.equal(r.data.event.drinks[0].recipe, undefined);

  // Bestellung über das iPad, idempotent
  const body = { eventId: ev.id, itemId: 'drk_1', callName: '  Alex  ', idempotencyKey: 'k-1', channel: 'kiosk' };
  r = await guest('POST', '/api/guest/orders', body);
  assert.equal(r.status, 201);
  const o1 = r.data.order;
  assert.equal(o1.number, 'A-001');
  assert.equal(o1.callName, 'Alex');
  assert.equal(o1.lines[0].sponsorText, 'Dein Gartenfizz geht aufs Haus. Gesponsert von verdigado eG.');
  r = await guest('POST', '/api/guest/orders', body);
  assert.equal(r.status, 200);
  assert.equal(r.data.replay, true);
  assert.equal(r.data.order.id, o1.id, 'erneuter Versuch liefert dieselbe Bestellung');
  r = await guest('GET', '/api/guest/orders/by-key/k-1');
  assert.equal(r.data.order.number, 'A-001');

  // Gemeinsam gesponserter Drink über das Handy
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_3', idempotencyKey: 'k-2', channel: 'mobile', clientId: 'phone-1' });
  assert.equal(r.status, 201);
  const o2 = r.data.order;
  assert.equal(o2.number, 'A-002');
  assert.deepEqual(o2.lines[0].sponsors.map((s) => s.name), ['verdigado eG', 'netzbegrünung e.V.']);
  // Pro Handy nur eine offene Bestellung
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_2', idempotencyKey: 'k-3', channel: 'mobile', clientId: 'phone-1' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'limit');

  // Konfiguration ändern: bestehende Bestellungen behalten Sponsor
  r = await staff('GET', `/api/admin/events/${ev.id}`);
  ev = r.data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, sponsorRule: { ...ev.sponsorRule, mode: 'single', singleOrgId: 'org_n' } });
  assert.equal(r.status, 200);
  ev = r.data.event;
  r = await staff('GET', '/api/bar/state');
  const barO1 = r.data.orders.find((o) => o.id === o1.id);
  assert.deepEqual(barO1.lines[0].sponsors.map((s) => [s.orgId, s.name, s.position]), [['org_v', 'verdigado eG', 1]]);
  assert.equal(barO1.lines[0].sponsorText, o1.lines[0].sponsorText, 'Bar sieht denselben Wortlaut wie der Gast');

  // Ungültige Änderung an geöffneter Veranstaltung wird nicht gespeichert
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, sponsorRule: { ...ev.sponsorRule, singleOrgId: null } });
  assert.equal(r.status, 422);

  // Bar: übernehmen, abholbereit, ausgegeben; Konflikt zwischen zwei Geräten
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'in_progress', expectedStatus: 'new', station: 'iPad 1' });
  assert.equal(r.data.order.claimedBy, 'iPad 1');
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'in_progress', expectedStatus: 'new', station: 'iPad 2' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'stale');
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'ready', expectedStatus: 'in_progress' });
  assert.equal(r.status, 200);

  // Monitor zeigt Nummer und Status, keinen Namen
  r = await guest('GET', '/api/monitor');
  const mon = r.data.orders.find((o) => o.number === 'A-001');
  assert.equal(mon.status, 'ready');
  assert.equal(mon.callName, undefined);

  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'picked_up', expectedStatus: 'ready' });
  assert.equal(r.data.order.status, 'picked_up');
  r = await staff('POST', `/api/bar/orders/${o1.id}/status`, { status: 'new' });
  assert.equal(r.status, 409, 'unzulässiger Statussprung');

  // Ausverkauft und Annahmepause
  r = await staff('PATCH', '/api/bar/drinks/drk_2', { soldOut: true });
  assert.equal(r.data.drink.soldOut, true);
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_2', idempotencyKey: 'k-4', channel: 'kiosk' });
  assert.equal(r.data.code, 'sold_out');
  r = await guest('GET', '/api/guest/event');
  assert.equal(r.data.event.drinks.find((d) => d.id === 'drk_2').soldOut, true);
  await staff('PATCH', '/api/bar/drinks/drk_2', { soldOut: false });
  await staff('POST', '/api/bar/accepting', { acceptingOrders: false });
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: 'drk_2', idempotencyKey: 'k-5', channel: 'kiosk' });
  assert.equal(r.data.code, 'paused');
  // Thekenbestellung geht auch in der Pause
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemId: 'drk_2', idempotencyKey: 'k-6' });
  assert.equal(r.status, 201);
  assert.equal(r.data.order.channel, 'counter');
  await staff('POST', '/api/bar/accepting', { acceptingOrders: true });

  // Admin-Speichern überschreibt Ausverkauft-Status der Bar nicht
  await staff('PATCH', '/api/bar/drinks/drk_1', { soldOut: true });
  r = await staff('GET', `/api/admin/events/${ev.id}`);
  ev = r.data.event;
  const staleDrinks = ev.drinks.map((d) => ({ ...d, soldOut: false }));
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, drinks: staleDrinks });
  assert.equal(r.data.event.drinks.find((d) => d.id === 'drk_1').soldOut, true);

  // Kennzahlen
  r = await staff('GET', `/api/admin/events/${ev.id}/stats`);
  const st = r.data.stats;
  assert.equal(st.totalOrders, 3);
  assert.equal(st.byStatus.picked_up, 1);
  const vStats = st.bySponsor.find((s) => s.orgId === 'org_v');
  assert.equal(vStats.drinks, 2);
  assert.equal(vStats.sharedDrinks, 1);
  assert.equal(st.byChannel.mobile, 1);

  // CSV-Export
  r = await staff('GET', `/api/admin/events/${ev.id}/orders.csv`);
  assert.ok(r.data.includes('A-001'));

  // Angebotslink wird gezählt und weitergeleitet
  const offerEv = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: offerEv.rev, offers: [{ id: 'off_1', orgId: 'org_n', label: 'Mitglied werden', url: 'https://example.org/mitglied', active: true }] });
  assert.equal(r.status, 200);
  r = await phone('GET', '/go/off_1');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), 'https://example.org/mitglied');

  // Monitor-Gestaltung: speichern, prüfen, ausliefern
  let mev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: mev.rev, settings: { monitor: { bgColor: '#ffffff', textColor: '#111111', readyColor: '#ffe100', headerImageUrl: '/media/header.png', footerText: 'Danke an alle!' } } });
  assert.equal(r.status, 200);
  r = await guest('GET', '/api/monitor');
  assert.equal(r.data.event.monitor.bgColor, '#ffffff');
  assert.equal(r.data.event.monitor.readyTextColor, '#000000', 'dunkle Schrift auf Gelb');
  assert.equal(r.data.event.monitor.footerText, 'Danke an alle!');
  assert.equal(r.data.event.monitor.prepLabel, 'In Zubereitung', 'nicht gesetzte Werte bleiben Standard');
  mev = r.status && (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: mev.rev, settings: { monitor: { bgColor: 'rot' } } });
  assert.equal(r.status, 422, 'ungültige Farbe wird bei geöffneter Veranstaltung abgelehnt');

  // QR-Code
  r = await guest('GET', `/api/qr.svg?data=${encodeURIComponent('http://10.0.0.2:8080/m')}`);
  assert.ok(r.data.startsWith('<svg'));

  // Daten liegen dauerhaft auf der Platte und überleben einen Neustart, Passwörter bleiben gültig
  const logs = [];
  const reloaded = createApp({ dataDir: dir, port: 0, log: (m) => logs.push(m) });
  assert.equal(logs.length, 0, 'keine neuen Passwörter beim Neustart');
  assert.ok(!JSON.stringify(reloaded.store.data.config).includes('admin-geheim-1'), 'Passwort nur als Hash gespeichert');
  assert.equal(reloaded.store.data.orders.filter((o) => o.eventId === ev.id).length, 3);
  reloaded.server.close();

  // Duplizieren für Folgeveranstaltung
  r = await staff('POST', `/api/admin/events/${ev.id}/duplicate`, { name: 'Folgemesse' });
  assert.equal(r.status, 201);
  assert.equal(r.data.event.status, 'draft');
  assert.equal(r.data.event.orderCount, 0);
  assert.equal(r.data.event.drinks.length, 3);
  assert.equal(r.data.event.drinks.find((d) => d.name === 'Gartenfizz').soldOut, false);
});

test('Erster Start erzeugt Passwörter, alte PIN wird abgelöst', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ events: [], orders: [], sessions: { alt: { expiresAt: '2999-01-01' } }, config: { staffPin: '123456' } }));
  const logs = [];
  const app = createApp({ dataDir: dir, port: 0, log: (m) => logs.push(m) });
  assert.ok(logs.some((l) => /Admin-Passwort: [a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}/.test(l)));
  assert.ok(logs.some((l) => /Bar-Passwort:/.test(l)));
  assert.equal(app.store.data.config.staffPin, undefined);
  assert.deepEqual(app.store.data.sessions, {});
  assert.throws(() => createApp({ dataDir: dir, port: 0, adminPassword: '12345678901', log: () => {} }), /Ziffern/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Öffentlicher Host zeigt nur Gästeseiten', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  process.env.PUBLIC_HOSTS = 'drinks.example.org';
  const app = createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { delete process.env.PUBLIC_HOSTS; app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const pub = client(base);
  const h = { 'X-Forwarded-Host': 'drinks.example.org' };
  assert.equal((await pub('POST', '/api/login', { password: 'admin-geheim-1' }, h)).status, 404);
  let r = await pub('GET', '/admin', undefined, h);
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), '/m');
  r = await pub('GET', '/m', undefined, h);
  assert.equal(r.status, 200);
});
