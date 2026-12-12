'use strict';
// Vertrag der Speicherschicht. Eine künftige Datenbank-Umsetzung muss dieselben Tests bestehen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepository } = require('../server/repository');
const D = require('../server/domain');

for (const KIND of ['json', 'sqlite']) {
function freshRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  return { repo: createRepository({ storage: KIND, dataDir: dir }), dir };
}

test(`Speicherschicht (${KIND}): Veranstaltungen, Kopien, Kurznamen`, async () => {
  const { repo, dir } = freshRepo();
  const ev = D.emptyEvent('Messe A');
  ev.slug = 'messe-a';
  await repo.insertEvent(ev);
  const got = await repo.getEvent(ev.id);
  got.name = 'geändert, aber nicht gespeichert';
  assert.equal((await repo.getEvent(ev.id)).name, 'Messe A', 'Rückgaben sind Kopien');
  got.name = 'Messe B';
  await repo.saveEvent(got);
  assert.equal((await repo.getEventBySlug('messe-a')).name, 'Messe B');
  await repo.setActiveEventId(ev.id);
  assert.equal((await repo.getActiveEvent()).id, ev.id);
  assert.equal(await repo.nextSequence(ev.id, 'nextOrderSeq'), 1);
  assert.equal(await repo.nextSequence(ev.id, 'nextOrderSeq'), 2);
  await repo.resetSequence(ev.id, 'nextOrderSeq');
  assert.equal(await repo.nextSequence(ev.id, 'nextOrderSeq'), 1);
  await assert.rejects(() => repo.saveEvent({ id: 'gibtsnicht' }));
  await repo.deleteEvent(ev.id);
  assert.equal(await repo.getActiveEventId(), null);
  fs.rmSync(dir, { recursive: true, force: true });
});

test(`Speicherschicht (${KIND}): Produktkatalog`, async () => {
  const { repo, dir } = freshRepo();
  assert.deepEqual(await repo.listCatalog(), []);
  await repo.putCatalogEntry({ id: 'prd_1', type: 'product', name: 'Mojito', rev: 1 });
  await repo.putCatalogEntries([{ id: 'ing_1', type: 'ingredient', name: 'Rum', packSizeMl: 700, packPriceCents: 1400 }, { id: 'prd_1', type: 'product', name: 'Mojito', rev: 2 }]);
  const list = await repo.listCatalog();
  assert.deepEqual(list.map((x) => [x.id, x.rev || null]), [['prd_1', 2], ['ing_1', null]]);
  list[0].name = 'nicht gespeichert';
  assert.equal((await repo.listCatalog())[0].name, 'Mojito', 'Rückgaben sind Kopien');
  await repo.deleteCatalogEntries(['ing_1', 'gibtsnicht']);
  assert.deepEqual((await repo.listCatalog()).map((x) => x.id), ['prd_1']);
  fs.rmSync(dir, { recursive: true, force: true });
});

test(`Speicherschicht (${KIND}): Bestellungen, Filter, Idempotenz, Sperre`, async () => {
  const { repo, dir } = freshRepo();
  // Bestellungen gehören über ihre Veranstaltung zu einem Mandanten
  await repo.insertEvent({ ...D.emptyEvent('E1'), id: 'e1' });
  await repo.insertEvent({ ...D.emptyEvent('E2'), id: 'e2' });
  const o = (id, extra) => ({ id, eventId: 'e1', idempotencyKey: `k-${id}`, status: 'new', test: false, lines: [], ...extra });
  await repo.insertOrder(o('a'));
  await repo.insertOrder(o('b', { status: 'ready', memberId: 'm1' }));
  await repo.insertOrder(o('c', { test: true, clientId: 'phone' }));
  await repo.insertOrder(o('d', { eventId: 'e2' }));
  assert.equal((await repo.findOrderByKey('k-a')).id, 'a');
  assert.equal(await repo.findOrderByKey('k-a', 'e2'), null);
  assert.equal((await repo.listOrders({ eventId: 'e1' })).length, 3);
  assert.equal((await repo.listOrders({ eventId: 'e1', test: false })).length, 2);
  assert.deepEqual((await repo.listOrders({ statuses: ['ready'] })).map((x) => x.id), ['b']);
  assert.deepEqual((await repo.listOrders({ memberId: 'm1' })).map((x) => x.id), ['b']);
  assert.deepEqual((await repo.listOrders({ clientId: 'phone' })).map((x) => x.id), ['c']);
  const b = await repo.getOrder('b');
  b.status = 'picked_up';
  await repo.updateOrder(b);
  assert.equal((await repo.getOrder('b')).status, 'picked_up');
  assert.equal(await repo.deleteOrders({ eventId: 'e1', test: true }), 1);
  // withLock: Abfolgen laufen nacheinander, auch wenn sie warten
  const seen = [];
  await Promise.all([1, 2, 3].map((n) => repo.withLock(async () => {
    seen.push(`start${n}`);
    await new Promise((r) => setTimeout(r, 5));
    seen.push(`ende${n}`);
  })));
  assert.deepEqual(seen, ['start1', 'ende1', 'start2', 'ende2', 'start3', 'ende3']);
  // Ein Fehler in einer Abfolge blockiert die nächste nicht
  await assert.rejects(() => repo.withLock(async () => { throw new Error('x'); }));
  assert.equal(await repo.withLock(async () => 42), 42);
  fs.rmSync(dir, { recursive: true, force: true });
});

test(`Speicherschicht (${KIND}): Sitzungen, Konfiguration, Mitglieder, Klicks, Dauerhaftigkeit`, async () => {
  const { repo, dir } = freshRepo();
  await repo.putSession('t1', { role: 'bar', expiresAt: '2999-01-01T00:00:00Z' });
  await repo.putSession('t2', { role: 'admin', expiresAt: '2000-01-01T00:00:00Z' });
  await repo.putSession('t3', { role: 'bar', expiresAt: '2999-01-01T00:00:00Z' });
  assert.equal(await repo.deleteSessions({ expired: true }), 1);
  assert.equal(await repo.deleteSessions({ role: 'bar', exceptToken: 't1' }), 1);
  assert.equal((await repo.getSession('t1')).role, 'bar');
  await repo.updateConfig({ a: 1, b: 2 });
  await repo.updateConfig({ b: undefined });
  assert.deepEqual(await repo.getConfig(), { a: 1 });
  await repo.insertMembers([{ id: 'm1', name: 'Anna', code: 'AAAA-BBBB' }]);
  await repo.insertOrder({ id: 'o1', eventId: 'e', memberId: 'm1', memberName: 'Anna', lines: [] });
  await repo.deleteMember('m1');
  assert.equal((await repo.getOrder('o1')).memberName, null);
  await repo.countClick('offer', 'e', 'x');
  await repo.countClick('offer', 'e', 'x');
  await repo.countClick('donation', 'e', 'y');
  assert.deepEqual(await repo.getClicks('offer', 'e'), { x: 2 });
  // Neu laden aus der Datei
  const again = createRepository({ storage: KIND, dataDir: dir });
  assert.deepEqual(await again.getClicks('donation', 'e'), { y: 1 });
  assert.equal((await again.getSession('t1')).role, 'bar');
  assert.throws(() => createRepository({ storage: 'postgres', dataDir: dir }), /Unbekannte Speicherart/);
  fs.rmSync(dir, { recursive: true, force: true });
});
}

test('Speicherschicht: Mandanten und Umstellung des Speicherformats', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  // Altes Format (Schema 1) ohne tenantId, mit einer Mediendatei
  fs.mkdirSync(path.join(dir, 'media'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'media', 'logo.png'), 'x');
  const old = { schemaVersion: 1, activeEventId: 'e1', events: [{ ...D.emptyEvent('Alt'), id: 'e1', slug: 'alt' }], orders: [{ id: 'o1', eventId: 'e1', lines: [] }], sessions: { t1: { role: 'admin', expiresAt: '2999-01-01T00:00:00Z' } }, members: [{ id: 'm1', name: 'Anna' }], config: {} };
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(old));
  const repo = createRepository({ storage: 'json', dataDir: dir });
  const raw = JSON.parse(fs.readFileSync(path.join(dir, 'db.json'), 'utf8'));
  assert.equal(raw.schemaVersion, 2);
  assert.equal(raw.events[0].tenantId, 'local');
  assert.equal(raw.members[0].tenantId, 'local');
  assert.equal(raw.sessions.t1.tenantId, 'local');
  assert.deepEqual(raw.media.map((m) => [m.name, m.tenantId]), [['logo.png', 'local']]);
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('db-vor-schema-2-')), 'Sicherung vor der Umstellung');
  assert.equal((await repo.getEvent('e1')).name, 'Alt');
  // Neue Einträge bekommen den Mandanten
  await repo.putSession('t2', { role: 'bar', expiresAt: '2999-01-01T00:00:00Z' });
  await repo.addMedia('bild.jpg');
  assert.equal((await repo.listMedia()).length, 2);
  // Ein anderer Mandant sieht nichts davon
  const other = createRepository({ storage: 'json', dataDir: dir, tenantId: 'verein-b' });
  assert.deepEqual(await other.listEvents(), []);
  assert.equal(await other.getEvent('e1'), null);
  assert.equal(await other.getSession('t1'), null);
  assert.deepEqual(await other.listMembers(), []);
  assert.deepEqual(await other.listOrders({}), []);
  assert.deepEqual(await other.listMedia(), []);
  await other.insertEvent({ ...D.emptyEvent('B'), id: 'eb' });
  assert.equal((await repo.listEvents()).length, 1, 'Mandant local sieht B nicht');
  // Neuere Datei als das Programm: Abbruch statt Datenverlust
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  fs.writeFileSync(path.join(dir2, 'db.json'), JSON.stringify({ schemaVersion: 99, events: [] }));
  assert.throws(() => createRepository({ storage: 'json', dataDir: dir2 }), /neueren Programmversion/);
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir2, { recursive: true, force: true });
});

test('SQLite: übernimmt db.json einmalig, mit Sicherung, und bleibt beim Neustart erhalten', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  const old = { schemaVersion: 1, activeEventId: 'e1', events: [{ ...D.emptyEvent('Alt'), id: 'e1', slug: 'alt', counters: { nextOrderSeq: 7 } }],
    orders: [{ id: 'o1', eventId: 'e1', status: 'new', idempotencyKey: 'k1', clientId: 'c1', lines: [] }, { id: 'o2', eventId: 'e1', status: 'done', test: true, lines: [] }],
    sessions: { t1: { role: 'admin', expiresAt: '2999-01-01T00:00:00Z' } }, members: [{ id: 'm1', name: 'Anna' }], config: { secret: 'x' },
    offerClicks: { e1: { of1: 3 } }, donationClicks: {} };
  fs.writeFileSync(path.join(dir, 'db.json'), JSON.stringify(old));
  let repo = createRepository({ storage: 'auto', dataDir: dir });
  assert.equal(repo.kind, 'sqlite');
  assert.ok(repo.importedFrom);
  assert.ok(!fs.existsSync(path.join(dir, 'db.json')), 'db.json ist umbenannt');
  assert.ok(fs.readdirSync(dir).some((f) => f.startsWith('db.json.uebernommen-')));
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => f.startsWith('db-vor-sqlite-')));
  assert.equal(await repo.getActiveEventId(), 'e1');
  assert.equal((await repo.getEventBySlug('alt')).tenantId, 'local');
  assert.equal(await repo.nextSequence('e1', 'nextOrderSeq'), 7);
  assert.equal((await repo.findOrderByKey('k1', 'e1')).id, 'o1');
  assert.deepEqual((await repo.listOrders({ test: true })).map((o) => o.id), ['o2']);
  assert.deepEqual((await repo.listOrders({ clientId: 'c1', statuses: ['new'] })).map((o) => o.id), ['o1']);
  assert.equal((await repo.getSession('t1')).role, 'admin');
  assert.equal((await repo.listMembers())[0].name, 'Anna');
  assert.deepEqual(await repo.getConfig(), { secret: 'x' });
  assert.deepEqual(await repo.getClicks('offer', 'e1'), { of1: 3 });
  await repo.insertOrder({ id: 'o3', eventId: 'e1', status: 'new', lines: [] });
  repo.close();
  // Neustart: liest die Datenbank, übernimmt nichts erneut
  repo = createRepository({ storage: 'auto', dataDir: dir });
  assert.equal(repo.importedFrom, null);
  assert.equal((await repo.listOrders({ eventId: 'e1' })).length, 3);
  assert.equal(await repo.nextSequence('e1', 'nextOrderSeq'), 8);
  // Sicherungskopie ist eine vollständige, lesbare Datenbank
  const backup = repo.backupNow('test-kopie.sqlite');
  repo.close();
  const { DatabaseSync } = require('node:sqlite');
  const copy = new DatabaseSync(backup, { readOnly: true });
  assert.equal(copy.prepare('SELECT COUNT(*) AS n FROM orders').get().n, 3);
  copy.close();
  // Zurück auf JSON würde leer starten: Abbruch mit Hinweis
  assert.throws(() => createRepository({ storage: 'json', dataDir: dir }), /bereits in .*db\.sqlite/);
  // Neuere Datenbank als das Programm: Abbruch
  const db = new DatabaseSync(path.join(dir, 'db.sqlite'));
  db.prepare("UPDATE meta SET value = '99' WHERE key = 'schemaVersion'").run();
  db.close();
  assert.throws(() => createRepository({ storage: 'sqlite', dataDir: dir }), /neueren Programmversion/);
  fs.rmSync(dir, { recursive: true, force: true });
});

test('Ratenbegrenzung: Schnittstelle', () => {
  const { createRateLimiter } = require('../server/ratelimit');
  const l = createRateLimiter();
  assert.equal(l.hit('a', 2, 1000, 0), true);
  assert.equal(l.hit('a', 2, 1000, 10), true);
  assert.equal(l.hit('a', 2, 1000, 20), false);
  assert.equal(l.hit('a', 2, 1000, 1500), true, 'nach dem Zeitfenster wieder frei');
  l.sweep(10_000);
  assert.equal(l.size(), 0, 'alte Schlüssel werden aufgeräumt');
  l.close();
  assert.throws(() => createRateLimiter({ kind: 'redis' }), /Unbekannte Ratenbegrenzung/);
});

test('SQLite: Reihenfolge bleibt nach Änderungen wie bei JSON', async () => {
  for (const KIND of ['json', 'sqlite']) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
    const repo = createRepository({ storage: KIND, dataDir: dir });
    await repo.insertEvent({ ...D.emptyEvent('A'), id: 'e' });
    for (const id of ['o1', 'o2', 'o3']) await repo.insertOrder({ id, eventId: 'e', status: 'new', lines: [] });
    await repo.updateOrder({ id: 'o1', eventId: 'e', status: 'done', lines: [] });
    await repo.updateOrders([{ id: 'o2', eventId: 'e', status: 'done', lines: [] }]);
    assert.deepEqual((await repo.listOrders({ eventId: 'e' })).map((o) => o.id), ['o1', 'o2', 'o3'], KIND);
    if (repo.close) repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SQLite: Lesehilfen v_rezepte und v_bestellpositionen', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  const repo = createRepository({ storage: 'sqlite', dataDir: dir });
  const ev = { ...D.emptyEvent('Messe'), id: 'e1' };
  ev.drinks = [{ ...D.emptyDrink(), id: 'd1', name: 'Gartenfizz', recipe: { items: [{ name: 'Gin', amountMl: 40, alcohol: 40, hand: false }, { name: 'Basilikum', amountMl: 0, alcohol: 0, hand: true }] } }];
  await repo.insertEvent(ev);
  await repo.insertOrder({ id: 'o1', eventId: 'e1', number: 'A-001', status: 'new', channel: 'kiosk', callName: 'Anna', lines: [{ itemId: 'd1', name: 'Gartenfizz', status: 'new' }] });
  const rows = repo.db.prepare('SELECT drink, reihenfolge, zutat, menge_ml, von_hand FROM v_rezepte ORDER BY reihenfolge').all().map((r) => ({ ...r }));
  assert.deepEqual(rows, [{ drink: 'Gartenfizz', reihenfolge: 1, zutat: 'Gin', menge_ml: 40, von_hand: 0 }, { drink: 'Gartenfizz', reihenfolge: 2, zutat: 'Basilikum', menge_ml: 0, von_hand: 1 }]);
  const pos = repo.db.prepare('SELECT * FROM v_bestellpositionen').all();
  assert.equal(pos.length, 1);
  assert.equal(pos[0].artikel, 'Gartenfizz');
  assert.ok(!('callName' in pos[0]) && !Object.values(pos[0]).includes('Anna'), 'keine Rufnamen in der Lesehilfe');
  repo.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

test('SQLite: Daten landen in db.sqlite, nicht nur im Schreibpuffer', async () => {
  const { DatabaseSync } = require('node:sqlite');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  const repo = createRepository({ storage: 'sqlite', dataDir: dir });
  await repo.insertEvent({ ...D.emptyEvent('Puffer'), id: 'e' });
  await repo.insertOrder({ id: 'o1', eventId: 'e', status: 'new', lines: [] });
  assert.equal(repo.checkpoint(), true);
  const wal = path.join(dir, 'db.sqlite-wal');
  assert.equal(fs.existsSync(wal) ? fs.statSync(wal).size : 0, 0, 'Schreibpuffer ist nach dem Übertragen leer');
  // Nur db.sqlite kopieren (ohne -wal): die Kopie enthält trotzdem alles
  const copy = path.join(dir, 'kopie.sqlite');
  fs.copyFileSync(path.join(dir, 'db.sqlite'), copy);
  const db = new DatabaseSync(copy);
  assert.equal(db.prepare('SELECT count(*) AS n FROM orders').get().n, 1);
  db.close();
  // Beim Schließen wird ebenfalls übertragen
  await repo.insertOrder({ id: 'o2', eventId: 'e', status: 'new', lines: [] });
  repo.close();
  assert.equal(fs.existsSync(wal) ? fs.statSync(wal).size : 0, 0);
  fs.rmSync(dir, { recursive: true, force: true });
});
