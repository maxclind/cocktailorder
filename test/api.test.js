'use strict';
// Durchgängiger API-Test: Einrichten, Prüfen, Testen, Öffnen, Bestellen, Zubereiten, Ausgeben, Auswerten, Duplizieren.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/app');

// Bevorzugte Gruppe für Tests (persönliche Codes, ganze Veranstaltung)
function grp(extra = {}) {
  return { id: `pg_${Math.random().toString(36).slice(2, 10)}`, name: 'Mitglieder', label: 'Mitglied', access: 'personal', numberPrefix: 'M', window: 'event', active: true, ...extra };
}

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
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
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
  const reloaded = await createApp({ dataDir: dir, port: 0, log: (m) => logs.push(m) });
  assert.equal(logs.length, 0, 'keine neuen Passwörter beim Neustart');
  assert.ok(!JSON.stringify(await reloaded.repo.getConfig()).includes('admin-geheim-1'), 'Passwort nur als Hash gespeichert');
  assert.equal((await reloaded.repo.listOrders({ eventId: ev.id })).length, 3);
  reloaded.server.close();

  // Duplizieren für Folgeveranstaltung
  r = await staff('POST', `/api/admin/events/${ev.id}/duplicate`, { name: 'Folgemesse' });
  assert.equal(r.status, 201);
  assert.equal(r.data.event.status, 'draft');
  assert.equal(r.data.event.orderCount, 0);
  assert.equal(r.data.event.drinks.length, 3);
  assert.equal(r.data.event.drinks.find((d) => d.name === 'Gartenfizz').soldOut, false);
});

test('Erster Start erzeugt Passwörter, alte PIN wird abgelöst', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify({ events: [], orders: [], sessions: { alt: { expiresAt: '2999-01-01' } }, config: { staffPin: '123456' } }));
  const logs = [];
  const app = await createApp({ dataDir: dir, port: 0, log: (m) => logs.push(m) });
  assert.ok(logs.some((l) => /Admin-Passwort: [a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}/.test(l)));
  assert.ok(logs.some((l) => /Bar-Passwort:/.test(l)));
  assert.equal((await app.repo.getConfig()).staffPin, undefined);
  assert.equal(await app.repo.getSession('alt'), null);
  await assert.rejects(() => createApp({ dataDir: dir, port: 0, adminPassword: '12345678901', log: () => {} }), /Ziffern/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Öffentlicher Host zeigt nur Gästeseiten', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  process.env.PUBLIC_HOSTS = 'drinks.example.org';
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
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

test('Mitglieder bestellen mit persönlichem Code bevorzugt', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const phone = client(base);
  const other = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let { data: { event: ev } } = await staff('GET', `/api/admin/events/${await app.repo.getActiveEventId()}`);
  assert.deepEqual(ev.settings.priorityGroups, []);
  // Mitglieder nur für Admin
  assert.equal((await phone('GET', '/api/admin/members')).status, 401);
  let r = await staff('POST', '/api/admin/members', { names: ['Anna Beispiel', ' Ben  Muster ', ''] });
  assert.equal(r.status, 201);
  assert.equal(r.data.members.length, 2);
  const [anna, ben] = r.data.members;
  assert.equal(ben.name, 'Ben Muster');
  assert.match(anna.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(anna.code, ben.code);

  // Veranstaltung: Mitgliederbestellung aus → Code wird nicht angenommen
  r = await phone('POST', '/api/guest/member-check', { code: anna.code });
  assert.equal(r.status, 409);
  // Einschalten, Handybestellung für alle bleibt aus, Veranstaltung öffnen
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { mobileOrdering: false, features: { groups: true }, priorityGroups: [grp({ numberPrefix: 'm' })] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.settings.priorityGroups[0].numberPrefix, 'M');
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/open`, {})).status, 200);
  const pub = (await phone('GET', '/api/guest/event')).data.event;
  assert.equal(pub.priority.personal, true);
  assert.ok(!JSON.stringify(pub).includes(anna.code), 'Codes nie öffentlich');

  r = await phone('POST', '/api/guest/member-check', { code: 'falsch-123' });
  assert.equal(r.status, 403);
  r = await phone('POST', '/api/guest/member-check', { code: anna.code.toLowerCase().replace('-', ' ') });
  assert.equal(r.status, 200);
  assert.equal(r.data.member.firstName, 'Anna');
  assert.ok(!('name' in r.data.member), 'nur Vorname');

  const drink = pub.drinks[0];
  // Normaler Gast am Handy: Handybestellung ist aus
  r = await other('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'g1', channel: 'mobile', clientId: 'c-other' });
  assert.equal(r.data.code, 'mobile_off', JSON.stringify(r.data));
  // Kiosk-Bestellung eines normalen Gastes zuerst
  r = await other('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'k1', channel: 'kiosk' });
  assert.equal(r.data.order.number, 'A-001');
  // Ungültiger Code wird abgelehnt
  r = await phone('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'm0', channel: 'mobile', clientId: 'c-anna', memberCode: 'XXXX-XXXX' });
  assert.equal(r.data.code, 'member_invalid');
  // Mitglied bestellt am Handy, Rufname = Vorname
  r = await phone('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'm1', channel: 'mobile', clientId: 'c-anna', memberCode: anna.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.number, 'M-001');
  assert.equal(r.data.order.member, true);
  assert.equal(r.data.order.callName, 'Anna');
  // Zweite offene Bestellung desselben Mitglieds (anderes Gerät) wird begrenzt
  r = await other('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'm2', channel: 'mobile', clientId: 'c-x', memberCode: anna.code });
  assert.equal(r.data.code, 'limit');
  // Bar sieht Markierung; Thekenbestellung als Mitglied ohne Code
  let bar = (await staff('GET', '/api/bar/state')).data;
  const mo = bar.orders.find((o) => o.number === 'M-001');
  assert.equal(mo.priority, true);
  assert.equal(mo.memberName, 'Anna Beispiel');
  assert.equal(bar.event.priorityGroups.length, 1);
  r = await staff('POST', '/api/bar/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'b1', member: true });
  assert.equal(r.data.order.number, 'M-002');
  // Pause: Mitglieder nur, wenn erlaubt
  await staff('POST', '/api/bar/accepting', { acceptingOrders: false });
  r = await phone('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'm3', channel: 'mobile', clientId: 'c-ben', memberCode: ben.code });
  assert.equal(r.data.code, 'paused');
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { priorityGroups: [{ ...ev.settings.priorityGroups[0], allowWhenPaused: true }] } });
  r = await phone('POST', '/api/guest/orders', { eventId: pub.id, itemId: drink.id, idempotencyKey: 'm3', channel: 'mobile', clientId: 'c-ben', memberCode: ben.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.number, 'M-003');
  await staff('POST', '/api/bar/accepting', { acceptingOrders: true });

  // Sperren wirkt sofort, neuer Code macht alten ungültig
  await staff('PATCH', `/api/admin/members/${ben.id}`, { active: false });
  assert.equal((await phone('POST', '/api/guest/member-check', { code: ben.code })).status, 403);
  await staff('PATCH', `/api/admin/members/${ben.id}`, { active: true });
  r = await staff('POST', `/api/admin/members/${ben.id}/new-code`, {});
  assert.notEqual(r.data.member.code, ben.code);
  assert.equal((await phone('POST', '/api/guest/member-check', { code: ben.code })).status, 403);
  assert.equal((await phone('POST', '/api/guest/member-check', { code: r.data.member.code })).status, 200);

  // Auswertung, CSV
  const st = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data;
  const stats = st.stats || st;
  assert.equal(stats.memberOrders, 3);
  assert.equal(stats.distinctMembers, 2);
  const csv = (await staff('GET', '/api/admin/members.csv?base=' + encodeURIComponent('https://drinks.example.org/m'))).data;
  assert.ok(csv.includes(`https://drinks.example.org/m?mitglied=${anna.code}`));
  const list = (await staff('GET', '/api/admin/members')).data.members;
  assert.equal(list.find((m) => m.id === anna.id).orderCount, 1);
  // Löschen: Bestellungen bleiben als Mitgliederbestellung, ohne Namen
  assert.equal((await staff('DELETE', `/api/admin/members/${anna.id}`)).status, 200);
  bar = (await staff('GET', '/api/bar/state')).data;
  const after = bar.orders.find((o) => o.number === 'M-001');
  assert.equal(after.member, true);
  assert.equal(after.memberName, null);
});

test('Freiwillige Spende: GiroCode, PayPal, SumUp', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const guest = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let ev = (await staff('GET', `/api/admin/events/${await app.repo.getActiveEventId()}`)).data.event;
  assert.equal((await guest('GET', '/api/guest/event')).data.event.donation.enabled, false);
  const orgId = ev.organizations[1].id;
  const options = [
    { id: 'don_giro01', type: 'girocode', label: 'Per Überweisung spenden', orgId, recipient: 'netzbegrünung e.V.', iban: 'de89 3704 0044 0532 0130 00', purpose: 'Spende Vereinsarbeit', amount: 5 },
    { id: 'don_payp01', type: 'paypal', label: 'Mit PayPal spenden', url: 'https://www.paypal.com/donate/?hosted_button_id=ABC123' },
    { id: 'don_sumu01', type: 'sumup', label: 'Mit Karte spenden', url: 'https://pay.sumup.com/b2c/QABCDEF' },
    { id: 'don_bad001', type: 'girocode', label: 'Kaputt', recipient: 'X', iban: 'DE00123', active: true },
  ];
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { donation: { enabled: true, options, monitorOptionId: 'don_giro01' } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  assert.equal(ev.settings.donation.options[0].iban, 'DE89 3704 0044 0532 0130 00');
  assert.ok(ev.issues.some((i) => i.path === 'settings.donation.options.#don_bad001.iban'), 'ungültige IBAN gemeldet');
  // Ungültige Möglichkeit erscheint nicht bei Gästen
  let pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.deepEqual(pub.donation.options.map((o) => o.id), ['don_giro01', 'don_payp01', 'don_sumu01']);
  const giro = pub.donation.options[0];
  assert.equal(giro.qrData, 'BCD\n002\n1\nSCT\n\nnetzbegrünung e.V.\nDE89370400440532013000\nEUR5.00\n\n\nSpende Vereinsarbeit');
  assert.equal(giro.orgName, ev.organizations[1].name);
  const svg = await guest('GET', `/api/qr.svg?data=${encodeURIComponent(giro.qrData)}`);
  assert.equal(svg.status, 200);
  // Monitor zeigt den GiroCode
  const mon = (await guest('GET', '/api/monitor')).data.event;
  assert.equal(mon.donation.qrData, giro.qrData);
  // Link-Zählung
  r = await guest('GET', '/go/spende/don_payp01');
  assert.equal(r.status, 302);
  assert.equal(r.headers.get('location'), options[1].url);
  assert.equal((await guest('GET', '/go/spende/don_giro01')).status, 404);
  const st = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats;
  assert.equal(st.donationClicks.find((x) => x.optionId === 'don_payp01').clicks, 1);
  // Organisation entfernen ohne Umstellen wird blockiert (Spende verweist darauf)
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, organizations: ev.organizations.filter((o) => o.id !== orgId) });
  assert.equal(r.status, 409);
  // Duplizieren: neue IDs, Monitor-Verweis mitgezogen
  r = await staff('POST', `/api/admin/events/${ev.id}/duplicate`, { name: 'Kopie' });
  const dn = r.data.event.settings.donation;
  assert.ok(dn.options.every((o) => !options.some((x) => x.id === o.id)));
  assert.equal(dn.monitorOptionId, dn.options[0].id);
  assert.notEqual(dn.options[0].orgId, orgId);
  // Ausschalten: nichts mehr sichtbar
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { donation: { enabled: false } } });
  pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.equal(pub.donation.enabled, false);
  assert.equal((await guest('GET', '/api/monitor')).data.event.donation, null);
});

test('Mitglieder: CSV-Import/Export, Zusagen, mehrere Drinks', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const phone = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let ev = (await staff('GET', `/api/admin/events/${await app.repo.getActiveEventId()}`)).data.event;
  const csv = '﻿Vorname;Nachname;Mitgliedsnummer;Zusage\r\nAnna;Beispiel;1001;ja\r\nBen;"Muster; jr.";1002;nein\r\nCem;Probe;1003;\r\n;;;\r\nDora;X;1004;vielleicht\r\n';
  // Vorschau ändert nichts
  let r = await staff('POST', '/api/admin/members/import', { csv, eventId: ev.id, dryRun: true, organization: 'netzbegrünung e.V.' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.created, 4);
  assert.equal(r.data.rsvpSet, 2);
  assert.equal(r.data.problems.length, 1, 'vielleicht nicht erkannt');
  assert.equal((await staff('GET', '/api/admin/members')).data.members.length, 0);
  r = await staff('POST', '/api/admin/members/import', { csv, eventId: ev.id, organization: 'netzbegrünung e.V.' });
  let list = (await staff('GET', `/api/admin/members?eventId=${ev.id}`)).data.members;
  assert.equal(list.length, 4);
  const anna = list.find((m) => m.externalId === '1001');
  assert.equal(anna.name, 'Anna Beispiel');
  assert.equal(anna.eventRsvp, 'confirmed');
  assert.equal(list.find((m) => m.externalId === '1002').name, 'Ben Muster; jr.');
  // Zweiter Import über Mitgliedsnummer aktualisiert statt zu verdoppeln
  r = await staff('POST', '/api/admin/members/import', { csv: 'Name,Organisation,Mitgliedsnummer,Zusage\nCem Probe-Neu,netzbegrünung e.V.,1003,ja\nEva Neu,netzbegrünung e.V.,1005,ja\n', eventId: ev.id });
  assert.equal(r.data.created, 1);
  assert.equal(r.data.updated, 1);
  // Gleiche Mitgliedsnummer bei einer anderen Organisation ist ein anderes Mitglied
  r = await staff('POST', '/api/admin/members/import', { csv: 'Vorname;Nachname;Mitgliedsnummer\nVera;Digado;1001\n', organization: 'verdigado eG' });
  assert.equal(r.data.created, 1);
  r = await staff('POST', '/api/admin/members/import', { csv: 'Name;Mitgliedsnummer\nOhne Org;9999\n' });
  assert.equal(r.data.created, 0, 'Nummer ohne Organisation wird abgelehnt');
  let all = (await staff('GET', `/api/admin/members?eventId=${ev.id}`)).data;
  assert.deepEqual(all.organizations, ['netzbegrünung e.V.', 'verdigado eG']);
  const vera = all.members.find((m) => m.name === 'Vera Digado');
  assert.equal(vera.organization, 'verdigado eG');
  assert.equal((await staff('PATCH', `/api/admin/members/${vera.id}`, { organization: 'netzbegrünung e.V.' })).status, 409, 'Nummer 1001 bei netzbegrünung schon vergeben');
  const csvV = (await staff('GET', `/api/admin/members.csv?org=${encodeURIComponent('verdigado eG')}`)).data;
  assert.equal(csvV.trim().split('\r\n').length, 2);
  await staff('DELETE', `/api/admin/members/${vera.id}`);
  list = (await staff('GET', `/api/admin/members?eventId=${ev.id}`)).data.members;
  assert.equal(list.length, 5);
  const cem = list.find((m) => m.externalId === '1003');
  assert.equal(cem.name, 'Cem Probe-Neu');
  // Export nur Zusagen mit Links, wieder importierbar (Abgleich über Code)
  const exp = (await staff('GET', `/api/admin/members.csv?eventId=${ev.id}&only=confirmed&base=${encodeURIComponent('https://drinks.example.org/m')}`)).data;
  const lines = exp.trim().split('\r\n');
  assert.equal(lines.length, 1 + 3, exp);
  assert.ok(lines[0].includes('Persönlicher Link'));
  assert.ok(exp.includes(`https://drinks.example.org/m?mitglied=${anna.code}`));
  r = await staff('POST', '/api/admin/members/import', { csv: exp, eventId: ev.id, dryRun: true });
  assert.equal(r.data.created, 0);
  // Einstellungen: nur Zusagen, 2 Drinks pro Bestellung, 3 pro Veranstaltung
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { features: { groups: true }, priorityGroups: [grp({ confirmedOnly: true, drinksPerOrder: '2', maxDrinksPerEvent: '3' })] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.settings.priorityGroups[0].drinksPerOrder, 2);
  await staff('POST', `/api/admin/events/${ev.id}/open`, {});
  const pub = (await phone('GET', '/api/guest/event')).data.event;
  assert.equal(pub.priority.personal, true);
  const ben = list.find((m) => m.externalId === '1002');
  r = await phone('POST', '/api/guest/member-check', { eventId: ev.id, code: ben.code });
  assert.equal(r.data.code, 'member_not_confirmed');
  r = await phone('POST', '/api/guest/member-check', { eventId: ev.id, code: anna.code });
  assert.equal(r.data.member.drinksPerOrder, 2);
  assert.equal(r.data.member.left, 3);
  const [d1, d2] = pub.drinks;
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d1.id, d2.id, d1.id], idempotencyKey: 'x1', channel: 'mobile', clientId: 'a', memberCode: anna.code });
  assert.equal(r.data.code, 'too_many');
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d1.id, d2.id], idempotencyKey: 'x2', channel: 'mobile', clientId: 'a', memberCode: anna.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.deepEqual(r.data.order.lines.map((l) => l.name), [d1.name, d2.name]);
  assert.equal((await app.repo.findOrderByKey('x2')).memberOrg, 'netzbegrünung e.V.');
  assert.ok(r.data.order.lines.every((l) => l.sponsorText));
  // Nicht-Mitglied: nur ein Drink
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d1.id, d2.id], idempotencyKey: 'x3', channel: 'kiosk' });
  assert.equal(r.data.code, 'too_many');
  // Kontingent: Bestellung abschließen, dann noch 1 übrig
  const oid = (await app.repo.findOrderByKey('x2')).id;
  await staff('POST', `/api/bar/orders/${oid}/status`, { status: 'ready' });
  await staff('POST', `/api/bar/orders/${oid}/status`, { status: 'picked_up' });
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d1.id, d1.id], idempotencyKey: 'x4', channel: 'mobile', clientId: 'a', memberCode: anna.code });
  assert.equal(r.data.code, 'member_quota');
  assert.equal(r.data.left, 1);
  r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [d1.id], idempotencyKey: 'x5', channel: 'mobile', clientId: 'a', memberCode: anna.code });
  assert.equal(r.status, 201);
  // Zusage per Admin setzen
  r = await staff('POST', `/api/admin/members/${ben.id}/rsvp`, { eventId: ev.id, rsvp: 'confirmed' });
  assert.equal(r.data.member.eventRsvp, 'confirmed');
  assert.equal((await phone('POST', '/api/guest/member-check', { eventId: ev.id, code: ben.code })).status, 200);
  const st = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats;
  assert.equal(st.memberOrders, 2);
});

test('Onlinebetrieb vorbereitet: Kurzname-Adressen, Proxy, Cookies, gleichzeitige Bestellungen', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const { loadConfig } = require('../server/config');
  const config = loadConfig({ argv: [], env: { TRUST_PROXY: 'loopback', PUBLIC_BASE_URL: 'https://drinks.example.org' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  config.barPassword = 'bar-geheim-22';
  const app = await createApp({ config, log: () => {} });
  const evA = await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  // Ohne HTTPS: normales Cookie
  let r = await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  assert.match(r.headers.get('set-cookie'), /^cb_staff=/);
  assert.ok(!/Secure/.test(r.headers.get('set-cookie')));
  assert.equal(r.headers.get('strict-transport-security'), null);
  // Per HTTPS über den vertrauenswürdigen Proxy: __Host-Cookie mit Secure und HSTS
  const https = client(base);
  r = await https('POST', '/api/login', { password: 'admin-geheim-1' }, { 'X-Forwarded-Proto': 'https' });
  assert.match(r.headers.get('set-cookie'), /^__Host-cb_staff=.*; Secure/);
  assert.match(r.headers.get('strict-transport-security'), /max-age=/);
  assert.equal((await https('GET', '/api/admin/events', undefined, { 'X-Forwarded-Proto': 'https' })).status, 200, '__Host-Cookie wird gelesen');
  // PUBLIC_BASE_URL macht den Host öffentlich: kein Team-Zugang darüber
  assert.equal((await https('GET', '/api/admin/events', undefined, { 'X-Forwarded-Host': 'drinks.example.org' })).status, 404);

  // Zweite, geöffnete Veranstaltung über ihren Kurznamen
  r = await staff('POST', `/api/admin/events/${evA.id}/duplicate`, { name: 'Zweite Messe' });
  let evB = r.data.event;
  assert.equal(evB.slug, 'zweite-messe');
  r = await staff('PUT', `/api/admin/events/${evB.id}`, { rev: evB.rev, slug: evA.slug });
  assert.equal(r.data.event.slug, `${evA.slug}-2`, 'Kurzname bleibt eindeutig');
  r = await staff('PUT', `/api/admin/events/${evB.id}`, { rev: r.data.event.rev, slug: 'zweite' });
  evB = r.data.event;
  assert.equal(evB.slug, 'zweite');
  const guest = client(base);
  assert.equal((await guest('GET', '/e/zweite/kiosk')).status, 200);
  assert.equal((await guest('GET', '/e/gibtsnicht/kiosk')).status, 404);
  assert.equal((await guest('GET', '/e/zweite')).headers.get('location'), '/e/zweite/m');
  assert.equal((await guest('GET', '/e/zweite/bar')).status, 302, 'Bar braucht Anmeldung');
  // Entwurf ist für Gäste nicht sichtbar, für das Team schon (Vorschau)
  assert.equal((await guest('GET', '/api/guest/event?event=zweite')).status, 401);
  assert.equal((await staff('GET', '/api/guest/event?event=zweite')).data.event.id, evB.id);
  await staff('POST', `/api/admin/events/${evA.id}/open`, {});
  await staff('POST', `/api/admin/events/${evB.id}/open`, {});
  await staff('POST', `/api/admin/events/${evA.id}/activate`, {});
  // Ohne Kurzname: aktive Veranstaltung; mit Kurzname: die gewählte
  assert.equal((await guest('GET', '/api/guest/event')).data.event.id, evA.id);
  const pubB = (await guest('GET', '/api/guest/event?event=zweite')).data.event;
  assert.equal(pubB.id, evB.id);
  r = await guest('POST', '/api/guest/orders', { eventId: evB.id, itemId: pubB.drinks[0].id, idempotencyKey: 'b-1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal((await guest('GET', '/api/monitor?event=zweite')).data.orders.length, 1);
  assert.equal((await guest('GET', '/api/monitor')).data.orders.length, 0);
  assert.equal((await staff('GET', '/api/bar/state?event=zweite')).data.orders.length, 1);

  // Gleicher Schlüssel, gleichzeitig gesendet: genau eine Bestellung
  const same = await Promise.all([1, 2, 3, 4].map(() => guest('POST', '/api/guest/orders', { eventId: evB.id, itemId: pubB.drinks[0].id, idempotencyKey: 'parallel', channel: 'kiosk' })));
  assert.equal(new Set(same.map((x) => x.data.order.number)).size, 1);
  assert.equal(same.filter((x) => x.status === 201).length, 1);

  // IP-Grenze: X-Forwarded-For zählt nur vom vertrauenswürdigen Proxy (hier: loopback).
  await staff('POST', '/api/bar/accepting', { eventId: evB.id, acceptingOrders: true, mobileOrdering: true });
  const phone = client(base);
  let lastStatus = 0;
  for (let i = 0; i < 21; i++) {
    r = await phone('POST', '/api/guest/orders', { eventId: evB.id, itemId: pubB.drinks[0].id, idempotencyKey: `ip-${i}`, channel: 'mobile', clientId: `c-${i}` }, { 'X-Forwarded-For': '203.0.113.7' });
    lastStatus = r.status;
  }
  assert.equal(lastStatus, 429, 'dieselbe echte IP wird nach 20 Handybestellungen begrenzt');
  r = await phone('POST', '/api/guest/orders', { eventId: evB.id, itemId: pubB.drinks[0].id, idempotencyKey: 'ip-other', channel: 'mobile', clientId: 'c-x' }, { 'X-Forwarded-For': '203.0.113.8' });
  assert.equal(r.status, 201, 'andere IP hinter dem Proxy darf bestellen');
});

test('Ohne TRUST_PROXY lässt sich die IP-Grenze nicht per Header umgehen', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const ev = await require('../server/seed').seedDemoEvent(app.repo);
  ev.status = 'open'; ev.settings.mobileOrdering = true;
  await app.repo.saveEvent(ev);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const phone = client(base);
  let r;
  for (let i = 0; i < 21; i++) {
    r = await phone('POST', '/api/guest/orders', { eventId: ev.id, itemId: ev.drinks[0].id, idempotencyKey: `s-${i}`, channel: 'mobile', clientId: `c-${i}` }, { 'X-Forwarded-For': `198.51.100.${i}`, 'CF-Connecting-IP': `198.51.100.${i}`, 'X-Forwarded-Host': 'drinks.example.org' });
  }
  assert.equal(r.status, 429, 'gefälschte Weiterleitungs-Header werden ignoriert');
});

function localStr(ms) {
  const d = new Date(ms);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

test('Ehrengäste mit Zeitfenster und exklusive Zeitfenster', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const phone = client(base);
  const late = client(base);
  const kiosk = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let { data: { event: ev } } = await staff('GET', `/api/admin/events/${await app.repo.getActiveEventId()}`);
  const now = Date.now();
  const H = 3600 * 1000;
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: {
    mobileOrdering: false, features: { groups: true },
    priorityGroups: [
      grp(),
      grp({ name: 'BAG Digitales und Medien', label: 'Ehrengast', access: 'link', numberPrefix: 'e', window: 'time', from: localStr(now - H), until: localStr(now + H) }),
      grp({ name: 'Später', label: 'Ehrengast', access: 'link', numberPrefix: 'E', window: 'time', from: localStr(now + 2 * H), until: localStr(now + 3 * H) }),
    ],
  } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  const [, bag, spaeter] = ev.settings.priorityGroups;
  assert.match(bag.code, /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
  assert.notEqual(bag.code, spaeter.code);
  assert.equal(bag.numberPrefix, 'E');
  assert.equal(ev.settings.priorityGroups[0].code, '', 'persönliche Gruppe ohne Gruppencode');
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/open`, {})).status, 200);
  const pub = (await phone('GET', '/api/guest/event')).data.event;
  assert.equal(pub.priority.link, true);
  assert.ok(!JSON.stringify(pub).includes(bag.code), 'Gruppencodes nie öffentlich');
  assert.deepEqual(pub.exclusiveWindows, []);

  r = await phone('POST', '/api/guest/group-check', { code: 'falsch-123' });
  assert.equal(r.status, 403);
  r = await phone('POST', '/api/guest/group-check', { code: bag.code.toLowerCase() });
  assert.equal(r.status, 200);
  assert.equal(r.data.group.name, 'BAG Digitales und Medien');
  assert.equal(r.data.group.state, 'active');
  r = await late('POST', '/api/guest/group-check', { code: spaeter.code });
  assert.equal(r.data.group.state, 'before');

  const drink = ev.drinks.find((d) => d.status === 'published');
  const ids = new Map();
  const order = (c, extra) => {
    if (!ids.has(c)) ids.set(c, `c-${Math.random()}`);
    return c('POST', '/api/guest/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: `k-${Math.random()}`, clientId: ids.get(c), ...extra });
  };
  // Im Fenster: Handybestellung trotz „aus“, eigene Nummer, Vorzug
  r = await order(phone, { channel: 'mobile', groupCode: bag.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.number, 'E-001');
  assert.equal(r.data.order.priorityGroup, 'BAG Digitales und Medien');
  // Außerhalb des Fensters: normaler Gast, Handybestellung ist aus
  r = await order(late, { channel: 'mobile', groupCode: spaeter.code });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'mobile_off');
  // Bar sieht die Gruppe und den Vorzug
  const bar = (await staff('GET', '/api/bar/state')).data;
  const o = bar.orders.find((x) => x.number === 'E-001');
  assert.equal(o.priority, true);
  assert.equal(o.priorityGroupName, 'BAG Digitales und Medien');
  assert.equal(o.priorityLabel, 'Ehrengast');
  // Theke kann als Ehrengast bestellen
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'theke-g1', priorityGroupId: spaeter.id });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.number, 'E-002');

  // Exklusives Fenster jetzt: iPad-Gäste abgewiesen, Ehrengäste und Mitglieder dürfen
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { exclusiveWindows: [{ from: localStr(now - H), until: localStr(now + 30 * 60 * 1000) }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Gruppe „exclusive“ hängt das Fenster an
  ev = r.data.event;
  const groups = ev.settings.priorityGroups.map((g) => (g.id === bag.id ? { ...g, exclusive: true } : g));
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { priorityGroups: groups } });
  assert.equal(r.status, 200);
  assert.equal(r.data.event.settings.priorityGroups[1].code, bag.code, 'Code bleibt beim Speichern');
  const pub2 = (await kiosk('GET', '/api/guest/event')).data.event;
  assert.equal(pub2.exclusiveWindows.length, 1, 'überlappende Fenster zusammengefasst');
  assert.match(pub2.exclusiveWindows[0].message, /nur Mitglieder und Ehrengäste/);
  r = await order(kiosk, { channel: 'kiosk' });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'exclusive');
  // „bis“ = Ende des überlappenden Gruppenfensters (now + 1h)
  assert.match(r.data.error, new RegExp(`bis ${localStr(now + H).slice(11)} Uhr`));
  r = await order(phone, { channel: 'mobile', groupCode: bag.code });
  assert.equal(r.status, 409);
  assert.equal(r.data.code, 'limit', 'normales Limit offener Bestellungen gilt weiter');
  const mem = (await staff('POST', '/api/admin/members', { names: ['Mia Mitglied'] })).data.members[0];
  r = await order(late, { channel: 'mobile', memberCode: mem.code });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Theke darf immer
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'theke-normal' });
  assert.equal(r.status, 201);
  const mon = (await kiosk('GET', '/api/monitor')).data.event;
  assert.equal(mon.exclusiveWindows.length, 1);
  // Auswertung und Export
  const stats = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data;
  const st = stats.stats || stats;
  assert.equal(st.byPriorityGroup.find((g) => g.name === 'BAG Digitales und Medien').orders, 1);
  // Duplizieren erzeugt neue Gruppencodes
  r = await staff('POST', `/api/admin/events/${ev.id}/duplicate`, {});
  assert.equal(r.status, 201, JSON.stringify(r.data).slice(0, 200));
  const copy = r.data.event;
  assert.notEqual(copy.settings.priorityGroups[1].code, bag.code);
  assert.equal(copy.settings.priorityGroups.length, 3);
});

test('Bevorzugte Gruppen: Organisationen, Zeitfenster, Migration alter Daten', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  // Alte Daten: settings.members + settings.guestGroups
  {
    const app0 = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
    const ev0 = await require('../server/seed').seedDemoEvent(app0.repo);
    delete ev0.settings.priorityGroups;
    delete ev0.settings.features; // alte Daten kennen keine Grundentscheidungen
    ev0.settings.members = { enabled: true, numberPrefix: 'M', label: 'Mitglied', drinksPerOrder: 2, confirmedOnly: false, allowWhenPaused: true };
    ev0.settings.guestGroups = { numberPrefix: 'E', label: 'Ehrengast', groups: [{ id: 'grp_alt12345', name: 'BAG', code: 'ABCD-EFGH', from: '2030-01-01T18:30', until: '2030-01-01T19:30', active: true, exclusive: true }] };
    ev0.counters.nextMemberSeq = 7;
    await app0.repo.saveEvent(ev0);
    app0.closeStreams();
  }
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let ev = await app.repo.getActiveEvent();
  assert.equal(ev.settings.members, undefined);
  assert.equal(ev.settings.guestGroups, undefined);
  const [m, g] = ev.settings.priorityGroups;
  assert.equal(m.access, 'personal');
  assert.equal(m.drinksPerOrder, 2);
  assert.equal(m.allowWhenPaused, true);
  assert.equal(g.access, 'link');
  assert.equal(g.code, 'ABCD-EFGH');
  assert.equal(g.window, 'time');
  assert.equal(g.exclusive, true);
  assert.equal(ev.counters.prio_M, 7, 'Nummern laufen weiter');

  const staff = client(base);
  const phone = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  const now = Date.now();
  const H = 3600e3;
  // Zwei Gruppen mit persönlichem Code: netzbegrünung ganze Veranstaltung, verdigado nur später
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { mobileOrdering: false, features: { groups: true }, priorityGroups: [
    grp({ name: 'netzbegrünung Mitglieder', organizations: ['netzbegrünung e.V.'] }),
    grp({ name: 'verdigado Mitglieder', label: 'Genoss*in', numberPrefix: 'V', organizations: ['verdigado eG'], window: 'time', from: localStr(now + H), until: localStr(now + 2 * H) }),
    grp({ name: 'Gäste-Link', label: 'Ehrengast', access: 'link', numberPrefix: 'E', maxDrinksPerEvent: 1 }),
  ] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  const link = ev.settings.priorityGroups[2];
  await staff('POST', `/api/admin/events/${ev.id}/open`, {});
  r = await staff('POST', '/api/admin/members/import', { csv: 'Name;Organisation;Mitgliedsnummer\nNina Netz;netzbegrünung e.V.;1\nVera Verdi;verdigado eG;1\nOtto Ohne;Andere Org;1\n', eventId: ev.id });
  const people = (await staff('GET', '/api/admin/members')).data.members;
  const code = (n) => people.find((p) => p.name === n).code;
  r = await phone('POST', '/api/guest/member-check', { code: code('Nina Netz') });
  assert.equal(r.data.group.name, 'netzbegrünung Mitglieder');
  assert.equal(r.data.group.state, 'active');
  r = await phone('POST', '/api/guest/member-check', { code: code('Vera Verdi') });
  assert.equal(r.data.group.state, 'before');
  r = await phone('POST', '/api/guest/member-check', { code: code('Otto Ohne') });
  assert.equal(r.data.code, 'member_no_group');
  const drink = ev.drinks.find((d) => d.status === 'published');
  const order = (extra, cid) => phone('POST', '/api/guest/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: `k-${Math.random()}`, channel: 'mobile', clientId: cid, ...extra });
  r = await order({ memberCode: code('Nina Netz') }, 'c1');
  assert.equal(r.data.order.number, 'M-007');
  assert.equal(r.data.order.priorityLabel, 'Mitglied');
  // Vera vor ihrem Fenster: normale Gästin, Handybestellung ist aus
  r = await order({ memberCode: code('Vera Verdi') }, 'c2');
  assert.equal(r.data.code, 'mobile_off');
  // Theke darf Vera trotzdem bevorzugt eintragen
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'th1', memberCode: code('Vera Verdi') });
  assert.equal(r.data.order.number, 'V-001');
  assert.equal(r.data.order.memberOrg, 'verdigado eG');
  // Gruppenlink mit Höchstzahl pro Handy
  r = await phone('POST', '/api/guest/group-check', { code: link.code, clientId: 'c3' });
  assert.equal(r.data.group.left, 1);
  r = await order({ groupCode: link.code }, 'c3');
  assert.equal(r.data.order.number, 'E-001');
  const oid = (await app.repo.listOrders({ eventId: ev.id })).find((o) => o.number === 'E-001').id;
  await staff('POST', `/api/bar/orders/${oid}/status`, { status: 'ready' });
  await staff('POST', `/api/bar/orders/${oid}/status`, { status: 'picked_up' });
  r = await order({ groupCode: link.code }, 'c3');
  assert.equal(r.data.code, 'member_quota');
});

test('Einfacher Ablauf: Fertig/Ausgegeben bzw. direkt Ausgegeben', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let ev = (await staff('GET', `/api/admin/events/${await app.repo.getActiveEventId()}`)).data.event;
  assert.equal((await staff('GET', '/api/bar/state')).data.event.workflow, 'full');
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { workflow: 'quatsch' } });
  assert.equal(r.data.event.settings.workflow, 'full');
  ev = r.data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { workflow: 'direct' } });
  assert.equal(r.data.event.settings.workflow, 'direct');
  assert.equal((await staff('GET', '/api/bar/state')).data.event.workflow, 'direct');
  const drink = ev.drinks.find((d) => d.status === 'published');
  r = await staff('POST', '/api/bar/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'w1' });
  r = await staff('POST', `/api/bar/orders/${r.data.order.id}/status`, { status: 'picked_up' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.ok(r.data.order.readyAt && r.data.order.pickedUpAt);
});

test('Snacks und Bezahlung vorbereitet: Preis statt Sponsor, Zahlsperre, Bestand bei Storno', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const seeded = await require('../server/seed').seedDemoEvent(app.repo);
  // altes Format: price/station → priceCents/stationId
  seeded.drinks[0].price = 2.5; delete seeded.drinks[0].priceCents; seeded.drinks[0].station = 'bar'; delete seeded.drinks[0].stationId;
  delete seeded.settings.stations;
  await app.repo.saveEvent(seeded);
  app.closeStreams();
  const app2 = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  await new Promise((r) => app2.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app2.server.address().port}`;
  t.after(() => { app2.closeStreams(); app2.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  let ev = await app2.repo.getActiveEvent();
  assert.equal(ev.drinks[0].priceCents, 250);
  assert.equal(ev.drinks[0].stationId, 'bar');
  assert.deepEqual(ev.settings.stations, [{ id: 'bar', name: 'Bar' }]);
  assert.equal(ev.settings.payment.mode, 'none');
  const staff = client(base);
  const guest = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  const org = ev.organizations[0];
  // Snack mit Preis, ohne Sponsor; Getränk mit Bestand 2
  const snack = { id: 'drk_snack0001', name: 'Brezel', categoryId: ev.categories[0].id, shortDescription: 'Laugenbrezel', ingredients: ['Mehl'], status: 'published', kind: 'snack', priceCents: '350', vatRate: 7, sellerOrgId: null, stationId: 'theke', sponsorOrgIds: [], allergenCodes: ['gluten', 'quatsch'], recipe: {} };
  const drinks = ev.drinks.map((d, i) => (i === 1 ? { ...d, priceCents: null } : i === 0 ? { ...d, priceCents: null } : d)).concat([snack]);
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, drinks, settings: { features: { paid: true, stations: true }, stations: [{ id: 'bar', name: 'Bar' }, { id: 'theke', name: 'Snacktheke' }] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  const sn = ev.drinks.find((d) => d.id === 'drk_snack0001');
  assert.equal(sn.priceCents, 350);
  assert.deepEqual(sn.allergenCodes, ['gluten']);
  const msgs = ev.issues.map((i) => i.path);
  assert.ok(msgs.includes('drinks.drk_snack0001.sellerOrgId'), 'Verkäufer fehlt');
  assert.ok(msgs.includes('settings.payment.mode'), 'Bezahlung aus trotz Preis');
  assert.ok(!msgs.includes('drinks.drk_snack0001.sponsorOrgIds'), 'Preis ersetzt Sponsor');
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, drinks: ev.drinks.map((d) => (d.id === sn.id ? { ...d, sellerOrgId: org.id } : d)), settings: { payment: { mode: 'manual', timing: 'at_pickup' }, maxItemsPerOrder: 3 } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  assert.ok(!ev.issues.some((i) => i.severity !== 'warning' && /Brezel|Bezahlung/.test(i.message)), JSON.stringify(ev.issues));
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/open`, {})).status, 200);
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  const pubSnack = pub.drinks.find((d) => d.id === sn.id);
  assert.match(pubSnack.priceText, /^3,50\s€$/);
  assert.deepEqual(pubSnack.sponsors, []);
  // Bestellung Snack + Drink: Summe offen
  const drink = ev.drinks[1];
  await staff('PATCH', `/api/bar/drinks/${drink.id}`, { stock: 2 });
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [sn.id, drink.id], idempotencyKey: 'p1', channel: 'kiosk' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  assert.equal(r.data.order.payment.status, 'open');
  assert.equal(r.data.order.payment.amountCents, 350);
  const o = await app2.repo.findOrderByKey('p1');
  assert.equal(o.lines[0].unitPriceCents, 350);
  assert.equal(o.lines[0].sellerOrgId, org.id);
  assert.equal(o.lines[0].stationId, 'theke');
  assert.match(o.lines[0].sponsorText, /· 3,50\s€/); // Preiszeile statt Sponsortext
  // Bestand: 2 → 1
  assert.equal((await app2.repo.getEvent(ev.id)).drinks[1].stock, 1);
  // Zahlsperre: ausgeben erst nach Bezahlung
  await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'ready' });
  r = await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'picked_up' });
  assert.equal(r.data.code, 'payment_open');
  r = await staff('POST', `/api/bar/orders/${o.id}/payment`, { status: 'paid', station: 'Kasse 1' });
  assert.equal(r.data.order.payment.status, 'paid');
  r = await staff('POST', `/api/bar/orders/${o.id}/status`, { status: 'picked_up' });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  // Storno gibt Bestand zurück, Rücknahme zieht wieder ab
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: drink.id, idempotencyKey: 'p2', channel: 'kiosk' });
  assert.equal((await app2.repo.getEvent(ev.id)).drinks[1].stock, 0);
  await staff('POST', `/api/bar/orders/${r.data.order.id}/status`, { status: 'cancelled', reason: 'Test' });
  assert.equal((await app2.repo.getEvent(ev.id)).drinks[1].stock, 1);
  await staff('POST', `/api/bar/orders/${r.data.order.id}/status`, { status: 'new' });
  assert.equal((await app2.repo.getEvent(ev.id)).drinks[1].stock, 0);
  // Höchstzahl pro Bestellung
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [sn.id, sn.id, sn.id, sn.id], idempotencyKey: 'p3', channel: 'kiosk' });
  assert.equal(r.data.code, 'too_many');
  // Auswertung und CSV
  const st = (await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats;
  assert.equal(st.byKind.snack, 1);
  assert.equal(st.revenueBySeller[0].paidCents, 350);
  const csv = (await staff('GET', `/api/admin/events/${ev.id}/orders.csv`)).data;
  assert.ok(csv.includes('Zahlstatus') && /"3,50";paid;Karte \(anderes Gerät\);/.test(csv), csv.split('\r\n').slice(0, 3).join('\n'));
  // Positionen über mehrere Stationen: Bestellstatus wird abgeleitet
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemIds: [sn.id], idempotencyKey: 'p4', channel: 'kiosk' });
  const o4 = await app2.repo.findOrderByKey('p4');
  r = await staff('POST', `/api/bar/orders/${o4.id}/lines/${o4.lines[0].lineId}/status`, { status: 'ready' });
  assert.equal(r.data.order.status, 'ready');  // Grundentscheidung „Alles kostenlos“: der Snack hätte keinen Sponsor → bei geöffneter Veranstaltung abgelehnt
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { features: { paid: false, stations: true } } });
  assert.equal(r.status, 422);
  assert.ok(r.data.issues.some((i) => i.path === `drinks.${sn.id}.sponsorOrgIds`), 'ohne Preis braucht der Snack einen Sponsor');
  // Nur eine Station: alles läuft über die erste, Stationen und Bezahlart bleiben gespeichert
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { features: { paid: true, stations: false } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.event.settings.stations.length, 2);
  assert.equal(r.data.event.settings.payment.mode, 'manual');
  const barState = (await staff('GET', '/api/bar/state')).data.event;
  assert.equal(barState.stations.length, 1);
  assert.equal(barState.drinks.find((d) => d.id === sn.id).stationId, 'bar');
  assert.equal(barState.drinks.find((d) => d.id === sn.id).priceCents, 350);
});

test('Datenschutz: Aufbewahrungsfrist, Löschen jetzt, Hinweis für Gäste', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const seeded = await require('../server/seed').seedDemoEvent(app.repo);
  seeded.status = 'open'; seeded.settings.mobileOrdering = true; await app.repo.saveEvent(seeded); await app.repo.setActiveEventId(seeded.id);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  const guest = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  // Hinweis mit Standardtext und Frist 30 Tage
  const pub = (await guest('GET', '/api/guest/event')).data.event;
  assert.match(pub.privacyText, /30 Tage/);
  assert.match(pub.privacyText, /Verantwortlich: verdigado/);
  let ev = (await staff('GET', `/api/admin/events/${seeded.id}`)).data.event;
  assert.equal(ev.settings.privacy.retentionDays, 30);
  assert.equal(ev.purgeDueAt, null);
  // Eigener Text und Frist
  let r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { privacy: { retentionDays: 7, text: 'Wir löschen nach {tage} Tagen. {gastgeber}' } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.match((await guest('GET', '/api/guest/event')).data.event.privacyText, /^Wir löschen nach 7 Tagen\. verdigado/);
  // Bestellung mit Rufnamen und Kennung
  r = await guest('POST', '/api/guest/orders', { eventId: ev.id, itemId: ev.drinks[0].id, callName: 'Kim', clientId: 'phone-123', idempotencyKey: 'dsg1', channel: 'mobile' });
  assert.equal(r.status, 201, JSON.stringify(r.data));
  // Geöffnet: Löschen jetzt nicht erlaubt
  assert.equal((await staff('POST', `/api/admin/events/${ev.id}/purge-personal`)).data.code, 'event_open');
  await staff('POST', `/api/admin/events/${ev.id}/close`);
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  assert.ok(ev.purgeDueAt && Date.parse(ev.purgeDueAt) - Date.parse(ev.closedAt) === 7 * 86400000);
  assert.equal(ev.personalOrderCount, 1);
  // Frist noch nicht abgelaufen: nichts passiert
  assert.equal(await app.runRetention(Date.now()), 0);
  assert.equal((await app.repo.listOrders({ eventId: ev.id }))[0].callName, 'Kim');
  // Nach Ablauf: Rufname, Kennung und Schlüssel weg, Zählung bleibt
  assert.equal(await app.runRetention(Date.now() + 8 * 86400000), 1);
  const o = (await app.repo.listOrders({ eventId: ev.id }))[0];
  assert.equal(o.callName, '');
  assert.equal(o.clientId, null);
  assert.equal(o.idempotencyKey, null);
  assert.ok(o.personalDataPurgedAt);
  assert.equal(o.lines.length, 1);
  assert.equal((await staff('GET', `/api/admin/events/${ev.id}/stats`)).data.stats.totalOrders, 1);
  assert.equal(await app.runRetention(Date.now() + 9 * 86400000), 0, 'nur einmal');
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  assert.equal(ev.personalDataPurgeReason, 'retention');
  assert.equal(ev.personalOrderCount, 0);
  // Manuell: Knopf in der Administration
  r = await staff('POST', `/api/admin/events/${ev.id}/purge-personal`);
  assert.equal(r.status, 200);
  assert.equal(r.data.event.personalDataPurgeReason, 'manual');
  // Ungültige Frist wird beim Speichern begrenzt
  ev = r.data.event;
  await staff('POST', `/api/admin/events/${ev.id}/reopen-draft`);
  ev = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
  r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, settings: { privacy: { retentionDays: 9999 } } });
  assert.equal(r.data.event.settings.privacy.retentionDays, 365);
});

test('Grenzen: Anfragegröße, Live-Verbindungen je IP, Ratenbegrenzung', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const { loadConfig } = require('../server/config');
  assert.throws(() => loadConfig({ argv: [], env: { MAX_SSE_PER_IP: 'viele' } }), /MAX_SSE_PER_IP/);
  const config = loadConfig({ argv: [], env: { MAX_JSON_KB: '16', MAX_SSE_PER_IP: '2', MAX_UPLOAD_MB: '1', RATE_LIMIT_FACTOR: '0.2' }, overrides: { data: dir, port: 0 } });
  config.adminPassword = 'admin-geheim-1';
  config.barPassword = 'bar-geheim-22';
  const app = await createApp({ config, log: () => {} });
  await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  // Zu große Anfrage
  const r = await client(base)('POST', '/api/login', { password: 'x'.repeat(20 * 1024) });
  assert.equal(r.status, 413);
  assert.equal(r.data.code, 'too_large');
  // Ratenbegrenzung mit Faktor 0.2: Login 10 → 2 Versuche (der zu große zählte schon mit)
  const c = client(base);
  assert.equal((await c('POST', '/api/login', { password: 'falsch-falsch' })).status, 401);
  assert.equal((await c('POST', '/api/login', { password: 'falsch-falsch' })).status, 429);
  // Upload über der Grenze
  const staffCfg = loadConfig({ argv: [], env: {}, overrides: { data: dir, port: 0 } });
  assert.ok(staffCfg.limits.uploadBytes > config.limits.uploadBytes);
  // Live-Verbindungen: höchstens 2 je IP
  const ctrls = [];
  const open = async () => {
    const ac = new AbortController(); ctrls.push(ac);
    const res = await fetch(`${base}/api/stream`, { signal: ac.signal });
    return res.status;
  };
  assert.equal(await open(), 200);
  assert.equal(await open(), 200);
  assert.equal(await open(), 429);
  for (const ac of ctrls) ac.abort();
});

test('CocktailBerry: Rezeptzeilen speichern und exportieren', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-'));
  const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {} });
  const seeded = await require('../server/seed').seedDemoEvent(app.repo);
  await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${app.server.address().port}`;
  t.after(() => { app.closeStreams(); app.server.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const staff = client(base);
  await staff('POST', '/api/login', { password: 'admin-geheim-1' });
  let ev = (await staff('GET', `/api/admin/events/${seeded.id}`)).data.event;
  assert.equal(ev.settings.features.cocktailberry, false);
  const drinks = ev.drinks.map((d, i) => (i === 0 ? { ...d, recipe: { ...d.recipe, items: [{ name: ' Gin ', amountMl: '40', alcohol: 140, hand: 0 }, { name: '', amountMl: 5 }] } } : d));
  const r = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: ev.rev, drinks, settings: { features: { ...ev.settings.features, cocktailberry: true } } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  ev = r.data.event;
  assert.equal(ev.settings.features.cocktailberry, true);
  assert.deepEqual(ev.drinks[0].recipe.items, [{ name: 'Gin', amountMl: 40, alcohol: 100, hand: false }], 'bereinigt und begrenzt');
  const ex = await staff('GET', `/api/admin/events/${ev.id}/cocktailberry.json`);
  assert.equal(ex.status, 200);
  assert.match(ex.headers.get('content-disposition'), /cocktailberry-/);
  assert.equal(ex.data.cocktails.length, 1);
  assert.equal(ex.data.cocktails[0].name, ev.drinks[0].name);
  assert.equal((await client(base)('GET', `/api/admin/events/${ev.id}/cocktailberry.json`)).status, 401);
});
