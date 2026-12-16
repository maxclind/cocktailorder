'use strict';
// Rückmelde-Knopf: nur mit Grundentscheidung, Stelle wird mitgespeichert, Liste, Export, Datei.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createApp } = require('../server/app');
const { loadConfig } = require('../server/config');
const aufraeumen = require('./aufraeumen');
const RM = require('../server/rueckmeldungen');

function client(base) {
  let cookie = '';
  return async function call(method, url, body) {
    const res = await fetch(base + url, { method, redirect: 'manual', headers: { ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) }, body: body !== undefined ? JSON.stringify(body) : undefined });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    const type = res.headers.get('content-type') || '';
    return { status: res.status, data: type.includes('json') ? await res.json() : await res.text(), headers: res.headers };
  };
}

for (const storage of ['json', 'sqlite']) {
  test(`Rückmelde-Knopf von Anfang bis Export (${storage})`, async (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cb-rm-'));
    const config = loadConfig({ argv: [], overrides: { data: dir, port: 0, storage } });
    const app = await createApp({ dataDir: dir, port: 0, adminPassword: 'admin-geheim-1', barPassword: 'bar-geheim-22', log: () => {}, config });
    await new Promise((r) => app.server.listen(0, '127.0.0.1', r));
    const base = `http://127.0.0.1:${app.server.address().port}`;
    t.after(() => { app.closeStreams(); app.server.close(); aufraeumen(dir); });
    const staff = client(base);
    const guest = client(base);
    await staff('POST', '/api/login', { password: 'admin-geheim-1' });
    const ev = (await staff('POST', '/api/admin/events', { name: 'Testmesse' })).data.event;
    await staff('POST', `/api/admin/events/${ev.id}/activate`);

    // Standard: aus
    assert.equal((await guest('GET', '/api/feedback/status')).data.enabled, false);
    assert.equal((await guest('POST', '/api/feedback', { text: 'Hallo' })).status, 409);
    const full = (await staff('GET', `/api/admin/events/${ev.id}`)).data.event;
    assert.equal(full.settings.features.feedback, false);

    // Einschalten
    const put = await staff('PUT', `/api/admin/events/${ev.id}`, { rev: full.rev, settings: { ...full.settings, features: { ...full.settings.features, feedback: true } } });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    assert.equal((await guest('GET', '/api/feedback/status')).data.enabled, true);
    assert.equal((await guest('GET', `/api/feedback/status?event=${ev.slug}`)).data.enabled, true);
    const val = (await staff('GET', `/api/admin/events/${ev.id}/validate`)).data;
    assert.ok(JSON.stringify(val).includes('Rückmelde-Knopf'), 'Prüfung warnt');

    // Leer wird abgelehnt, Gast und Bar können senden
    assert.equal((await guest('POST', '/api/feedback', { text: '   ' })).status, 400);
    const ctx = { url: '/bar?view=pickup', title: 'Bar', heading: 'Ausgabe', marked: ['Ausgabe'], lastTap: 'Ausgegeben', lastTapAgoSec: 4, viewport: '1024×768', device: 'iPad · Safari', errors: ['x is undefined'], extra: 'weg' };
    const r = await guest('POST', '/api/feedback', { text: 'Der grüne Knopf ist zu klein.', context: ctx });
    assert.equal(r.status, 201);
    await staff('POST', '/api/feedback', { text: 'Zweite Notiz', context: { url: '/admin' } });

    // Nur Admin sieht die Liste
    assert.equal((await guest('GET', '/api/admin/feedback')).status, 401);
    const list = (await staff('GET', '/api/admin/feedback')).data;
    assert.equal(list.items.length, 2);
    const first = list.items.find((f) => f.id === r.data.id);
    assert.equal(first.context.page, 'Bar');
    assert.equal(first.context.lastTap, 'Ausgegeben');
    assert.equal(first.context.extra, undefined);
    assert.equal(first.role, 'gast');
    assert.equal(first.eventName, 'Testmesse');
    assert.ok(first.appVersion);
    assert.equal(list.items.find((f) => f.id !== r.data.id).role, 'admin');
    assert.equal((await staff('GET', '/api/admin/events')).data.feedbackOpen, 2);

    // Datei neben der Datenbank
    const file = path.join(dir, 'rueckmeldungen.md');
    assert.ok(fs.readFileSync(file, 'utf8').includes('Der grüne Knopf ist zu klein.'));
    assert.ok(fs.readFileSync(file, 'utf8').includes('Bar › Ausgabe'));

    // Erledigt, Export, löschen
    await staff('PATCH', `/api/admin/feedback/${r.data.id}`, { done: true });
    const md = (await staff('GET', '/api/admin/feedback.md')).data;
    assert.match(md, /1 offen, 1 erledigt/);
    const csv = (await staff('GET', '/api/admin/feedback.csv')).data;
    assert.match(csv, /Rückmeldung/);
    assert.match(csv, /erledigt/);
    assert.equal((await staff('POST', '/api/admin/feedback/delete-done')).data.deleted, 1);
    const rest = (await staff('GET', '/api/admin/feedback')).data.items;
    assert.equal(rest.length, 1);
    await staff('DELETE', `/api/admin/feedback/${rest[0].id}`);
    assert.equal((await staff('GET', '/api/admin/feedback')).data.items.length, 0);
    assert.equal(fs.existsSync(file), false, 'ohne Rückmeldungen keine Datei');
  });
}

test('Seitennamen und Stelle', () => {
  assert.equal(RM.pageName('/e/messe/kiosk'), 'Gäste-iPad');
  assert.equal(RM.pageName('/m'), 'Gästehandy');
  assert.equal(RM.pageName('/'), 'Übersicht');
  const f = RM.create({ text: 'x', context: { url: '/admin', marked: ['Grunddaten & Einstieg'], dialog: 'Mitglied' }, now: new Date().toISOString() });
  assert.equal(RM.whereLine(f), 'Administration › Grunddaten & Einstieg › Fenster „Mitglied“');
  assert.equal(RM.create({ text: '', now: 'x' }), null);
});
