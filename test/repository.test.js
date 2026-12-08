'use strict';
// Vertrag der Speicherschicht. Eine künftige Datenbank-Umsetzung muss dieselben Tests bestehen.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createRepository } = require('../server/repository');
const D = require('../server/domain');

function freshRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-repo-'));
  return { repo: createRepository({ storage: 'json', dataDir: dir }), dir };
}

test('Speicherschicht: Veranstaltungen, Kopien, Kurznamen', async () => {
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

test('Speicherschicht: Bestellungen, Filter, Idempotenz, Sperre', async () => {
  const { repo, dir } = freshRepo();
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

test('Speicherschicht: Sitzungen, Konfiguration, Mitglieder, Klicks, Dauerhaftigkeit', async () => {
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
  const again = createRepository({ storage: 'json', dataDir: dir });
  assert.deepEqual(await again.getClicks('donation', 'e'), { y: 1 });
  assert.equal((await again.getSession('t1')).role, 'bar');
  assert.throws(() => createRepository({ storage: 'postgres', dataDir: dir }), /Unbekannte Speicherart/);
  fs.rmSync(dir, { recursive: true, force: true });
});
